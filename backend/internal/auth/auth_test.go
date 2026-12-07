package auth

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/pavolmarko/thweb-backend/internal/database"
	"github.com/pavolmarko/thweb-backend/internal/models"
	"github.com/pavolmarko/thweb-backend/internal/roles"
	"github.com/pavolmarko/thweb-backend/internal/store"
)

func getTestPool(t *testing.T) *pgxpool.Pool {
	dbURL := "postgres://postgres:postgres@localhost:5432/thweb?sslmode=disable"
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dbURL)
	if err != nil {
		t.Skipf("skipping test: unable to connect to db: %v", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		t.Skipf("skipping test: unable to ping db: %v", err)
	}
	return pool
}

func TestRequirePermission_VaccinationStatusManage(t *testing.T) {
	middleware := RequirePermission("vaccination.status.manage")
	nextHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		w.Write([]byte("ok"))
	})

	handler := middleware(nextHandler)

	tests := []struct {
		name       string
		user       *models.UserWithPermissions
		wantStatus int
	}{
		{
			name: "allowed with explicit permission",
			user: &models.UserWithPermissions{
				Email:                "mga@example.com",
				EffectivePermissions: []string{"families.all.read", "vaccination.status.manage"},
			},
			wantStatus: http.StatusOK,
		},
		{
			name: "allowed with admin wildcard",
			user: &models.UserWithPermissions{
				Email:                "admin@example.com",
				EffectivePermissions: []string{"*"},
			},
			wantStatus: http.StatusOK,
		},
		{
			name: "forbidden without permission",
			user: &models.UserWithPermissions{
				Email:                "caregiver@example.com",
				EffectivePermissions: []string{"families.all.read", "children.all.write"},
			},
			wantStatus: http.StatusForbidden,
		},
		{
			name:       "forbidden without user context",
			user:       nil,
			wantStatus: http.StatusForbidden,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest("GET", "/test", nil)
			if tt.user != nil {
				ctx := context.WithValue(req.Context(), UserContextKey, tt.user)
				req = req.WithContext(ctx)
			}
			rec := httptest.NewRecorder()

			handler.ServeHTTP(rec, req)

			if rec.Code != tt.wantStatus {
				t.Errorf("RequirePermission status = %d, want %d", rec.Code, tt.wantStatus)
			}
		})
	}
}

func TestRequirePermission_AuditView(t *testing.T) {
	middleware := RequirePermission("audit.view")
	nextHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		w.Write([]byte("ok"))
	})

	handler := middleware(nextHandler)

	tests := []struct {
		name       string
		user       *models.UserWithPermissions
		wantStatus int
	}{
		{
			name: "allowed with explicit audit.view permission",
			user: &models.UserWithPermissions{
				Email:                "auditor@example.com",
				EffectivePermissions: []string{"audit.view"},
			},
			wantStatus: http.StatusOK,
		},
		{
			name: "allowed with admin wildcard",
			user: &models.UserWithPermissions{
				Email:                "admin@example.com",
				EffectivePermissions: []string{"*"},
			},
			wantStatus: http.StatusOK,
		},
		{
			name: "forbidden without audit.view permission",
			user: &models.UserWithPermissions{
				Email:                "developer@example.com",
				EffectivePermissions: []string{"families.all.read", "children.all.write"},
			},
			wantStatus: http.StatusForbidden,
		},
		{
			name:       "forbidden without user context",
			user:       nil,
			wantStatus: http.StatusForbidden,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest("GET", "/api/audit-logs", nil)
			if tt.user != nil {
				ctx := context.WithValue(req.Context(), UserContextKey, tt.user)
				req = req.WithContext(ctx)
			}
			rec := httptest.NewRecorder()

			handler.ServeHTTP(rec, req)

			if rec.Code != tt.wantStatus {
				t.Errorf("RequirePermission status = %d, want %d", rec.Code, tt.wantStatus)
			}
		})
	}
}

func TestRequirePermission_DashboardUse(t *testing.T) {
	middleware := RequirePermission("dashboard.use")
	nextHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		w.Write([]byte("ok"))
	})

	handler := middleware(nextHandler)

	tests := []struct {
		name       string
		user       *models.UserWithPermissions
		wantStatus int
	}{
		{
			name: "allowed with dashboard.use",
			user: &models.UserWithPermissions{
				Email:                "kiosk@internal",
				EffectivePermissions: []string{"dashboard.use"},
			},
			wantStatus: http.StatusOK,
		},
		{
			name: "allowed with admin wildcard",
			user: &models.UserWithPermissions{
				Email:                "admin@example.com",
				EffectivePermissions: []string{"*"},
			},
			wantStatus: http.StatusOK,
		},
		{
			name: "forbidden for regular parent without dashboard.use",
			user: &models.UserWithPermissions{
				Email:                "parent@example.com",
				EffectivePermissions: []string{"contacts.all.read", "fees.self.read", "mealplan.view"},
			},
			wantStatus: http.StatusForbidden,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest("GET", "/api/dashboard/daily-brief", nil)
			if tt.user != nil {
				ctx := context.WithValue(req.Context(), UserContextKey, tt.user)
				req = req.WithContext(ctx)
			}
			rec := httptest.NewRecorder()

			handler.ServeHTTP(rec, req)

			if rec.Code != tt.wantStatus {
				t.Errorf("RequirePermission(dashboard.use) status = %d, want %d", rec.Code, tt.wantStatus)
			}
		})
	}
}

func TestExtractKmsAccessToken(t *testing.T) {
	tests := []struct {
		name       string
		headers    map[string]string
		wantToken  string
	}{
		{
			name:      "no KMS header",
			headers:   map[string]string{},
			wantToken: "",
		},
		{
			name: "oauth2-proxy forwarded token must not be used as KMS token",
			headers: map[string]string{
				"X-Forwarded-Access-Token": "oauth2-proxy-main-token",
			},
			wantToken: "",
		},
		{
			name: "authorization bearer must not be used as KMS token",
			headers: map[string]string{
				"Authorization": "Bearer some-bearer-token",
			},
			wantToken: "",
		},
		{
			name: "valid X-KMS-Access-Token",
			headers: map[string]string{
				"X-KMS-Access-Token": "ya29.valid-kms-step-up-token",
			},
			wantToken: "ya29.valid-kms-step-up-token",
		},
		{
			name: "whitespace padded X-KMS-Access-Token",
			headers: map[string]string{
				"X-KMS-Access-Token": "  ya29.trimmed-token  ",
			},
			wantToken: "ya29.trimmed-token",
		},
		{
			name: "null or undefined strings in X-KMS-Access-Token",
			headers: map[string]string{
				"X-KMS-Access-Token": "null",
			},
			wantToken: "",
		},
		{
			name: "undefined in X-KMS-Access-Token",
			headers: map[string]string{
				"X-KMS-Access-Token": "undefined",
			},
			wantToken: "",
		},
		{
			name: "X-KMS-Access-Token takes precedence over other headers",
			headers: map[string]string{
				"Authorization":            "Bearer bearer-token",
				"X-Forwarded-Access-Token": "forwarded-token",
				"X-KMS-Access-Token":       "actual-kms-token",
			},
			wantToken: "actual-kms-token",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest("GET", "/api/families", nil)
			for k, v := range tt.headers {
				req.Header.Set(k, v)
			}

			got := ExtractKmsAccessToken(req)
			if got != tt.wantToken {
				t.Errorf("ExtractKmsAccessToken() = %q, want %q", got, tt.wantToken)
			}
		})
	}
}

func TestExtractIDToken(t *testing.T) {
	tests := []struct {
		name      string
		url       string
		headers   map[string]string
		wantToken string
	}{
		{
			name:      "no token provided",
			url:       "/ws",
			headers:   map[string]string{},
			wantToken: "",
		},
		{
			name: "bearer token in Authorization header",
			url:  "/ws",
			headers: map[string]string{
				"Authorization": "Bearer my-id-token-123",
			},
			wantToken: "my-id-token-123",
		},
		{
			name: "token in X-Forwarded-ID-Token header",
			url:  "/ws",
			headers: map[string]string{
				"X-Forwarded-ID-Token": "forwarded-id-token-456",
			},
			wantToken: "forwarded-id-token-456",
		},
		{
			name:      "token in query parameter ?token=",
			url:       "/ws?token=query-token-789",
			headers:   map[string]string{},
			wantToken: "query-token-789",
		},
		{
			name:      "token in query parameter ?id_token=",
			url:       "/ws?id_token=query-id-token-abc",
			headers:   map[string]string{},
			wantToken: "query-id-token-abc",
		},
		{
			name: "Authorization header takes precedence over X-Forwarded-ID-Token and query",
			url:  "/ws?token=query-token",
			headers: map[string]string{
				"Authorization":        "Bearer auth-header-token",
				"X-Forwarded-ID-Token": "forwarded-token",
			},
			wantToken: "auth-header-token",
		},
		{
			name: "X-Forwarded-ID-Token takes precedence over query",
			url:  "/ws?token=query-token",
			headers: map[string]string{
				"X-Forwarded-ID-Token": "forwarded-token",
			},
			wantToken: "forwarded-token",
		},
		{
			name: "null string literal in header returns empty when no fallback",
			url:  "/ws",
			headers: map[string]string{
				"Authorization": "Bearer null",
			},
			wantToken: "",
		},
		{
			name: "Bearer null falls back to X-Forwarded-ID-Token",
			url:  "/api/fees/calculate",
			headers: map[string]string{
				"Authorization":        "Bearer null",
				"X-Forwarded-ID-Token": "forwarded-id-token-abc",
			},
			wantToken: "forwarded-id-token-abc",
		},
		{
			name: "Bearer undefined falls back to X-Forwarded-ID-Token",
			url:  "/api/fees/calculate",
			headers: map[string]string{
				"Authorization":        "Bearer undefined",
				"X-Forwarded-ID-Token": "forwarded-id-token-abc",
			},
			wantToken: "forwarded-id-token-abc",
		},
		{
			name: "Bearer null and X-Forwarded-ID-Token null falls back to query token",
			url:  "/ws?token=query-token-value",
			headers: map[string]string{
				"Authorization":        "Bearer null",
				"X-Forwarded-ID-Token": "null",
			},
			wantToken: "query-token-value",
		},
		{
			name:      "undefined string literal in query returns empty",
			url:       "/ws?token=undefined",
			headers:   map[string]string{},
			wantToken: "",
		},
		{
			name:      "whitespace in token is trimmed",
			url:       "/ws?token=%20%20trimmed-token%20%20",
			headers:   map[string]string{},
			wantToken: "trimmed-token",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest("GET", tt.url, nil)
			for k, v := range tt.headers {
				req.Header.Set(k, v)
			}

			got := ExtractIDToken(req)
			if got != tt.wantToken {
				t.Errorf("ExtractIDToken() = %q, want %q", got, tt.wantToken)
			}
		})
	}
}

func TestExtractKioskNameFromDN(t *testing.T) {
	tests := []struct {
		dn   string
		want string
	}{
		{"CN=kiosk-tablet-1", "kiosk-tablet-1"},
		{"CN=kiosk-kitchen,O=Traumhaus Kiosk", "kiosk-kitchen"},
		{"/CN=kiosk-reception/O=Traumhaus Kiosk", "kiosk-reception"},
		{"O=Traumhaus Kiosk, cn = kiosk-group-2", "kiosk-group-2"},
		{"plain-kiosk-name", "plain-kiosk-name"},
		{"", ""},
	}
	for _, tt := range tests {
		if got := ExtractKioskNameFromDN(tt.dn); got != tt.want {
			t.Errorf("ExtractKioskNameFromDN(%q) = %q, want %q", tt.dn, got, tt.want)
		}
	}
}

func TestIsAllowedKioskPath(t *testing.T) {
	tests := []struct {
		path string
		want bool
	}{
		{"/api/dashboard/daily-brief", true},
		{"/api/dashboard/daily-brief/", true},
		{"/api/dashboard/allergies", true},
		{"/api/dashboard/allergies/", true},
		{"/api/dashboard/tasks", true},
		{"/api/dashboard/tasks/", true},
		{"/api/dashboard/tasks/clean_coffee_machine/complete", true},
		{"/api/dashboard/tasks/clean_coffee_machine/uncomplete", true},
		{"/api/dashboard/feedback", true},
		{"/api/dashboard/feedback/", true},
		{"/api/allergies/summary", true},
		{"/api/allergies/summary/", true},
		{"/api/meal-allergens", true},
		{"/api/meal-allergens/", true},
		{"/api/meal-allergens/cooks", true},
		{"/api/meal-allergens/2026-10-22", true},
		{"/api/meal-allergens/2026-10-22/finalize", true},
		{"/api/daily-brief", false},
		{"/ws", true},
		{"/ws/", true},
		{"/api/ws", true},
		{"/api/ws/", true},
		{"/api/families", false},
		{"/api/admin/users", false},
		{"/api/me", false},
		{"/", false},
	}

	for _, tt := range tests {
		t.Run(tt.path, func(t *testing.T) {
			if got := IsAllowedKioskPath(tt.path); got != tt.want {
				t.Errorf("IsAllowedKioskPath(%q) = %v, want %v", tt.path, got, tt.want)
			}
		})
	}
}

func TestAuthenticator_Middleware_Kiosk(t *testing.T) {
	auth := NewAuthenticator("mock-client-id", false, nil)

	tests := []struct {
		name          string
		path          string
		headers       map[string]string
		wantStatus    int
		wantKiosk     bool
		wantKioskDN   string
		wantKioskName string
	}{
		{
			name: "kiosk allowed on /api/dashboard/daily-brief with verified client cert",
			path: "/api/dashboard/daily-brief",
			headers: map[string]string{
				"X-Client-Verified": "SUCCESS",
				"X-Client-DN":       "CN=kiosk-tablet-1",
			},
			wantStatus:    http.StatusOK,
			wantKiosk:     true,
			wantKioskDN:   "CN=kiosk-tablet-1",
			wantKioskName: "kiosk-tablet-1",
		},
		{
			name: "kiosk allowed on /api/meal-allergens with RFC2253 DN",
			path: "/api/meal-allergens/2026-10-22",
			headers: map[string]string{
				"X-Client-Verified": "SUCCESS",
				"X-Client-DN":       "CN=kiosk-kitchen,O=Traumhaus Kiosk",
			},
			wantStatus:    http.StatusOK,
			wantKiosk:     true,
			wantKioskDN:   "CN=kiosk-kitchen,O=Traumhaus Kiosk",
			wantKioskName: "kiosk-kitchen",
		},
		{
			name: "kiosk allowed on /ws without client DN",
			path: "/ws",
			headers: map[string]string{
				"X-Client-Verified": "SUCCESS",
			},
			wantStatus: http.StatusOK,
			wantKiosk:  true,
		},
		{
			name: "kiosk rejected on sensitive path even if X-Client-Verified is SUCCESS",
			path: "/api/families",
			headers: map[string]string{
				"X-Client-Verified": "SUCCESS",
			},
			wantStatus: http.StatusUnauthorized,
			wantKiosk:  false,
		},
		{
			name: "kiosk rejected on /api/dashboard/daily-brief when client verification failed",
			path: "/api/dashboard/daily-brief",
			headers: map[string]string{
				"X-Client-Verified": "FAILED: certificate revoked",
			},
			wantStatus: http.StatusUnauthorized,
			wantKiosk:  false,
		},
		{
			name: "kiosk rejected when client verification is missing",
			path: "/api/dashboard/daily-brief",
			headers: map[string]string{},
			wantStatus: http.StatusUnauthorized,
			wantKiosk:  false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var recordedUser *models.UserWithPermissions
			next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				recordedUser = GetUser(r.Context())
				w.WriteHeader(http.StatusOK)
			})

			handler := auth.Middleware(next)

			req := httptest.NewRequest("GET", tt.path, nil)
			for k, v := range tt.headers {
				req.Header.Set(k, v)
			}
			rec := httptest.NewRecorder()

			handler.ServeHTTP(rec, req)

			if rec.Code != tt.wantStatus {
				t.Fatalf("Middleware() status = %d, want %d", rec.Code, tt.wantStatus)
			}

			if tt.wantKiosk {
				if recordedUser == nil {
					t.Fatal("expected recordedUser in context, got nil")
				}
				if !recordedUser.IsKiosk {
					t.Errorf("expected IsKiosk = true")
				}
				if recordedUser.KioskName != tt.wantKioskName {
					t.Errorf("expected KioskName = %q, got %q", tt.wantKioskName, recordedUser.KioskName)
				}
				if !recordedUser.HasPermission("dashboard.use") {
					t.Errorf("expected user to have 'dashboard.use' permission, got: %v", recordedUser.EffectivePermissions)
				}
				if !recordedUser.HasPermission("meal_allergens.read") || !recordedUser.HasPermission("meal_allergens.write") {
					t.Errorf("expected kiosk user to have meal_allergens.read and meal_allergens.write permissions, got: %v", recordedUser.EffectivePermissions)
				}
				if tt.wantKioskDN != "" {
					expectedEmail := "kiosk+" + tt.wantKioskDN + "@internal"
					if recordedUser.Email != expectedEmail {
						t.Errorf("expected user email %q, got %q", expectedEmail, recordedUser.Email)
					}
				}
			}
		})
	}
}

func TestAuthenticator_Middleware_ProxySharedSecret(t *testing.T) {
	testSecret := "test-proxy-secret-12345"
	auth := NewAuthenticator("mock-client-id", false, nil)
	auth.ProxySharedSecret = testSecret

	tests := []struct {
		name       string
		headers    map[string]string
		wantStatus int
		wantEmail  string
	}{
		{
			name: "trusted proxy request with valid secret and email",
			headers: map[string]string{
				"X-Proxy-Secret":    testSecret,
				"X-Forwarded-Email": "staff@tollhaus-stuttgart.de",
			},
			wantStatus: http.StatusOK,
			wantEmail:  "staff@tollhaus-stuttgart.de",
		},
		{
			name: "spoofed proxy request with incorrect secret rejected",
			headers: map[string]string{
				"X-Proxy-Secret":    "wrong-secret",
				"X-Forwarded-Email": "attacker@example.com",
			},
			wantStatus: http.StatusUnauthorized,
		},
		{
			name: "missing secret rejected even if X-Forwarded-Email is set",
			headers: map[string]string{
				"X-Forwarded-Email": "attacker@example.com",
			},
			wantStatus: http.StatusUnauthorized,
		},
		{
			name: "valid secret but X-Forwarded-Email is null literal rejected",
			headers: map[string]string{
				"X-Proxy-Secret":    testSecret,
				"X-Forwarded-Email": "null",
			},
			wantStatus: http.StatusUnauthorized,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var recordedUser *models.UserWithPermissions
			next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				recordedUser = GetUser(r.Context())
				w.WriteHeader(http.StatusOK)
			})

			handler := auth.Middleware(next)

			req := httptest.NewRequest("GET", "/api/families", nil)
			for k, v := range tt.headers {
				req.Header.Set(k, v)
			}
			rec := httptest.NewRecorder()

			handler.ServeHTTP(rec, req)

			if rec.Code != tt.wantStatus {
				t.Fatalf("Middleware() status = %d, want %d", rec.Code, tt.wantStatus)
			}

			if tt.wantEmail != "" {
				if recordedUser == nil {
					t.Fatal("expected recordedUser in context, got nil")
				}
				if recordedUser.Email != tt.wantEmail {
					t.Errorf("expected email %q, got %q", tt.wantEmail, recordedUser.Email)
				}
			}
		})
	}
}

func TestAuthenticator_Middleware_RestrictedUser(t *testing.T) {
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

	appStore := store.NewStore(pool)
	authenticator := NewAuthenticator("test-client-id", false, appStore)
	authenticator.ProxySharedSecret = "secret123"

	testUserID := uuid.New()
	_, err = pool.Exec(ctx, "INSERT INTO users (id, email, canonical_email) VALUES ($1, $2, $2)", testUserID, "test-user-"+testUserID.String()+"@example.com")
	if err != nil {
		t.Fatalf("failed to insert test user: %v", err)
	}
	defer func() {
		_, _ = pool.Exec(ctx, "DELETE FROM users WHERE id = $1", testUserID)
	}()

	familyID := uuid.New()
	parentID := uuid.New()
	identEmail := "parent.ident." + uuid.New().String() + "@example.com"

	parent := models.Parent{
		ID:        parentID,
		FamilyID:  familyID,
		FirstName: "Restricted",
		LastName:  "Parent",
		Emails: models.MultiValueList{
			{Value: identEmail, IdentifierEmail: true, AddressList: true},
		},
		Phones: models.MultiValueList{},
	}
	if err := appStore.UpdateFamilyParents(ctx, testUserID, familyID, []models.Parent{parent}); err != nil {
		t.Fatalf("failed to seed parent: %v", err)
	}
	defer func() {
		_ = appStore.DeleteFamily(ctx, testUserID, familyID)
	}()

	var recordedUser *models.UserWithPermissions
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		recordedUser = GetUser(r.Context())
		w.WriteHeader(http.StatusOK)
	})
	handler := authenticator.Middleware(next)

	// 1. Request as identifier email (not in users table) -> 200 OK, restricted role & permissions
	req := httptest.NewRequest("GET", "/api/contacts", nil)
	req.Header.Set("X-Proxy-Secret", "secret123")
	req.Header.Set("X-Forwarded-Email", identEmail)
	rec := httptest.NewRecorder()

	handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 OK for restricted user, got %d (%s)", rec.Code, rec.Body.String())
	}
	if recordedUser == nil {
		t.Fatal("expected recordedUser in context, got nil")
	}
	if recordedUser.FamilyID == nil || *recordedUser.FamilyID != familyID {
		t.Errorf("expected FamilyID %s, got %v", familyID, recordedUser.FamilyID)
	}
	if !recordedUser.HasPermission("contacts.all.read") {
		t.Error("expected user to have contacts.all.read")
	}
	if !recordedUser.HasPermission("fees.self.read") {
		t.Error("expected user to have fees.self.read")
	}
	if !recordedUser.HasPermission("families.self.selfservice") {
		t.Error("expected user to have families.self.selfservice")
	}

	// 2. Request as unknown email (neither in users nor parents identifier email) -> 403 Forbidden
	reqUnknown := httptest.NewRequest("GET", "/api/contacts", nil)
	reqUnknown.Header.Set("X-Proxy-Secret", "secret123")
	reqUnknown.Header.Set("X-Forwarded-Email", "stranger@example.com")
	recUnknown := httptest.NewRecorder()

	handler.ServeHTTP(recUnknown, reqUnknown)
	if recUnknown.Code != http.StatusForbidden {
		t.Errorf("expected 403 Forbidden for unknown user, got %d", recUnknown.Code)
	}
}

func TestAuthenticator_AutoGrantFromRolesConfig(t *testing.T) {
	customYAML := `
roles:
  - id: custom_kiosk
    name: Custom Kiosk
    description: Custom kiosk display
    auto_grant_on:
      - kiosk_cert
    permissions:
      - dashboard.use
      - mealplan.view
`
	cfg, err := roles.LoadFromBytes([]byte(customYAML))
	if err != nil {
		t.Fatalf("failed to load custom roles: %v", err)
	}

	authenticator := NewAuthenticator("test-client", false, nil, cfg)

	var recordedUser *models.UserWithPermissions
	testHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		recordedUser = GetUser(r.Context())
		w.WriteHeader(http.StatusOK)
	})

	handler := authenticator.Middleware(testHandler)

	req := httptest.NewRequest("GET", "/api/dashboard/daily-brief", nil)
	req.Header.Set("X-Client-Verified", "SUCCESS")
	req.Header.Set("X-Client-DN", "CN=kiosk-1")
	rec := httptest.NewRecorder()

	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d", rec.Code)
	}
	if recordedUser == nil {
		t.Fatal("expected recorded user")
	}
	if len(recordedUser.Roles) != 1 || recordedUser.Roles[0] != "custom_kiosk" {
		t.Errorf("expected role custom_kiosk, got %v", recordedUser.Roles)
	}
	if !recordedUser.HasPermission("mealplan.view") {
		t.Errorf("expected permission mealplan.view from custom kiosk role")
	}
}

func TestAuthenticator_DenyPermissions_CaregiverOrErzieher(t *testing.T) {
	dbURL := "postgres://postgres:postgres@localhost:5432/thweb?sslmode=disable"
	ctx := context.Background()
	database.ApplySchemaMigrations(ctx, dbURL)

	pool, err := pgxpool.New(ctx, dbURL)
	if err != nil {
		t.Skipf("skipping test: unable to connect to db: %v", err)
	}
	defer pool.Close()
	if err := pool.Ping(ctx); err != nil {
		t.Skipf("skipping test: unable to ping db: %v", err)
	}

	customYAML := `
roles:
  - id: erzieher
    name: ErzieherInnenTeam
    description: Erzieher/Erzieherinnen
    permissions:
      - contacts.all.read
      - mealplan.view
    deny_permissions:
      - fees.self.read

  - id: parent_default
    name: Parent (default)
    auto_grant_on:
      - parent_identifier_email
    permissions:
      - contacts.all.read
      - fees.self.read
      - families.self.selfservice
      - memberships.self.read

  - id: caregiver_default
    name: Caregiver (default)
    auto_grant_on:
      - caregiver_identifier_email
    permissions:
      - contacts.all.read
      - mealplan.view
`
	cfg, err := roles.LoadFromBytes([]byte(customYAML))
	if err != nil {
		t.Fatalf("failed to parse custom roles: %v", err)
	}

	appStore := store.NewStore(pool)
	authenticator := NewAuthenticator("test-client", false, appStore, cfg)
	authenticator.ProxySharedSecret = "secret123"

	// Create user with role erzieher
	erzieherEmail := "erzieher." + uuid.New().String() + "@example.com"
	erzieherID := uuid.New()

	// Ensure role exists in roles table
	if _, err := pool.Exec(ctx, "INSERT INTO roles (id, name, permissions, deny_permissions) VALUES ('erzieher', 'Erzieher', '[\"contacts.all.read\", \"mealplan.view\"]'::jsonb, '[\"fees.self.read\"]'::jsonb) ON CONFLICT (id) DO UPDATE SET deny_permissions = '[\"fees.self.read\"]'::jsonb"); err != nil {
		t.Fatalf("failed to insert erzieher role: %v", err)
	}

	_, err = pool.Exec(ctx, "INSERT INTO users (id, email, canonical_email) VALUES ($1, $2, $2)", erzieherID, erzieherEmail)
	if err != nil {
		t.Fatalf("failed to insert user: %v", err)
	}
	defer func() {
		_, _ = pool.Exec(ctx, "DELETE FROM user_roles WHERE user_id = $1", erzieherID)
		_, _ = pool.Exec(ctx, "DELETE FROM users WHERE id = $1", erzieherID)
	}()

	_, err = pool.Exec(ctx, "INSERT INTO user_roles (user_id, role_id) VALUES ($1, 'erzieher')", erzieherID)
	if err != nil {
		t.Fatalf("failed to assign role: %v", err)
	}

	// Create a family where this erzieher is also a parent with identifier email!
	familyID := uuid.New()
	parent := models.Parent{
		ID:        uuid.New(),
		FamilyID:  familyID,
		FirstName: "Educator",
		LastName:  "Parent",
		Emails: models.MultiValueList{
			{Value: erzieherEmail, IdentifierEmail: true, AddressList: true},
		},
		Phones: models.MultiValueList{},
	}
	if err := appStore.UpdateFamilyParents(ctx, erzieherID, familyID, []models.Parent{parent}); err != nil {
		t.Fatalf("failed to seed parent: %v", err)
	}
	defer func() {
		_ = appStore.DeleteFamily(ctx, erzieherID, familyID)
	}()

	var recordedUser *models.UserWithPermissions
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		recordedUser = GetUser(r.Context())
		w.WriteHeader(http.StatusOK)
	})
	handler := authenticator.Middleware(next)

	req := httptest.NewRequest("GET", "/api/contacts", nil)
	req.Header.Set("X-Proxy-Secret", "secret123")
	req.Header.Set("X-Forwarded-Email", erzieherEmail)
	rec := httptest.NewRecorder()

	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d (%s)", rec.Code, rec.Body.String())
	}
	if recordedUser == nil {
		t.Fatal("expected recorded user")
	}

	// Verify FamilyID is set (matched identifier email)
	if recordedUser.FamilyID == nil || *recordedUser.FamilyID != familyID {
		t.Errorf("expected FamilyID %s, got %v", familyID, recordedUser.FamilyID)
	}

	// Verify parent self-service permissions from restricted role are present
	if !recordedUser.HasPermission("families.self.selfservice") {
		t.Error("expected user to have families.self.selfservice")
	}
	if !recordedUser.HasPermission("memberships.self.read") {
		t.Error("expected user to have memberships.self.read")
	}

	// Verify role permissions from erzieher role are present
	if !recordedUser.HasPermission("mealplan.view") {
		t.Error("expected user to have mealplan.view")
	}

	// Verify fees.self.read is DENIED because of erzieher deny_permissions!
	if recordedUser.HasPermission("fees.self.read") {
		t.Errorf("expected fees.self.read to be DENIED for erzieher, but user has it in effective_permissions: %v", recordedUser.EffectivePermissions)
	}
}

func TestAuthenticator_EmployeeIdentifierEmail(t *testing.T) {
	pool := getTestPool(t)
	defer pool.Close()
	ctx := context.Background()

	caregiverEmail := fmt.Sprintf("caregiver-%s@example.com", uuid.New().String()[:8])
	cookEmail := fmt.Sprintf("cook-%s@example.com", uuid.New().String()[:8])

	cfg := roles.LoadDefault()
	appStore := store.NewStore(pool)
	authenticator := NewAuthenticator("test-client", false, appStore, cfg)
	authenticator.ProxySharedSecret = "secret123"

	// Insert caregiver employee with identifier email
	empID := uuid.New()
	emailsJSON := fmt.Sprintf(`[{"value":"%s","identifier_email":true,"address_list":true}]`, caregiverEmail)
	_, err := pool.Exec(ctx, `
		INSERT INTO employees (id, first_name, last_name, employee_type, emails, phones, address, is_kinderschutzbeauftragter)
		VALUES ($1, 'Care', 'Giver', 'caregiver', $2::jsonb, '[]'::jsonb, 'Street 1', false)
	`, empID, emailsJSON)
	if err != nil {
		t.Fatalf("failed to insert employee: %v", err)
	}

	// Insert cook employee with identifier email
	cookID := uuid.New()
	cookEmailsJSON := fmt.Sprintf(`[{"value":"%s","identifier_email":true,"address_list":true}]`, cookEmail)
	_, err = pool.Exec(ctx, `
		INSERT INTO employees (id, first_name, last_name, employee_type, emails, phones, address, is_kinderschutzbeauftragter)
		VALUES ($1, 'Cookie', 'Monster', 'cook', $2::jsonb, '[]'::jsonb, 'Street 2', false)
	`, cookID, cookEmailsJSON)
	if err != nil {
		t.Fatalf("failed to insert cook: %v", err)
	}

	var recordedUser *models.UserWithPermissions
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		recordedUser = GetUser(r.Context())
		w.WriteHeader(http.StatusOK)
	})
	handler := authenticator.Middleware(next)

	// 1. Request as caregiver identifier email -> 200 OK, caregiver_default role & permissions
	req := httptest.NewRequest("GET", "/api/contacts", nil)
	req.Header.Set("X-Proxy-Secret", "secret123")
	req.Header.Set("X-Forwarded-Email", caregiverEmail)
	rec := httptest.NewRecorder()

	handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 OK for caregiver identifier email, got %d (%s)", rec.Code, rec.Body.String())
	}
	if recordedUser == nil {
		t.Fatal("expected recordedUser in context, got nil")
	}
	foundRole := false
	for _, r := range recordedUser.Roles {
		if r == "caregiver_default" {
			foundRole = true
			break
		}
	}
	if !foundRole {
		t.Errorf("expected caregiver_default role, got roles: %v", recordedUser.Roles)
	}
	if !recordedUser.HasPermission("contacts.all.read") {
		t.Error("expected caregiver to have contacts.all.read")
	}
	if !recordedUser.HasPermission("mealplan.view") {
		t.Error("expected caregiver to have mealplan.view")
	}
	if recordedUser.HasPermission("fees.self.read") {
		t.Error("caregiver should not have fees.self.read")
	}

	// 2. Simulate caregiver identifier email
	simUser, err := authenticator.ResolveSimulatedUser(ctx, models.SimulationConfig{
		Active:    true,
		Mode:      "user",
		UserEmail: caregiverEmail,
	})
	if err != nil {
		t.Fatalf("failed to resolve simulated caregiver: %v", err)
	}
	if simUser == nil {
		t.Fatal("expected simulated user, got nil")
	}
	foundRole = false
	for _, r := range simUser.Roles {
		if r == "caregiver_default" {
			foundRole = true
			break
		}
	}
	if !foundRole {
		t.Errorf("expected caregiver_default in simulated roles, got %v", simUser.Roles)
	}
	if !simUser.HasPermission("mealplan.view") {
		t.Error("expected simulated caregiver to have mealplan.view")
	}

	// 3. Modify caregiver_default permissions in database (simulating Admin Roles UI edit)
	// and verify that auto-granted caregiver login immediately reflects the database permissions.
	origRole, err := appStore.GetRole(ctx, "caregiver_default")
	if err == nil && origRole != nil {
		defer func() {
			_ = appStore.UpdateRole(ctx, *origRole)
		}()
		updatedRole := *origRole
		updatedRole.Permissions = append(append([]string{}, origRole.Permissions...), "hygiene.all.read")
		if err := appStore.UpdateRole(ctx, updatedRole); err != nil {
			t.Fatalf("failed to update caregiver_default role in DB: %v", err)
		}

		recordedUser = nil
		reqUpdated := httptest.NewRequest("GET", "/api/contacts", nil)
		reqUpdated.Header.Set("X-Proxy-Secret", "secret123")
		reqUpdated.Header.Set("X-Forwarded-Email", caregiverEmail)
		recUpdated := httptest.NewRecorder()
		handler.ServeHTTP(recUpdated, reqUpdated)

		if recUpdated.Code != http.StatusOK || recordedUser == nil {
			t.Fatalf("expected 200 OK after DB role update, got %d", recUpdated.Code)
		}
		if !recordedUser.HasPermission("hygiene.all.read") {
			t.Errorf("expected caregiver login to receive newly added DB permission hygiene.all.read, got %v", recordedUser.EffectivePermissions)
		}
	}
}

func TestAuthenticator_Simulation_UserMode(t *testing.T) {
	pool := getTestPool(t)
	defer pool.Close()
	appStore := store.NewStore(pool)
	ctx := context.Background()

	adminUser, err := appStore.GetUserWithPermissionsByEmail(ctx, "developer@example.com")
	if err != nil {
		t.Fatalf("failed to get developer user: %v", err)
	}

	familyID := uuid.New()
	parentID := uuid.New()
	parentEmail := "simulated.parent@example.com"
	parent := models.Parent{
		ID:        parentID,
		FamilyID:  familyID,
		FirstName: "Simulated",
		LastName:  "Parent",
		Emails: models.MultiValueList{
			{Value: parentEmail, IdentifierEmail: true, AddressList: true},
		},
		Phones: models.MultiValueList{},
	}
	if err := appStore.UpdateFamilyParents(ctx, adminUser.ID, familyID, []models.Parent{parent}); err != nil {
		t.Fatalf("failed to seed parent: %v", err)
	}
	defer func() {
		_ = appStore.DeleteFamily(ctx, adminUser.ID, familyID)
	}()

	rolesCfg := roles.LoadDefault()
	authenticator := NewAuthenticator("mock", true, appStore, rolesCfg)

	var recordedUser *models.UserWithPermissions
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		recordedUser = GetUser(r.Context())
		w.WriteHeader(http.StatusOK)
	})
	handler := authenticator.Middleware(next)

	simCfg := models.SimulationConfig{
		Active:    true,
		Mode:      "user",
		UserEmail: parentEmail,
	}
	simBytes, _ := json.Marshal(simCfg)

	req := httptest.NewRequest("GET", "/api/contacts", nil)
	req.Header.Set("Authorization", "Bearer developer@example.com")
	req.AddCookie(&http.Cookie{
		Name:  "thweb_sim",
		Value: url.QueryEscape(string(simBytes)),
	})
	rec := httptest.NewRecorder()

	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d (%s)", rec.Code, rec.Body.String())
	}
	if recordedUser == nil {
		t.Fatal("expected recorded user")
	}

	// 1. Must still be in real user's name/email/ID
	if recordedUser.Email != "developer@example.com" {
		t.Errorf("expected Email %q, got %q", "developer@example.com", recordedUser.Email)
	}
	if recordedUser.ID != adminUser.ID {
		t.Errorf("expected ID %v, got %v", adminUser.ID, recordedUser.ID)
	}

	// 2. Simulation info attached
	if recordedUser.Simulation == nil || !recordedUser.Simulation.Active {
		t.Fatal("expected active simulation info")
	}
	if recordedUser.Simulation.SimulatedUser != parentEmail {
		t.Errorf("expected simulated user %q, got %q", parentEmail, recordedUser.Simulation.SimulatedUser)
	}

	// 3. Simulated FamilyID applied
	if recordedUser.FamilyID == nil || *recordedUser.FamilyID != familyID {
		t.Errorf("expected FamilyID %s, got %v", familyID, recordedUser.FamilyID)
	}

	// 4. Effective permissions are intersection
	if !recordedUser.HasPermission("contacts.all.read") {
		t.Error("expected user to have simulated contacts.all.read")
	}
	if !recordedUser.HasPermission("fees.self.read") {
		t.Error("expected user to have simulated fees.self.read")
	}
	// Superadmin wildcard should NOT be in effective permissions since simulated parent doesn't have it
	for _, p := range recordedUser.EffectivePermissions {
		if p == "*" {
			t.Error("wildcard * should NOT be in effective permissions during parent simulation")
		}
	}
	if recordedUser.HasPermission("families.all.write") {
		t.Error("families.all.write should NOT be permitted for simulated parent")
	}
}

func TestAuthenticator_Simulation_CustomMode(t *testing.T) {
	pool := getTestPool(t)
	defer pool.Close()
	appStore := store.NewStore(pool)

	rolesCfg := roles.LoadDefault()
	authenticator := NewAuthenticator("mock", true, appStore, rolesCfg)

	var recordedUser *models.UserWithPermissions
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		recordedUser = GetUser(r.Context())
		w.WriteHeader(http.StatusOK)
	})
	handler := authenticator.Middleware(next)

	simCfg := models.SimulationConfig{
		Active:      true,
		Mode:        "custom",
		Roles:       []string{"viewer"},
		Permissions: []string{"mealplan.view"},
	}
	simBytes, _ := json.Marshal(simCfg)

	req := httptest.NewRequest("GET", "/api/families", nil)
	req.Header.Set("Authorization", "Bearer developer@example.com")
	req.AddCookie(&http.Cookie{
		Name:  "thweb_sim",
		Value: url.QueryEscape(string(simBytes)),
	})
	rec := httptest.NewRecorder()

	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d (%s)", rec.Code, rec.Body.String())
	}
	if recordedUser == nil {
		t.Fatal("expected recorded user")
	}

	if !recordedUser.HasPermission("families.all.read") {
		t.Error("expected viewer permission families.all.read")
	}
	if !recordedUser.HasPermission("mealplan.view") {
		t.Error("expected direct custom permission mealplan.view")
	}
	if recordedUser.HasPermission("families.all.write") {
		t.Error("families.all.write should NOT be permitted")
	}
}

func TestAuthenticator_Simulation_CustomModePreservesIdentity(t *testing.T) {
	pool := getTestPool(t)
	defer pool.Close()
	appStore := store.NewStore(pool)
	ctx := context.Background()

	adminEmail := "admin.parent.customsim@example.com"
	createdAdmin, err := appStore.CreateUser(ctx, adminEmail, []string{"admin"}, nil)
	if err != nil {
		t.Fatalf("failed to create admin user: %v", err)
	}
	defer func() {
		_ = appStore.DeleteUser(ctx, createdAdmin.ID)
	}()

	familyID := uuid.New()
	parentID := uuid.New()
	parent := models.Parent{
		ID:        parentID,
		FamilyID:  familyID,
		FirstName: "Sabine",
		LastName:  "AdminParent",
		Emails: models.MultiValueList{
			{Value: adminEmail, IdentifierEmail: true, AddressList: true},
		},
		Phones: models.MultiValueList{},
	}
	if err := appStore.UpdateFamilyParents(ctx, createdAdmin.ID, familyID, []models.Parent{parent}); err != nil {
		t.Fatalf("failed to seed parent for admin user: %v", err)
	}
	defer func() {
		_ = appStore.DeleteFamily(ctx, createdAdmin.ID, familyID)
	}()

	rolesCfg := roles.LoadDefault()
	authenticator := NewAuthenticator("mock", true, appStore, rolesCfg)

	var recordedUser *models.UserWithPermissions
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		recordedUser = GetUser(r.Context())
		w.WriteHeader(http.StatusOK)
	})
	handler := authenticator.Middleware(next)

	simCfg := models.SimulationConfig{
		Active: true,
		Mode:   "custom",
		Roles:  []string{"parent_default"},
	}
	simBytes, _ := json.Marshal(simCfg)

	req := httptest.NewRequest("GET", "/api/me", nil)
	req.Header.Set("Authorization", "Bearer "+adminEmail)
	req.AddCookie(&http.Cookie{
		Name:  "thweb_sim",
		Value: url.QueryEscape(string(simBytes)),
	})
	rec := httptest.NewRecorder()

	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d (%s)", rec.Code, rec.Body.String())
	}
	if recordedUser == nil {
		t.Fatal("expected recorded user")
	}

	// Identity must be preserved from the actual user
	if recordedUser.Email != adminEmail {
		t.Errorf("expected Email %q, got %q", adminEmail, recordedUser.Email)
	}
	if recordedUser.FirstName != "Sabine" {
		t.Errorf("expected FirstName %q, got %q", "Sabine", recordedUser.FirstName)
	}
	if recordedUser.FamilyID == nil || *recordedUser.FamilyID != familyID {
		t.Errorf("expected FamilyID %s to be preserved, got %v", familyID, recordedUser.FamilyID)
	}
	if recordedUser.ParentID == nil || *recordedUser.ParentID != parentID {
		t.Errorf("expected ParentID %s to be preserved, got %v", parentID, recordedUser.ParentID)
	}

	// Effective permissions must reflect parent_default only (not admin *)
	if !recordedUser.HasPermission("fees.self.read") {
		t.Error("expected parent_default permission fees.self.read")
	}
	if !recordedUser.HasPermission("events.all.read") {
		t.Error("expected parent_default permission events.all.read")
	}
	if !recordedUser.HasPermission("families.self.selfservice") {
		t.Error("expected parent_default permission families.self.selfservice")
	}
	if recordedUser.HasPermission("fees.all.read") {
		t.Error("fees.all.read should NOT be permitted under parent_default simulation")
	}
	if recordedUser.HasPermission("families.all.write") {
		t.Error("families.all.write should NOT be permitted under parent_default simulation")
	}
}

func TestAuthenticator_Simulation_IdentityModesAndReadOnlyGuard(t *testing.T) {
	pool := getTestPool(t)
	defer pool.Close()
	appStore := store.NewStore(pool)
	ctx := context.Background()

	// Admin who is also a parent
	adminEmail := "admin.idmodes@example.com"
	createdAdmin, err := appStore.CreateUser(ctx, adminEmail, []string{"admin"}, nil)
	if err != nil {
		t.Fatalf("failed to create admin user: %v", err)
	}
	defer func() { _ = appStore.DeleteUser(ctx, createdAdmin.ID) }()

	adminFamilyID := uuid.New()
	adminParentID := uuid.New()
	if err := appStore.UpdateFamilyParents(ctx, createdAdmin.ID, adminFamilyID, []models.Parent{{
		ID:        adminParentID,
		FamilyID:  adminFamilyID,
		FirstName: "AdminFirst",
		LastName:  "AdminLast",
		Emails:    models.MultiValueList{{Value: adminEmail, IdentifierEmail: true}},
		Phones:    models.MultiValueList{},
	}}); err != nil {
		t.Fatalf("failed to seed admin parent: %v", err)
	}
	defer func() { _ = appStore.DeleteFamily(ctx, createdAdmin.ID, adminFamilyID) }()

	// Target user who is also an admin AND a parent (so writes would be permitted if not for read-only guard!)
	targetEmail := "target.idmodes@example.com"
	createdTarget, err := appStore.CreateUser(ctx, targetEmail, []string{"admin"}, nil)
	if err != nil {
		t.Fatalf("failed to create target user: %v", err)
	}
	defer func() { _ = appStore.DeleteUser(ctx, createdTarget.ID) }()

	targetFamilyID := uuid.New()
	targetParentID := uuid.New()
	if err := appStore.UpdateFamilyParents(ctx, createdAdmin.ID, targetFamilyID, []models.Parent{{
		ID:        targetParentID,
		FamilyID:  targetFamilyID,
		FirstName: "TargetFirst",
		LastName:  "TargetLast",
		Emails:    models.MultiValueList{{Value: targetEmail, IdentifierEmail: true}},
		Phones:    models.MultiValueList{},
	}}); err != nil {
		t.Fatalf("failed to seed target parent: %v", err)
	}
	defer func() { _ = appStore.DeleteFamily(ctx, createdAdmin.ID, targetFamilyID) }()

	authenticator := NewAuthenticator("mock", true, appStore, roles.LoadDefault())

	runReq := func(method, path string, simCfg models.SimulationConfig) (*httptest.ResponseRecorder, *models.UserWithPermissions, bool) {
		var recUser *models.UserWithPermissions
		var isROCtx bool
		next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			recUser = GetUser(r.Context())
			isROCtx = store.IsReadOnlyContext(r.Context())
			w.WriteHeader(http.StatusOK)
		})
		simBytes, _ := json.Marshal(simCfg)
		req := httptest.NewRequest(method, path, nil)
		req.Header.Set("Authorization", "Bearer "+adminEmail)
		req.AddCookie(&http.Cookie{Name: "thweb_sim", Value: url.QueryEscape(string(simBytes))})
		rec := httptest.NewRecorder()
		authenticator.Middleware(next).ServeHTTP(rec, req)
		return rec, recUser, isROCtx
	}

	// 1. mode="user", identity_mode="target" (and default "") -> adopts target identity + read-only guard active
	targetSim := models.SimulationConfig{Active: true, Mode: "user", UserEmail: targetEmail, IdentityMode: models.SimulationIdentityTarget}
	rec, u, isROCtx := runReq("GET", "/api/me", targetSim)
	if rec.Code != http.StatusOK || u == nil {
		t.Fatalf("expected 200 GET /api/me, got %d", rec.Code)
	}
	if u.FamilyID == nil || *u.FamilyID != targetFamilyID || u.ParentID == nil || *u.ParentID != targetParentID || u.FirstName != "TargetFirst" {
		t.Errorf("expected target identity, got family=%v parent=%v firstName=%q", u.FamilyID, u.ParentID, u.FirstName)
	}
	if !u.IsReadOnlySimulation() || !isROCtx {
		t.Errorf("expected read-only simulation & read-only store context, got readOnly=%v roCtx=%v", u.IsReadOnlySimulation(), isROCtx)
	}

	// Mutating requests MUST be blocked with 403 + simulation_read_only even though target has admin perms!
	for _, tc := range []struct{ method, path string }{
		{"PUT", "/api/self-service/parents"},
		{"POST", "/api/hygiene/certify"},
		{"POST", "/api/sync/token"},
		{"DELETE", "/api/families/" + targetFamilyID.String()},
		{"POST", "/api/families"},
	} {
		recMut, _, _ := runReq(tc.method, tc.path, targetSim)
		if recMut.Code != http.StatusForbidden {
			t.Errorf("%s %s: expected 403 in read-only target simulation, got %d", tc.method, tc.path, recMut.Code)
		}
		if !strings.Contains(recMut.Body.String(), "simulation_read_only") {
			t.Errorf("%s %s: expected simulation_read_only code in body, got %s", tc.method, tc.path, recMut.Body.String())
		}
	}

	// Allowlisted read-only POST & simulation-control endpoints MUST pass
	for _, tc := range []struct{ method, path string }{
		{"POST", "/api/fees/calculate"},
		{"POST", "/api/mealplan/weekly.pdf"},
		{"POST", "/api/activity"},
		{"POST", "/api/simulation"},
		{"DELETE", "/api/simulation"},
		{"POST", "/api/simulation/leave"},
	} {
		recAllow, _, _ := runReq(tc.method, tc.path, targetSim)
		if recAllow.Code != http.StatusOK {
			t.Errorf("%s %s: expected allowlisted endpoint to pass in read-only simulation, got %d (%s)", tc.method, tc.path, recAllow.Code, recAllow.Body.String())
		}
	}

	// 2. mode="user", identity_mode="self" -> keeps caller identity, read-only is FALSE, writes pass
	selfSim := models.SimulationConfig{Active: true, Mode: "user", UserEmail: targetEmail, IdentityMode: models.SimulationIdentitySelf}
	recSelf, uSelf, roCtxSelf := runReq("PUT", "/api/self-service/parents", selfSim)
	if recSelf.Code != http.StatusOK || uSelf == nil {
		t.Fatalf("expected 200 for mode=user identity_mode=self write, got %d (%s)", recSelf.Code, recSelf.Body.String())
	}
	if uSelf.FamilyID == nil || *uSelf.FamilyID != adminFamilyID || uSelf.ParentID == nil || *uSelf.ParentID != adminParentID || uSelf.FirstName != "AdminFirst" {
		t.Errorf("expected caller identity preserved, got family=%v parent=%v firstName=%q", uSelf.FamilyID, uSelf.ParentID, uSelf.FirstName)
	}
	if uSelf.IsReadOnlySimulation() || roCtxSelf {
		t.Errorf("expected writable mode for identity_mode=self, got readOnly=%v roCtx=%v", uSelf.IsReadOnlySimulation(), roCtxSelf)
	}

	// 3. mode="user", identity_mode="none" -> clears linked person identity, read-only is FALSE
	noneUserSim := models.SimulationConfig{Active: true, Mode: "user", UserEmail: targetEmail, IdentityMode: models.SimulationIdentityNone}
	recNoneU, uNoneU, roCtxNoneU := runReq("GET", "/api/me", noneUserSim)
	if recNoneU.Code != http.StatusOK || uNoneU == nil {
		t.Fatalf("expected 200 for mode=user identity_mode=none, got %d", recNoneU.Code)
	}
	if uNoneU.FamilyID != nil || uNoneU.ParentID != nil || uNoneU.EmployeeID != nil || uNoneU.FirstName != "" {
		t.Errorf("expected anonymous identity (all nil/empty), got family=%v parent=%v emp=%v firstName=%q", uNoneU.FamilyID, uNoneU.ParentID, uNoneU.EmployeeID, uNoneU.FirstName)
	}
	if uNoneU.IsReadOnlySimulation() || roCtxNoneU {
		t.Errorf("expected writable mode for identity_mode=none, got readOnly=%v roCtx=%v", uNoneU.IsReadOnlySimulation(), roCtxNoneU)
	}

	// 4. mode="custom", identity_mode="none" -> clears linked person identity, read-only is FALSE
	noneCustomSim := models.SimulationConfig{Active: true, Mode: "custom", Roles: []string{"parent_default"}, IdentityMode: models.SimulationIdentityNone}
	recNoneC, uNoneC, roCtxNoneC := runReq("GET", "/api/me", noneCustomSim)
	if recNoneC.Code != http.StatusOK || uNoneC == nil {
		t.Fatalf("expected 200 for mode=custom identity_mode=none, got %d", recNoneC.Code)
	}
	if uNoneC.FamilyID != nil || uNoneC.ParentID != nil || uNoneC.EmployeeID != nil || uNoneC.FirstName != "" {
		t.Errorf("expected anonymous identity in custom none mode, got family=%v parent=%v emp=%v firstName=%q", uNoneC.FamilyID, uNoneC.ParentID, uNoneC.EmployeeID, uNoneC.FirstName)
	}
	if uNoneC.IsReadOnlySimulation() || roCtxNoneC {
		t.Errorf("expected writable mode for custom identity_mode=none, got readOnly=%v roCtx=%v", uNoneC.IsReadOnlySimulation(), roCtxNoneC)
	}
}

func TestAuthenticator_Simulation_DeniedForNonAdmin(t *testing.T) {
	pool := getTestPool(t)
	defer pool.Close()
	appStore := store.NewStore(pool)
	ctx := context.Background()

	viewerEmail := "test.viewer.simulation@example.com"
	created, err := appStore.CreateUser(ctx, viewerEmail, []string{"viewer"}, nil)
	if err != nil {
		t.Fatalf("failed to create viewer user: %v", err)
	}
	defer func() {
		_ = appStore.DeleteUser(ctx, created.ID)
	}()

	rolesCfg := roles.LoadDefault()
	authenticator := NewAuthenticator("mock", true, appStore, rolesCfg)

	var recordedUser *models.UserWithPermissions
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		recordedUser = GetUser(r.Context())
		w.WriteHeader(http.StatusOK)
	})
	handler := authenticator.Middleware(next)

	// Viewer tries to simulate admin
	simCfg := models.SimulationConfig{
		Active:      true,
		Mode:        "custom",
		Roles:       []string{"admin"},
		Permissions: []string{"*"},
	}
	simBytes, _ := json.Marshal(simCfg)

	req := httptest.NewRequest("GET", "/api/families", nil)
	req.Header.Set("Authorization", "Bearer "+viewerEmail)
	req.AddCookie(&http.Cookie{
		Name:  "thweb_sim",
		Value: url.QueryEscape(string(simBytes)),
	})
	rec := httptest.NewRecorder()

	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d", rec.Code)
	}

	// Simulation must NOT be active because viewer lacks permissions.simulate!
	if recordedUser.Simulation != nil && recordedUser.Simulation.Active {
		t.Error("simulation must NOT be active for user without permissions.simulate")
	}
	if recordedUser.HasPermission("families.all.write") {
		t.Error("viewer must not gain families.all.write through unauthorized simulation")
	}
}

func TestAuthenticator_JobGrantedRoles(t *testing.T) {
	dbURL := "postgres://postgres:postgres@localhost:5432/thweb?sslmode=disable"
	ctx := context.Background()

	pool, err := pgxpool.New(ctx, dbURL)
	if err != nil {
		t.Skipf("skipping test: unable to connect to db: %v", err)
	}
	defer pool.Close()

	appStore := store.NewStore(pool)
	authenticator := NewAuthenticator("", true, appStore)

	testEmail := "bernd.jobtest@example.com"
	testAdminID := uuid.New()
	_, _ = pool.Exec(ctx, "INSERT INTO users (id, email, canonical_email) VALUES ($1, 'audit-admin@example.com', 'audit-admin@example.com') ON CONFLICT (id) DO NOTHING", testAdminID)
	defer func() {
		_, _ = pool.Exec(ctx, "DELETE FROM users WHERE id = $1", testAdminID)
	}()

	// Create a job with 'mga' role
	job, err := appStore.CreateJob(ctx, testAdminID, models.Job{
		Name:         "Schatzmeister",
		Description:  "Treasurer job",
		ContactEmail: "treasurer@example.com",
		Roles:        []string{"mga"},
	})
	if err != nil {
		t.Fatalf("CreateJob failed: %v", err)
	}
	defer func() {
		_ = appStore.DeleteJob(ctx, testAdminID, job.ID)
	}()

	// Create family and parent with identifier email
	famID := uuid.New()
	_, err = pool.Exec(ctx, "INSERT INTO families (id) VALUES ($1)", famID)
	if err != nil {
		t.Fatalf("failed to insert family: %v", err)
	}
	defer func() {
		_, _ = pool.Exec(ctx, "DELETE FROM families WHERE id = $1", famID)
	}()

	parentID := uuid.New()
	emailsJSON := `[{"value":"bernd.jobtest@example.com","identifier_email":true}]`
	_, err = pool.Exec(ctx, "INSERT INTO parents (id, family_id, first_name, last_name, emails) VALUES ($1, $2, 'Bernd', 'Jobtest', $3)", parentID, famID, emailsJSON)
	if err != nil {
		t.Fatalf("failed to insert parent: %v", err)
	}

	// Assign job to parent
	if err := appStore.SetParentJobs(ctx, testAdminID, parentID, []uuid.UUID{job.ID}); err != nil {
		t.Fatalf("SetParentJobs failed: %v", err)
	}
	defer func() {
		_ = appStore.SetParentJobs(ctx, testAdminID, parentID, []uuid.UUID{})
	}()

	var recordedUser *models.UserWithPermissions
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		recordedUser = GetUser(r.Context())
		w.WriteHeader(http.StatusOK)
	})
	handler := authenticator.Middleware(next)

	req := httptest.NewRequest("GET", "/api/fees", nil)
	req.Header.Set("Authorization", "Bearer "+testEmail)
	rec := httptest.NewRecorder()

	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d (%s)", rec.Code, rec.Body.String())
	}

	if recordedUser == nil {
		t.Fatalf("expected user in context")
	}
	hasMGA := false
	for _, r := range recordedUser.Roles {
		if r == "mga" {
			hasMGA = true
			break
		}
	}
	if !hasMGA {
		t.Fatalf("expected user to have 'mga' role granted via job, got: %+v", recordedUser.Roles)
	}
	if !recordedUser.HasPermission("families.all.write") {
		t.Fatalf("expected user to have families.all.write granted via job role, got: %+v", recordedUser.EffectivePermissions)
	}

	// Also verify simulation of this user
	simUser, err := authenticator.ResolveSimulatedUser(ctx, models.SimulationConfig{
		Active:    true,
		Mode:      "user",
		UserEmail: testEmail,
	})
	if err != nil {
		t.Fatalf("ResolveSimulatedUser failed: %v", err)
	}
	hasSimMGA := false
	for _, r := range simUser.Roles {
		if r == "mga" {
			hasSimMGA = true
			break
		}
	}
	if !hasSimMGA {
		t.Fatalf("expected simulated user to have 'mga' role, got: %+v", simUser.Roles)
	}
	if !simUser.HasPermission("families.all.write") {
		t.Fatalf("expected simulated user to have families.all.write granted via job role, got: %+v", simUser.EffectivePermissions)
	}
}

func TestAuthenticator_CanonicalEmail_GooglemailVsGmail(t *testing.T) {
	pool := getTestPool(t)
	defer pool.Close()
	ctx := context.Background()

	cfg := roles.LoadDefault()
	appStore := store.NewStore(pool)
	authenticator := NewAuthenticator("test-client", false, appStore, cfg)
	testSecret := "secret-canonical-123"
	authenticator.ProxySharedSecret = testSecret

	var recordedUser *models.UserWithPermissions
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		recordedUser = GetUser(r.Context())
		w.WriteHeader(http.StatusOK)
	})
	handler := authenticator.Middleware(next)

	// 1. User registered with @googlemail.com in users table
	userUID := uuid.New()
	googlemailUser := fmt.Sprintf("user-%s@googlemail.com", userUID.String()[:8])
	gmailUser := strings.Replace(googlemailUser, "@googlemail.com", "@gmail.com", 1)

	u, err := appStore.CreateUser(ctx, googlemailUser, []string{}, []string{"families.all.read"})
	if err != nil {
		t.Fatalf("CreateUser failed: %v", err)
	}
	defer func() {
		_ = appStore.DeleteUser(ctx, u.ID)
	}()

	// User logs in via proxy as @gmail.com
	req := httptest.NewRequest("GET", "/api/test", nil)
	req.Header.Set("X-Proxy-Secret", testSecret)
	req.Header.Set("X-Forwarded-Email", gmailUser)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 OK for gmail login matching googlemail user, got %d: %s", rec.Code, rec.Body.String())
	}
	if recordedUser == nil || !recordedUser.HasPermission("families.all.read") {
		t.Fatalf("expected user to have 'families.all.read' permission, got: %+v", recordedUser)
	}

	// 2. Parent registered with @googlemail.com as identifier email
	parentID := uuid.New()
	familyID := uuid.New()
	parentGooglemail := fmt.Sprintf("parent-%s@googlemail.com", parentID.String()[:8])
	parentGmail := strings.Replace(parentGooglemail, "@googlemail.com", "@gmail.com", 1)

	parent := models.Parent{
		ID:        parentID,
		FamilyID:  familyID,
		FirstName: "Auth",
		LastName:  "Canonical",
		Emails: models.MultiValueList{
			{
				Value:           parentGooglemail,
				IdentifierEmail: true,
				AddressList:     true,
			},
		},
	}
	if err := appStore.UpdateFamilyParents(ctx, u.ID, familyID, []models.Parent{parent}); err != nil {
		t.Fatalf("UpdateFamilyParents failed: %v", err)
	}
	defer func() {
		_, _ = pool.Exec(ctx, "DELETE FROM families WHERE id = $1", familyID)
	}()

	// Parent logs in as @gmail.com
	req = httptest.NewRequest("GET", "/api/test", nil)
	req.Header.Set("X-Proxy-Secret", testSecret)
	req.Header.Set("X-Forwarded-Email", parentGmail)
	rec = httptest.NewRecorder()
	recordedUser = nil
	handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 OK for gmail login matching googlemail parent, got %d: %s", rec.Code, rec.Body.String())
	}
	if recordedUser == nil || recordedUser.FamilyID == nil || *recordedUser.FamilyID != familyID {
		t.Fatalf("expected parent to be authenticated with familyID %v, got user: %+v", familyID, recordedUser)
	}

	// 3. User with dotted @googlemail.com logs in as dotless @gmail.com
	dottedUser := fmt.Sprintf("user.dot.%s@googlemail.com", uuid.New().String()[:6])
	u2, err := appStore.CreateUser(ctx, dottedUser, []string{}, []string{"families.all.read"})
	if err != nil {
		t.Fatalf("CreateUser failed: %v", err)
	}
	defer func() {
		_ = appStore.DeleteUser(ctx, u2.ID)
	}()

	parts := strings.Split(dottedUser, "@")
	dotlessGmail := strings.ReplaceAll(parts[0], ".", "") + "@gmail.com"

	req = httptest.NewRequest("GET", "/api/test", nil)
	req.Header.Set("X-Proxy-Secret", testSecret)
	req.Header.Set("X-Forwarded-Email", dotlessGmail)
	rec = httptest.NewRecorder()
	recordedUser = nil
	handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 OK for dotless gmail login matching dotted googlemail user, got %d: %s", rec.Code, rec.Body.String())
	}
	if recordedUser == nil || !recordedUser.HasPermission("families.all.read") {
		t.Fatalf("expected user to have 'families.all.read' permission, got: %+v", recordedUser)
	}
}


