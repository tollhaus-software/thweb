package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/pavolmarko/thweb-backend/internal/auth"
	"github.com/pavolmarko/thweb-backend/internal/database"
	"github.com/pavolmarko/thweb-backend/internal/models"
	"github.com/pavolmarko/thweb-backend/internal/roles"
	"github.com/pavolmarko/thweb-backend/internal/store"
)

func TestCalendarICSSync_Tokens_MobileConfig_And_FeedScoping(t *testing.T) {
	dbURL := "postgres://postgres:postgres@localhost:5432/thweb?sslmode=disable"
	ctx := context.Background()

	pool, err := pgxpool.New(ctx, dbURL)
	if err != nil {
		t.Skipf("skipping test: unable to connect to db: %v", err)
	}
	defer pool.Close()

	if err := pool.Ping(ctx); err != nil {
		t.Skipf("skipping test: unable to ping db: %v", err)
	}

	database.ApplySchemaMigrations(ctx, dbURL)
	_, _ = pool.Exec(ctx, `ALTER TABLE user_sync_tokens ADD COLUMN IF NOT EXISTS token_nonce BYTEA NOT NULL DEFAULT '\x'::bytea`)
	rolesCfg := roles.LoadDefault()
	_ = database.SyncRoles(ctx, pool, rolesCfg)
	// Ensure default non-admin roles do not have events.ics in the DB
	_, _ = pool.Exec(ctx, `
		UPDATE roles
		SET permissions = permissions - 'events.ics'
		WHERE id IN ('parent_default', 'caregiver_default', 'cook_default')
		  AND (permissions @> '["events.ics"]'::jsonb)
	`)

	appStore := store.NewStore(pool)
	authenticator := auth.NewAuthenticator("mock", true, appStore, rolesCfg)
	server := &Server{
		Store:         appStore,
		Authenticator: authenticator,
	}

	r := chi.NewRouter()
	syncHandler := NewSyncHTTPHandler(appStore, rolesCfg)
	r.Handle("/sync/*", syncHandler)
	r.Handle("/sync", syncHandler)

	r.With(auth.RequirePermission("events.ics")).Get("/api/sync-tokens", server.HandleGetSyncToken)
	r.With(auth.RequirePermission("events.ics")).Post("/api/sync-tokens", server.HandleIssueSyncToken)
	r.With(auth.RequirePermission("events.ics")).Delete("/api/sync-tokens", server.HandleRevokeSyncToken)
	r.With(auth.RequirePermission("events.ics")).Get("/api/sync-tokens/mobileconfig", server.HandleDownloadSyncMobileConfig)

	// 1. Seed a parent with a child in Kleine Gruppe (group 1) and grant events.ics explicitly via users.permissions
	famID := uuid.New()
	parentID := uuid.New()
	childID := uuid.New()
	userID := uuid.New()
	parentEmail := fmt.Sprintf("sync-parent-%s@example.com", uuid.New().String()[:8])

	if _, err := pool.Exec(ctx, "INSERT INTO families (id) VALUES ($1)", famID); err != nil {
		t.Fatalf("failed to insert test family: %v", err)
	}
	emailsJSON := fmt.Sprintf(`[{"value": %q, "identifier_email": true, "address_list": true}]`, parentEmail)
	if _, err := pool.Exec(ctx, "INSERT INTO parents (id, family_id, first_name, last_name, emails) VALUES ($1, $2, 'Clara', 'Sync', $3::jsonb)", parentID, famID, emailsJSON); err != nil {
		t.Fatalf("failed to insert test parent: %v", err)
	}
	if _, err := pool.Exec(ctx, "INSERT INTO children (id, family_id, first_name, last_name, birth_date) VALUES ($1, $2, 'Maja', 'Sync', '2023-05-01')", childID, famID); err != nil {
		t.Fatalf("failed to insert test child: %v", err)
	}
	if _, err := pool.Exec(ctx, "INSERT INTO children_group_changes (id, child, change_date, target_group) VALUES ($1, $2, '2024-09-01', 1)", uuid.New(), childID); err != nil {
		t.Fatalf("failed to insert child group change: %v", err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO users (id, email, canonical_email, permissions) VALUES ($1, $2, $2, '["events.ics"]'::jsonb)`, userID, parentEmail); err != nil {
		t.Fatalf("failed to insert test user with events.ics: %v", err)
	}

	now := time.Now().UTC()
	nextMonthDate := now.AddDate(0, 1, 0).Format("2006-01-02")
	nextMonthDate2 := now.AddDate(0, 1, 1).Format("2006-01-02")
	cookingDate := now.AddDate(0, 0, 5).Format("2006-01-02")

	evKleineID := uuid.New()
	evHortID := uuid.New()
	evFerienID := uuid.New()
	if _, err := pool.Exec(ctx, `
		INSERT INTO calendar_events (id, event_type, title, description, location, start_date, end_date, start_time, is_facility_closed)
		VALUES
			($1, 'ea_kleine_gruppe', '', 'Wichtige Themen', 'Gruppenraum', $4::date, $4::date, '19:30'::time, false),
			($2, 'ea_hort', '', 'Hort Themen', 'Hortraum', $5::date, $5::date, '20:00'::time, false),
			($3, 'ferien', 'Herbstferien', 'Schulferien', '', $4::date, $5::date, NULL, false)
	`, evKleineID, evHortID, evFerienID, nextMonthDate, nextMonthDate2); err != nil {
		t.Fatalf("failed to insert calendar events: %v", err)
	}

	if err := appStore.SeedTestMealPlanWithCooks(
		ctx,
		cookingDate,
		"Clara Sync",
		models.MealAllergenCookList{{ID: parentID, Type: "parent", FirstName: "Clara", LastName: "Sync"}},
		"resolved",
		"Kartoffelsuppe", "Dampfnudeln", "",
	); err != nil {
		t.Fatalf("failed to seed cooking duty: %v", err)
	}

	defer func() {
		_, _ = pool.Exec(ctx, "DELETE FROM user_sync_tokens WHERE user_email = $1", parentEmail)
		_, _ = pool.Exec(ctx, "DELETE FROM users WHERE id = $1", userID)
		_, _ = pool.Exec(ctx, "DELETE FROM calendar_events WHERE id IN ($1, $2, $3)", evKleineID, evHortID, evFerienID)
		_, _ = pool.Exec(ctx, "DELETE FROM meal_plan_from_sheets WHERE date = $1", cookingDate)
		_, _ = pool.Exec(ctx, "DELETE FROM families WHERE id = $1", famID)
	}()

	uForbidden := &models.UserWithPermissions{
		ID:                   uuid.New(),
		Email:                "no-ics-perm@example.com",
		EffectivePermissions: []string{"events.all.read"},
	}
	uParent, err := authenticator.ResolveUserByEmail(ctx, parentEmail)
	if err != nil {
		t.Fatalf("ResolveUserByEmail(%q) failed: %v", parentEmail, err)
	}
	if !uParent.HasPermission("events.ics") || !uParent.HasPermission("events.all.read") {
		t.Fatalf("expected parent_default user to have events.ics and events.all.read, got %v", uParent.EffectivePermissions)
	}

	// 2. User without events.ics cannot access /api/sync-tokens
	reqForbid := httptest.NewRequest(http.MethodPost, "/api/sync-tokens", nil)
	recForbid := httptest.NewRecorder()
	r.ServeHTTP(recForbid, reqForbid.WithContext(context.WithValue(reqForbid.Context(), auth.UserContextKey, uForbidden)))
	if recForbid.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for user without events.ics, got %d", recForbid.Code)
	}

	// 3. Initial GET /api/sync-tokens returns has_token=false
	reqStatus0 := httptest.NewRequest(http.MethodGet, "/api/sync-tokens", nil)
	recStatus0 := httptest.NewRecorder()
	r.ServeHTTP(recStatus0, reqStatus0.WithContext(context.WithValue(reqStatus0.Context(), auth.UserContextKey, uParent)))
	if recStatus0.Code != http.StatusOK {
		t.Fatalf("expected 200 on GET /api/sync-tokens, got %d", recStatus0.Code)
	}
	var info0 models.UserSyncTokenInfo
	_ = json.Unmarshal(recStatus0.Body.Bytes(), &info0)
	if info0.HasToken {
		t.Fatalf("expected has_token=false initially, got true")
	}

	// 4. POST /api/sync-tokens generates a 43-char token and URLs
	reqIssue := httptest.NewRequest(http.MethodPost, "https://tollhaus.app/api/sync-tokens", strings.NewReader(`{"label":"iPhone"}`))
	recIssue := httptest.NewRecorder()
	r.ServeHTTP(recIssue, reqIssue.WithContext(context.WithValue(reqIssue.Context(), auth.UserContextKey, uParent)))
	if recIssue.Code != http.StatusOK {
		t.Fatalf("expected 200 on POST /api/sync-tokens, got %d: %s", recIssue.Code, recIssue.Body.String())
	}
	var issued models.UserSyncTokenIssuedResponse
	if err := json.Unmarshal(recIssue.Body.Bytes(), &issued); err != nil {
		t.Fatalf("failed to unmarshal issued token response: %v", err)
	}
	if len(issued.Token) != 43 || !store.IsValidSyncTokenFormat(issued.Token) {
		t.Fatalf("expected 43-char base64url token, got %q (len=%d)", issued.Token, len(issued.Token))
	}
	if !strings.Contains(issued.IcsURL, "/sync/"+issued.Token+"/calendar.ics") {
		t.Errorf("unexpected IcsURL: %q", issued.IcsURL)
	}
	if !strings.HasPrefix(issued.WebcalURL, "webcal://") {
		t.Errorf("unexpected WebcalURL: %q", issued.WebcalURL)
	}

	// 4b. Subsequent GET /api/sync-tokens reconstructs the exact active token and URLs from token_nonce + HMAC secret
	reqStatus1 := httptest.NewRequest(http.MethodGet, "https://tollhaus.app/api/sync-tokens", nil)
	recStatus1 := httptest.NewRecorder()
	r.ServeHTTP(recStatus1, reqStatus1.WithContext(context.WithValue(reqStatus1.Context(), auth.UserContextKey, uParent)))
	if recStatus1.Code != http.StatusOK {
		t.Fatalf("expected 200 on GET /api/sync-tokens after issue, got %d", recStatus1.Code)
	}
	var info1 models.UserSyncTokenInfo
	if err := json.Unmarshal(recStatus1.Body.Bytes(), &info1); err != nil {
		t.Fatalf("failed to unmarshal GET /api/sync-tokens response: %v", err)
	}
	if !info1.HasToken || info1.Token != issued.Token || info1.IcsURL != issued.IcsURL || info1.WebcalURL != issued.WebcalURL || info1.GoogleCalURL != issued.GoogleCalURL {
		t.Fatalf("expected GET /api/sync-tokens to reconstruct active token and URLs, got %+v vs issued %+v", info1, issued)
	}

	// 5. GET /api/sync-tokens/mobileconfig (even without ?token=...) reuses active token without rotating it
	reqMC := httptest.NewRequest(http.MethodGet, "https://tollhaus.app/api/sync-tokens/mobileconfig", nil)
	recMC := httptest.NewRecorder()
	r.ServeHTTP(recMC, reqMC.WithContext(context.WithValue(reqMC.Context(), auth.UserContextKey, uParent)))
	if recMC.Code != http.StatusOK {
		t.Fatalf("expected 200 on mobileconfig download, got %d", recMC.Code)
	}
	if ct := recMC.Header().Get("Content-Type"); !strings.Contains(ct, "application/x-apple-aspen-config") {
		t.Errorf("unexpected mobileconfig Content-Type: %q", ct)
	}
	mcBody := recMC.Body.String()
	if !strings.Contains(mcBody, "com.apple.subscribedcalendar.account") || !strings.Contains(mcBody, issued.IcsURL) {
		t.Errorf("mobileconfig missing expected payload or URL:\n%s", mcBody)
	}

	// 6. Pre-parse token gate rejects invalid format, unknown token, and POST with unknown token uniformly with 404
	for _, probe := range []struct {
		method string
		path   string
	}{
		{http.MethodGet, "/sync"},
		{http.MethodGet, "/sync/"},
		{http.MethodGet, "/sync/short-token/calendar.ics"},
		{http.MethodGet, "/sync/" + strings.Repeat("A", 43) + "/calendar.ics"},
		{http.MethodPost, "/sync/" + strings.Repeat("A", 43) + "/calendar.ics"},
	} {
		reqProbe := httptest.NewRequest(probe.method, probe.path, nil)
		recProbe := httptest.NewRecorder()
		r.ServeHTTP(recProbe, reqProbe)
		if recProbe.Code != http.StatusNotFound {
			t.Fatalf("expected uniform 404 for %s %s, got %d", probe.method, probe.path, recProbe.Code)
		}
	}

	// 7. Disallowed method (POST) with a VALID token is rejected with 405
	reqPostFeed := httptest.NewRequest(http.MethodPost, "/sync/"+issued.Token+"/calendar.ics", nil)
	recPostFeed := httptest.NewRecorder()
	r.ServeHTTP(recPostFeed, reqPostFeed)
	if recPostFeed.Code != http.StatusMethodNotAllowed {
		t.Fatalf("expected 405 for POST to calendar.ics with valid token, got %d", recPostFeed.Code)
	}

	// 8. Valid GET /sync/<token>/calendar.ics returns scoped VCALENDAR (includes ea_kleine_gruppe + personal cooking duty, excludes ea_hort)
	reqFeed := httptest.NewRequest(http.MethodGet, "/sync/"+issued.Token+"/calendar.ics", nil)
	recFeed := httptest.NewRecorder()
	r.ServeHTTP(recFeed, reqFeed)
	if recFeed.Code != http.StatusOK {
		t.Fatalf("expected 200 on GET /sync/<token>/calendar.ics, got %d: %s", recFeed.Code, recFeed.Body.String())
	}
	if ct := recFeed.Header().Get("Content-Type"); !strings.Contains(ct, "text/calendar") {
		t.Errorf("expected Content-Type text/calendar, got %q", ct)
	}
	icsText := recFeed.Body.String()
	if !strings.Contains(icsText, "BEGIN:VCALENDAR\r\n") ||
		!strings.Contains(icsText, "X-WR-CALNAME:Tollhaus (Clara)\r\n") ||
		!strings.Contains(icsText, "NAME:Tollhaus (Clara)\r\n") ||
		!strings.Contains(icsText, evKleineID.String()+"@tollhaus.app") ||
		!strings.Contains(icsText, "SUMMARY:Elternabend Kleine Gruppe\r\n") ||
		!strings.Contains(icsText, fmt.Sprintf("UID:cooking-%s-%s@tollhaus.app", cookingDate, parentID.String())) ||
		!strings.Contains(icsText, "SUMMARY:Kochdienst (Tollhaus)\r\n") {
		t.Errorf("ICS feed missing expected Kleine Gruppe event, calendar name, or personal cooking duty:\n%s", icsText)
	}
	if strings.Contains(icsText, evHortID.String()) || strings.Contains(icsText, "Elternabend Hort") {
		t.Errorf("ICS feed for Kleine Gruppe parent should NOT include Elternabend Hort:\n%s", icsText)
	}
	if strings.Contains(icsText, evFerienID.String()) || strings.Contains(icsText, "Herbstferien") {
		t.Errorf("ICS feed should NOT include ferien (school holiday) events:\n%s", icsText)
	}

	// 9. HEAD /sync/<token>/calendar.ics returns 200 with empty body
	reqHead := httptest.NewRequest(http.MethodHead, "/sync/"+issued.Token+"/calendar.ics", nil)
	recHead := httptest.NewRecorder()
	r.ServeHTTP(recHead, reqHead)
	if recHead.Code != http.StatusOK || recHead.Body.Len() != 0 {
		t.Fatalf("expected 200 and empty body on HEAD, got code=%d len=%d", recHead.Code, recHead.Body.Len())
	}

	// 10. Revoking token via DELETE /api/sync-tokens immediately invalidates the feed (returns 404)
	reqRevoke := httptest.NewRequest(http.MethodDelete, "/api/sync-tokens", nil)
	recRevoke := httptest.NewRecorder()
	r.ServeHTTP(recRevoke, reqRevoke.WithContext(context.WithValue(reqRevoke.Context(), auth.UserContextKey, uParent)))
	if recRevoke.Code != http.StatusNoContent {
		t.Fatalf("expected 204 on DELETE /api/sync-tokens, got %d", recRevoke.Code)
	}

	reqFeedAfterRevoke := httptest.NewRequest(http.MethodGet, "/sync/"+issued.Token+"/calendar.ics", nil)
	recFeedAfterRevoke := httptest.NewRecorder()
	r.ServeHTTP(recFeedAfterRevoke, reqFeedAfterRevoke)
	if recFeedAfterRevoke.Code != http.StatusNotFound {
		t.Fatalf("expected 404 after token revocation, got %d", recFeedAfterRevoke.Code)
	}
}
