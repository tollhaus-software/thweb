package api

import (
	"encoding/json"
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/pavolmarko/thweb-backend/internal/auth"
	"github.com/pavolmarko/thweb-backend/internal/ical"
	"github.com/pavolmarko/thweb-backend/internal/metrics"
	"github.com/pavolmarko/thweb-backend/internal/models"
	"github.com/pavolmarko/thweb-backend/internal/roles"
	"github.com/pavolmarko/thweb-backend/internal/store"
)

func resolveSyncUserEmail(u *models.UserWithPermissions) string {
	if u == nil {
		return ""
	}
	if u.IsSimulatingTargetIdentity() && u.Simulation.SimulatedUser != "" {
		return models.CanonicalEmail(u.Simulation.SimulatedUser)
	}
	return models.CanonicalEmail(u.Email)
}

func isLocalhostHost(host string) bool {
	h := strings.ToLower(strings.TrimSpace(host))
	if idx := strings.LastIndex(h, ":"); idx != -1 && !strings.HasSuffix(h, "]") {
		h = h[:idx]
	}
	return h == "localhost" || h == "127.0.0.1" || h == "[::1]" || strings.HasSuffix(h, ".localhost")
}

func externalSchemeAndHost(r *http.Request) (scheme string, host string) {
	host = strings.TrimSpace(r.Header.Get("X-Forwarded-Host"))
	if host == "" {
		host = strings.TrimSpace(r.Host)
	}
	if host == "" {
		host = "tollhaus.app"
	}

	if !isLocalhostHost(host) {
		return "https", host
	}

	scheme = strings.ToLower(strings.TrimSpace(r.Header.Get("X-Forwarded-Proto")))
	if scheme != "http" && scheme != "https" {
		if r.TLS != nil {
			scheme = "https"
		} else {
			scheme = "http"
		}
	}
	return scheme, host
}

func buildSyncURLs(r *http.Request, token string) (icsURL, webcalURL, googleCalURL string) {
	scheme, host := externalSchemeAndHost(r)
	path := fmt.Sprintf("/sync/%s/calendar.ics", token)
	icsURL = fmt.Sprintf("%s://%s%s", scheme, host, path)
	webcalURL = fmt.Sprintf("webcal://%s%s", host, path)
	googleCalURL = "https://calendar.google.com/calendar/r/settings/addbyurl"
	return icsURL, webcalURL, googleCalURL
}

// HandleGetSyncToken returns metadata and the reconstructed active sync URLs for the authenticated user.
func (s *Server) HandleGetSyncToken(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	if user == nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	email := resolveSyncUserEmail(user)
	info, err := s.Store.GetUserSyncTokenInfo(r.Context(), email)
	if err != nil {
		httpErrorLog(w, r, "Failed to query sync token info", http.StatusInternalServerError, err)
		return
	}
	if info.HasToken && info.Token == "" && !user.IsReadOnlySimulation() {
		// Upgrade any legacy row created before token_nonce was introduced so URLs are always available.
		var uidPtr *uuid.UUID
		if !user.IsSimulatingTargetIdentity() && user.ID != uuid.Nil {
			idCopy := user.ID
			uidPtr = &idCopy
		}
		if token, createdAt, updatedAt, upErr := s.Store.UpsertUserSyncToken(r.Context(), email, uidPtr, info.Label); upErr == nil {
			info.Token = token
			info.CreatedAt = &createdAt
			info.UpdatedAt = &updatedAt
		}
	}
	if info.HasToken && info.Token != "" {
		info.IcsURL, info.WebcalURL, info.GoogleCalURL = buildSyncURLs(r, info.Token)
	}
	jsonResponse(w, info)
}

// HandleIssueSyncToken generates or rotates the authenticated user's 256-bit sync token.
func (s *Server) HandleIssueSyncToken(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	if user == nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	email := resolveSyncUserEmail(user)

	var req struct {
		Label string `json:"label"`
	}
	if r.Body != nil {
		_ = json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&req)
	}

	var uidPtr *uuid.UUID
	if !user.IsSimulatingTargetIdentity() && user.ID != uuid.Nil {
		idCopy := user.ID
		uidPtr = &idCopy
	}

	token, createdAt, updatedAt, err := s.Store.UpsertUserSyncToken(r.Context(), email, uidPtr, req.Label)
	if err != nil {
		httpErrorLog(w, r, "Failed to generate sync token", http.StatusInternalServerError, err)
		return
	}

	label := strings.TrimSpace(req.Label)
	if label == "" {
		label = "Mobile Sync"
	}
	icsURL, webcalURL, googleCalURL := buildSyncURLs(r, token)

	jsonResponse(w, models.UserSyncTokenIssuedResponse{
		Token:        token,
		IcsURL:       icsURL,
		WebcalURL:    webcalURL,
		GoogleCalURL: googleCalURL,
		Label:        label,
		CreatedAt:    createdAt,
		UpdatedAt:    updatedAt,
	})
}

// HandleRevokeSyncToken revokes (deletes) the authenticated user's sync token.
func (s *Server) HandleRevokeSyncToken(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	if user == nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	email := resolveSyncUserEmail(user)
	if err := s.Store.DeleteUserSyncToken(r.Context(), email); err != nil {
		httpErrorLog(w, r, "Failed to revoke sync token", http.StatusInternalServerError, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func xmlEscape(s string) string {
	var b strings.Builder
	_ = xml.EscapeText(&b, []byte(s))
	return b.String()
}

// RenderCalendarMobileConfig generates an Apple Configuration Profile (.mobileconfig)
// containing a com.apple.subscribedcalendar.account payload for the given calendar .ics URL.
func RenderCalendarMobileConfig(icsURL string, userEmail string) string {
	profileUUID := uuid.NewSHA1(uuid.NameSpaceURL, []byte("mobileconfig:profile:"+userEmail)).String()
	subCalUUID := uuid.NewSHA1(uuid.NameSpaceURL, []byte("mobileconfig:subcal:"+userEmail)).String()

	return fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>PayloadContent</key>
	<array>
		<dict>
			<key>PayloadDescription</key>
			<string>Abonniert den Tollhaus-Terminkalender (inkl. eigener Kochdienste)</string>
			<key>PayloadDisplayName</key>
			<string>Tollhaus Kalender</string>
			<key>PayloadIdentifier</key>
			<string>app.tollhaus.sync.calendar.%s</string>
			<key>PayloadOrganization</key>
			<string>Tollhaus e.V. Stuttgart</string>
			<key>PayloadType</key>
			<string>com.apple.subscribedcalendar.account</string>
			<key>PayloadUUID</key>
			<string>%s</string>
			<key>PayloadVersion</key>
			<integer>1</integer>
			<key>SubCalAccountDescription</key>
			<string>Tollhaus Kalender</string>
			<key>SubCalAccountHostName</key>
			<string>%s</string>
			<key>SubCalAccountUseSSL</key>
			<true/>
		</dict>
	</array>
	<key>PayloadDescription</key>
	<string>Richtet den schreibgeschützten Tollhaus-Kalender auf Ihrem iPhone, iPad oder Mac ein. Durch Entfernen dieses Profils werden alle Tollhaus-Termine wieder vollständig entfernt.</string>
	<key>PayloadDisplayName</key>
	<string>Tollhaus Kalender</string>
	<key>PayloadIdentifier</key>
	<string>app.tollhaus.sync.profile</string>
	<key>PayloadOrganization</key>
	<string>Tollhaus e.V. Stuttgart</string>
	<key>PayloadRemovalDisallowed</key>
	<false/>
	<key>PayloadType</key>
	<string>Configuration</string>
	<key>PayloadUUID</key>
	<string>%s</string>
	<key>PayloadVersion</key>
	<integer>1</integer>
</dict>
</plist>
`, xmlEscape(subCalUUID), xmlEscape(subCalUUID), xmlEscape(icsURL), xmlEscape(profileUUID))
}

// HandleDownloadSyncMobileConfig issues (or uses a provided valid) sync token for the user
// and returns a downloadable Apple .mobileconfig profile for 1-click iOS/macOS calendar setup.
func (s *Server) HandleDownloadSyncMobileConfig(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	if user == nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	email := resolveSyncUserEmail(user)

	// If the caller passes an existing valid token in ?token=... that belongs to this user, reuse it.
	// Otherwise, if the user already has an active deterministic token in user_sync_tokens, reuse it
	// so downloading .mobileconfig on a second device never invalidates existing devices!
	token := strings.TrimSpace(r.URL.Query().Get("token"))
	reuseValid := false
	if store.IsValidSyncTokenFormat(token) {
		if ownerEmail, err := s.Store.LookupUserEmailBySyncToken(r.Context(), token); err == nil && ownerEmail == email {
			reuseValid = true
		}
	}
	if !reuseValid {
		if info, err := s.Store.GetUserSyncTokenInfo(r.Context(), email); err == nil && info.HasToken && info.Token != "" {
			token = info.Token
			reuseValid = true
		}
	}
	if !reuseValid {
		if user.IsReadOnlySimulation() {
			auth.WriteSimulationReadOnlyError(w)
			return
		}
		var uidPtr *uuid.UUID
		if !user.IsSimulatingTargetIdentity() && user.ID != uuid.Nil {
			idCopy := user.ID
			uidPtr = &idCopy
		}
		var err error
		token, _, _, err = s.Store.UpsertUserSyncToken(r.Context(), email, uidPtr, "Apple iOS/macOS Profile")
		if err != nil {
			httpErrorLog(w, r, "Failed to generate sync token for mobileconfig", http.StatusInternalServerError, err)
			return
		}
	}

	icsURL, _, _ := buildSyncURLs(r, token)
	profileXML := RenderCalendarMobileConfig(icsURL, email)

	w.Header().Set("Content-Type", "application/x-apple-aspen-config; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="tollhaus-kalender.mobileconfig"`)
	w.Header().Set("Cache-Control", "private, no-store, max-age=0")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(profileXML))
}

// NewSyncHTTPHandler builds the token-gated HTTP handler for /sync/<token>/calendar.ics.
// It enforces the Pre-Parse Token Gate before reading r.Body or executing any calendar logic,
// and dynamically checks that the token owner still holds both events.all.read and events.ics.
func NewSyncHTTPHandler(appStore *store.Store, rolesCfg *roles.Config) http.Handler {
	authenticator := auth.NewAuthenticator("", false, appStore, rolesCfg)

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		protocol := "ics"

		recordResponse := func(status int) {
			metrics.SyncRequestsTotal.WithLabelValues(protocol, r.Method, strconv.Itoa(status)).Inc()
			metrics.SyncRequestDurationSeconds.WithLabelValues(protocol).Observe(time.Since(start).Seconds())
		}

		// Clean path without leaking token in any log
		path := strings.TrimPrefix(r.URL.Path, "/")
		// Expect: sync/<token>/calendar.ics
		parts := strings.Split(path, "/")
		if len(parts) != 3 || parts[0] != "sync" || parts[2] != "calendar.ics" {
			metrics.SyncGateRejectionsTotal.WithLabelValues("invalid_format").Inc()
			recordResponse(http.StatusNotFound)
			http.NotFound(w, r)
			return
		}

		token := parts[1]
		if !store.IsValidSyncTokenFormat(token) {
			metrics.SyncGateRejectionsTotal.WithLabelValues("invalid_format").Inc()
			recordResponse(http.StatusNotFound)
			http.NotFound(w, r)
			return
		}

		userEmail, err := appStore.LookupUserEmailBySyncToken(r.Context(), token)
		if err != nil || userEmail == "" {
			metrics.SyncGateRejectionsTotal.WithLabelValues("unknown_token").Inc()
			recordResponse(http.StatusNotFound)
			http.NotFound(w, r)
			return
		}

		user, err := authenticator.ResolveUserByEmail(r.Context(), userEmail)
		if err != nil || user == nil {
			metrics.SyncGateRejectionsTotal.WithLabelValues("unknown_token").Inc()
			recordResponse(http.StatusNotFound)
			http.NotFound(w, r)
			return
		}

		if !user.HasPermission("events.all.read") || !user.HasPermission("events.ics") {
			metrics.SyncGateRejectionsTotal.WithLabelValues("missing_permission").Inc()
			recordResponse(http.StatusNotFound)
			http.NotFound(w, r)
			return
		}

		if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Method != http.MethodOptions {
			recordResponse(http.StatusMethodNotAllowed)
			w.Header().Set("Allow", "GET, HEAD, OPTIONS")
			http.Error(w, "Method Not Allowed", http.StatusMethodNotAllowed)
			return
		}

		if r.Method == http.MethodOptions {
			w.Header().Set("Allow", "GET, HEAD, OPTIONS")
			recordResponse(http.StatusNoContent)
			w.WriteHeader(http.StatusNoContent)
			return
		}

		loc, err := time.LoadLocation("Europe/Berlin")
		var now time.Time
		if err == nil {
			now = time.Now().In(loc)
		} else {
			now = time.Now().UTC()
		}

		// Time window: now - 3 months to now + 18 months
		startDate := now.AddDate(0, -3, 0).Format("2006-01-02")
		endDate := now.AddDate(0, 18, 0).Format("2006-01-02")

		scope := appStore.ResolveUserEventScope(r.Context(), user)
		events, err := appStore.ListScopedICSCalendarEventsForUser(r.Context(), startDate, endDate, scope)
		if err != nil {
			recordResponse(http.StatusInternalServerError)
			http.Error(w, "Failed to render calendar feed", http.StatusInternalServerError)
			return
		}

		icsPayload := ical.RenderCalendar(events, now, scope.ParentID, scope.EmployeeID, scope.FirstName)

		w.Header().Set("Content-Type", "text/calendar; charset=utf-8")
		w.Header().Set("Content-Disposition", `inline; filename="tollhaus-kalender.ics"`)
		w.Header().Set("Cache-Control", "private, no-cache, must-revalidate")
		recordResponse(http.StatusOK)
		w.WriteHeader(http.StatusOK)
		if r.Method != http.MethodHead {
			_, _ = w.Write([]byte(icsPayload))
		}
	})
}
