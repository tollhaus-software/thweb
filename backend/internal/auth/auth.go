package auth

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/pavolmarko/thweb-backend/internal/metrics"
	"github.com/pavolmarko/thweb-backend/internal/models"
	"github.com/pavolmarko/thweb-backend/internal/roles"
	"github.com/pavolmarko/thweb-backend/internal/store"
	"google.golang.org/api/idtoken"
)

type contextKey string

const UserContextKey contextKey = "user"
const AccessTokenContextKey contextKey = "access_token"

type Authenticator struct {
	GoogleClientID    string
	AllowMockAuth     bool
	ProxySharedSecret string
	Store             *store.Store
	RolesConfig       *roles.Config
	ActivityRecorder  *metrics.ActivityRecorder
}

func NewAuthenticator(clientID string, allowMockAuth bool, store *store.Store, rolesConfig ...*roles.Config) *Authenticator {
	var rc *roles.Config
	if len(rolesConfig) > 0 && rolesConfig[0] != nil {
		rc = rolesConfig[0]
	} else {
		rc = roles.LoadDefault()
	}
	return &Authenticator{
		GoogleClientID: clientID,
		AllowMockAuth:  allowMockAuth,
		Store:          store,
		RolesConfig:    rc,
	}
}

func writeJSONError(w http.ResponseWriter, message string, statusCode int) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(statusCode)
	json.NewEncoder(w).Encode(map[string]string{"error": message})
}

// ExtractKioskNameFromDN extracts the Common Name (CN) or device identifier from an X-Client-DN header value.
// Handles RFC 2253 ("CN=kiosk-kitchen,O=Traumhaus Kiosk"), legacy OpenSSL ("/CN=kiosk-kitchen/O=..."),
// or plain device names ("kiosk-kitchen").
func ExtractKioskNameFromDN(dn string) string {
	trimmed := strings.TrimSpace(dn)
	if trimmed == "" {
		return ""
	}
	parts := strings.FieldsFunc(trimmed, func(r rune) bool {
		return r == ',' || r == '/'
	})
	for _, part := range parts {
		kv := strings.SplitN(strings.TrimSpace(part), "=", 2)
		if len(kv) == 2 && strings.EqualFold(strings.TrimSpace(kv[0]), "CN") {
			return strings.TrimSpace(kv[1])
		}
	}
	return trimmed
}

// IsAllowedKioskPath returns true if the request path is permitted for mTLS kiosk access.
func IsAllowedKioskPath(path string) bool {
	cleanPath := strings.TrimSuffix(path, "/")
	return cleanPath == "/api/dashboard" ||
		strings.HasPrefix(cleanPath, "/api/dashboard/") ||
		cleanPath == "/api/allergies/summary" ||
		cleanPath == "/api/meal-allergens" ||
		strings.HasPrefix(cleanPath, "/api/meal-allergens/") ||
		cleanPath == "/ws" ||
		cleanPath == "/api/ws"
}

func (a *Authenticator) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rawAccessToken := ExtractKmsAccessToken(r)

		// 1. Check if request is authenticated via client certificate (mTLS) from edge gateway
		if r.Header.Get("X-Client-Verified") == "SUCCESS" && IsAllowedKioskPath(r.URL.Path) {
			dn := strings.TrimSpace(r.Header.Get("X-Client-DN"))
			kioskName := ExtractKioskNameFromDN(dn)
			kioskEmail := "kiosk@internal"
			if dn != "" {
				kioskEmail = "kiosk+" + dn + "@internal"
			}
			kioskRoles, kioskPerms := a.RolesAndPermissionsForTriggers([]string{roles.AutoGrantKioskCert}, r.Context())
			kioskUser := &models.UserWithPermissions{
				Email:                kioskEmail,
				Roles:                kioskRoles,
				Permissions:          kioskPerms,
				EffectivePermissions: kioskPerms,
				IsKiosk:              true,
				KioskName:            kioskName,
			}
			kioskUser.ActualUser = kioskUser
			if len(kioskUser.Roles) > 0 {
				denied := a.DeniedPermissionsForRoles(r.Context(), kioskUser.Roles)
				kioskUser.RemovePermissions(denied)
			}
			if a.ActivityRecorder != nil {
				a.ActivityRecorder.RecordHTTPRequest(r, "kiosk_mtls", "")
			}
			ctx := context.WithValue(r.Context(), UserContextKey, kioskUser)
			ctx = context.WithValue(ctx, AccessTokenContextKey, rawAccessToken)
			next.ServeHTTP(w, r.WithContext(ctx))
			return
		}

		var email string
		var authMethod string

		// 2. Check if request is authenticated via trusted reverse proxy with shared secret
		proxySecret := strings.TrimSpace(r.Header.Get("X-Proxy-Secret"))
		if a.ProxySharedSecret != "" && proxySecret != "" && subtle.ConstantTimeCompare([]byte(proxySecret), []byte(a.ProxySharedSecret)) == 1 {
			if headerEmail := strings.TrimSpace(r.Header.Get("X-Forwarded-Email")); headerEmail != "" && headerEmail != "null" && headerEmail != "undefined" {
				email = headerEmail
				authMethod = "oauth2_proxy"
			}
		}

		// 3. Fallback to Google ID token or mock auth if not authenticated via proxy secret
		if email == "" {
			idToken := ExtractIDToken(r)

			if a.AllowMockAuth {
				// Local development mode (ALLOW_MOCK_AUTH=true)
				if headerEmail := r.Header.Get("X-Forwarded-Email"); headerEmail != "" && headerEmail != "null" && headerEmail != "undefined" {
					email = headerEmail
				} else if idToken != "" {
					email = idToken
				} else {
					email = "developer@example.com"
				}
				authMethod = "mock"
			} else {
				// Standalone zero-trust mode: Require valid Google ID token cryptographically verified against Google RSA keys
				if idToken == "" {
					writeJSONError(w, "Unauthorized: missing ID token", http.StatusUnauthorized)
					return
				}

				payload, err := idtoken.Validate(r.Context(), idToken, a.GoogleClientID)
				if err != nil {
					log.Printf("[AUTH ERROR] Google ID token validation failed: %v", err)
					writeJSONError(w, "Invalid Google ID token", http.StatusUnauthorized)
					return
				}

				emailClaim, ok := payload.Claims["email"].(string)
				if !ok || emailClaim == "" {
					writeJSONError(w, "Token missing email claim", http.StatusUnauthorized)
					return
				}
				email = emailClaim
				authMethod = "id_token"
			}
		}

		email = models.CanonicalEmail(email)

		var user *models.UserWithPermissions
		if a.Store != nil {
			var err error
			user, err = a.Store.GetUserWithPermissionsByEmail(r.Context(), email)
			if err != nil {
				if err == pgx.ErrNoRows {
					parentID, familyID, pErr := a.Store.GetParentInfoByIdentifierEmail(r.Context(), email)
					if pErr != nil {
						log.Printf("[AUTH ERROR] Failed to check identifier email %q: %v", email, pErr)
						writeJSONError(w, "Database error: "+pErr.Error(), http.StatusInternalServerError)
						return
					}
					empID, empTypes, eErr := a.Store.GetEmployeeInfoByIdentifierEmail(r.Context(), email)
					if eErr != nil {
						log.Printf("[AUTH ERROR] Failed to check employee identifier email %q: %v", email, eErr)
						writeJSONError(w, "Database error: "+eErr.Error(), http.StatusInternalServerError)
						return
					}

					var jobRoles []string
					if parentID != nil {
						if jr, err := a.Store.GetJobRolesForParent(r.Context(), *parentID); err == nil {
							jobRoles = append(jobRoles, jr...)
						}
					}
					if empID != nil {
						if jr, err := a.Store.GetJobRolesForEmployee(r.Context(), *empID); err == nil {
							jobRoles = append(jobRoles, jr...)
						}
					}

					triggers := a.TriggersForIdentifierEmail(familyID, empTypes)
					if len(triggers) == 0 && len(jobRoles) == 0 {
						log.Printf("[AUTH WARNING] User email %q not found in allow-list or identifier emails", email)
						w.Header().Set("Content-Type", "application/json")
						w.WriteHeader(http.StatusForbidden)
						json.NewEncoder(w).Encode(map[string]string{
							"error": "User not allowed",
							"email": email,
						})
						return
					}
					identRoles, identPerms := a.RolesAndPermissionsForTriggers(triggers, r.Context())

					allRolesMap := make(map[string]bool)
					for _, r := range identRoles {
						allRolesMap[r] = true
					}
					for _, r := range jobRoles {
						allRolesMap[r] = true
					}
					var combinedRoles []string
					for r := range allRolesMap {
						combinedRoles = append(combinedRoles, r)
					}

					jobRolePerms := a.PermissionsForRoles(r.Context(), jobRoles)

					allPermsMap := make(map[string]bool)
					for _, p := range identPerms {
						allPermsMap[p] = true
					}
					for _, p := range jobRolePerms {
						allPermsMap[p] = true
					}
					effectivePerms := make([]string, 0, len(allPermsMap))
					for p := range allPermsMap {
						effectivePerms = append(effectivePerms, p)
					}

					user = &models.UserWithPermissions{
						Email:                email,
						Roles:                combinedRoles,
						Permissions:          identPerms,
						EffectivePermissions: effectivePerms,
						FamilyID:             familyID,
						ParentID:             parentID,
						EmployeeID:           empID,
					}
				} else {
					log.Printf("[AUTH ERROR] Failed to fetch user %q from database: %v", email, err)
					writeJSONError(w, "Database error: "+err.Error(), http.StatusInternalServerError)
					return
				}
			} else {
				parentID, familyID, pErr := a.Store.GetParentInfoByIdentifierEmail(r.Context(), email)
				if pErr == nil && familyID != nil {
					user.FamilyID = familyID
					user.ParentID = parentID
				}
				empID, empTypes, _ := a.Store.GetEmployeeInfoByIdentifierEmail(r.Context(), email)
				if empID != nil {
					user.EmployeeID = empID
				}
				triggers := a.TriggersForIdentifierEmail(familyID, empTypes)

				var jobRoles []string
				if parentID != nil {
					if jr, err := a.Store.GetJobRolesForParent(r.Context(), *parentID); err == nil {
						jobRoles = append(jobRoles, jr...)
					}
				}
				if empID != nil {
					if jr, err := a.Store.GetJobRolesForEmployee(r.Context(), *empID); err == nil {
						jobRoles = append(jobRoles, jr...)
					}
				}

				if len(triggers) > 0 || len(jobRoles) > 0 {
					identRoles, implicitPerms := a.RolesAndPermissionsForTriggers(triggers, r.Context())
					for _, ir := range append(identRoles, jobRoles...) {
						found := false
						for _, r := range user.Roles {
							if r == ir {
								found = true
								break
							}
						}
						if !found {
							user.Roles = append(user.Roles, ir)
						}
					}
					jobRolePerms := a.PermissionsForRoles(r.Context(), jobRoles)
					permSet := make(map[string]bool)
					for _, p := range user.EffectivePermissions {
						permSet[p] = true
					}
					for _, p := range implicitPerms {
						permSet[p] = true
					}
					for _, p := range jobRolePerms {
						permSet[p] = true
					}
					user.EffectivePermissions = make([]string, 0, len(permSet))
					for p := range permSet {
						user.EffectivePermissions = append(user.EffectivePermissions, p)
					}
				}
			}
		} else {
			user = &models.UserWithPermissions{
				Email: email,
			}
		}

		user.EnsureImpliedPermissions()

		if len(user.Roles) > 0 {
			denied := a.DeniedPermissionsForRoles(r.Context(), user.Roles)
			user.RemovePermissions(denied)
		}

		// Populate FirstName for the authenticated user before applying any simulation override
		if user != nil && user.FirstName == "" && a.Store != nil {
			if fn, err := a.Store.GetFirstNameByIdentifierEmail(r.Context(), user.Email); err == nil && fn != "" {
				user.FirstName = fn
			}
		}

		// Record authenticated user activity using verbatim headers (before simulation override)
		if a.ActivityRecorder != nil {
			a.ActivityRecorder.RecordHTTPRequest(r, authMethod, user.Email)
		}

		// 4. Check if role/permissions simulation is active
		simCfg := ExtractSimulationConfig(r)
		if simCfg != nil && simCfg.Active {
			if user.HasPermission("permissions.simulate") {
				identityMode, idErr := models.NormalizeSimulationIdentityMode(simCfg.Mode, simCfg.IdentityMode)
				if idErr != nil {
					log.Printf("[AUTH WARNING] Invalid simulation identity mode: %v", idErr)
				} else if simUser, err := a.ResolveSimulatedUser(r.Context(), *simCfg); err == nil && simUser != nil {
					intersected := models.IntersectPermissions(user.EffectivePermissions, simUser.EffectivePermissions)
					var firstName string
					var familyID, parentID, employeeID *uuid.UUID
					switch identityMode {
					case models.SimulationIdentityTarget:
						firstName = simUser.FirstName
						familyID = simUser.FamilyID
						parentID = simUser.ParentID
						employeeID = simUser.EmployeeID
					case models.SimulationIdentitySelf:
						firstName = user.FirstName
						familyID = user.FamilyID
						parentID = user.ParentID
						employeeID = user.EmployeeID
					case models.SimulationIdentityNone:
						// Anonymous simulation: no linked person, family, or employee identity
					}
					readOnly := identityMode == models.SimulationIdentityTarget
					activeUser := &models.UserWithPermissions{
						ID:                   user.ID,
						Email:                user.Email,
						CanonicalEmail:       user.CanonicalEmail,
						FirstName:            firstName,
						Roles:                simUser.Roles,
						Permissions:          simUser.Permissions,
						EffectivePermissions: intersected,
						FamilyID:             familyID,
						ParentID:             parentID,
						EmployeeID:           employeeID,
						LastLogin:            user.LastLogin,
						CreatedAt:            user.CreatedAt,
						UpdatedAt:            user.UpdatedAt,
						ActualUser:           user,
						Simulation: &models.SimulationInfo{
							Active:                       true,
							Mode:                         simCfg.Mode,
							IdentityMode:                 identityMode,
							ReadOnly:                     readOnly,
							SimulatedUser:                simCfg.UserEmail,
							SimulatedRoles:               simUser.Roles,
							SimulatedPermissions:         simUser.Permissions,
							OriginalEmail:                user.Email,
							OriginalRoles:                user.Roles,
							OriginalEffectivePermissions: user.EffectivePermissions,
						},
					}
					user = activeUser
				} else {
					log.Printf("[AUTH WARNING] Failed to resolve simulated user: %v", err)
				}
			} else {
				log.Printf("[AUTH WARNING] Simulation requested by %q without permissions.simulate; ignoring simulation", user.Email)
			}
		}

		// 5. Enforce read-only guard when simulating another user's identity
		if user != nil && user.IsReadOnlySimulation() && !IsAllowedReadOnlySimulationRequest(r) {
			WriteSimulationReadOnlyError(w)
			return
		}

		ctx := context.WithValue(r.Context(), UserContextKey, user)
		ctx = context.WithValue(ctx, AccessTokenContextKey, rawAccessToken)
		if user != nil && user.IsReadOnlySimulation() {
			ctx = store.WithReadOnlyContext(ctx)
		}
		next.ServeHTTP(w, r.WithContext(ctx))
		return
	})
}

// WriteSimulationReadOnlyError writes a consistent 403 JSON response when a mutation is blocked
// during read-only user simulation.
func WriteSimulationReadOnlyError(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusForbidden)
	json.NewEncoder(w).Encode(map[string]string{
		"error": "Read-only mode: modifying actions are disabled while simulating another user",
		"code":  "simulation_read_only",
	})
}

// IsAllowedReadOnlySimulationRequest reports whether r is allowed while a read-only simulation
// is active. All GET/HEAD/OPTIONS requests are permitted (subject to Store read-only DB guards),
// plus a small explicit allowlist of simulation-control and non-mutating POST endpoints.
func IsAllowedReadOnlySimulationRequest(r *http.Request) bool {
	switch r.Method {
	case http.MethodGet, http.MethodHead, http.MethodOptions:
		return true
	}

	cleanPath := strings.TrimSuffix(r.URL.Path, "/")
	switch {
	case cleanPath == "/api/simulation" && (r.Method == http.MethodPost || r.Method == http.MethodDelete):
		return true
	case cleanPath == "/api/simulation/leave" && r.Method == http.MethodPost:
		return true
	case cleanPath == "/api/fees/calculate" && r.Method == http.MethodPost:
		return true
	case cleanPath == "/api/mealplan/weekly.pdf" && r.Method == http.MethodPost:
		return true
	case cleanPath == "/api/activity" && r.Method == http.MethodPost:
		return true
	default:
		return false
	}
}

// ExtractSimulationConfig extracts simulation parameters from cookie or request headers.
func ExtractSimulationConfig(r *http.Request) *models.SimulationConfig {
	// 1. Try Cookie "thweb_sim"
	if cookie, err := r.Cookie("thweb_sim"); err == nil && cookie.Value != "" {
		val := cookie.Value
		if unescaped, err := url.QueryUnescape(val); err == nil {
			val = unescaped
		}
		var cfg models.SimulationConfig
		if err := json.Unmarshal([]byte(val), &cfg); err == nil && cfg.Active {
			return &cfg
		}
	}

	// 2. Try Header "X-Simulation"
	if h := r.Header.Get("X-Simulation"); h != "" {
		var cfg models.SimulationConfig
		if err := json.Unmarshal([]byte(h), &cfg); err == nil && cfg.Active {
			return &cfg
		}
	}

	// 3. Try individual headers
	if mode := strings.TrimSpace(r.Header.Get("X-Simulation-Mode")); mode != "" {
		cfg := &models.SimulationConfig{
			Active:       true,
			Mode:         mode,
			IdentityMode: strings.TrimSpace(r.Header.Get("X-Simulation-Identity")),
			UserEmail:    strings.TrimSpace(r.Header.Get("X-Simulation-User")),
		}
		if rolesH := strings.TrimSpace(r.Header.Get("X-Simulation-Roles")); rolesH != "" {
			for _, r := range strings.Split(rolesH, ",") {
				if trimmed := strings.TrimSpace(r); trimmed != "" {
					cfg.Roles = append(cfg.Roles, trimmed)
				}
			}
		}
		if permsH := strings.TrimSpace(r.Header.Get("X-Simulation-Permissions")); permsH != "" {
			for _, p := range strings.Split(permsH, ",") {
				if trimmed := strings.TrimSpace(p); trimmed != "" {
					cfg.Permissions = append(cfg.Permissions, trimmed)
				}
			}
		}
		return cfg
	}

	return nil
}

// TriggersForIdentifierEmail returns all auto-grant triggers applicable to the given parent and employee identifiers.
func (a *Authenticator) TriggersForIdentifierEmail(familyID *uuid.UUID, empTypes []string) []string {
	var triggers []string
	if familyID != nil {
		triggers = append(triggers, roles.AutoGrantParentIdentifierEmail)
	}
	for _, t := range empTypes {
		tr := roles.EmployeeTypeToTrigger(t)
		if tr != "" {
			triggers = append(triggers, tr)
		}
	}
	return triggers
}

// RolesAndPermissionsForTriggers resolves configured (or fallback) roles and deduplicated permissions for the given triggers.
// Permissions for the triggered role IDs are resolved from the database Store (roles table) first,
// falling back to RolesConfig or built-in defaults only if a role does not exist in the database.
func (a *Authenticator) RolesAndPermissionsForTriggers(triggers []string, ctx ...context.Context) ([]string, []string) {
	var c context.Context
	if len(ctx) > 0 && ctx[0] != nil {
		c = ctx[0]
	} else {
		c = context.Background()
	}

	var allRoles []string
	seenRoles := make(map[string]bool)
	permSet := make(map[string]bool)

	for _, trigger := range triggers {
		var rIDs, fallbackPerms []string
		if a.RolesConfig != nil {
			rIDs, fallbackPerms = a.RolesConfig.RolesForTrigger(trigger)
		}
		if len(rIDs) == 0 {
			switch trigger {
			case roles.AutoGrantKioskCert:
				rIDs = []string{"kiosk"}
				fallbackPerms = []string{
					"dashboard.use",
					"allergies.summary.read",
					"meal_allergens.read",
					"meal_allergens.write",
				}
			case roles.AutoGrantParentIdentifierEmail:
				rIDs = []string{"parent_default"}
				fallbackPerms = []string{
					"contacts.all.read",
					"fees.self.read",
					"families.self.selfservice",
					"memberships.self.read",
					"mealplan.view",
					"allergies.summary.read",
					"meal_allergens.read",
					"meal_allergens.write",
					"events.all.read",
				}
			case roles.AutoGrantCaregiverIdentifierEmail:
				rIDs = []string{"caregiver_default"}
				fallbackPerms = []string{
					"contacts.all.read",
					"contacts.print.group_overview",
					"mealplan.view",
					"allergies.summary.read",
					"meal_allergens.read",
					"meal_allergens.write",
					"events.all.read",
					"events.all.write",
				}
			case roles.AutoGrantCookIdentifierEmail:
				rIDs = []string{"cook_default"}
				fallbackPerms = []string{
					"mealplan.view",
					"allergies.summary.read",
					"meal_allergens.read",
					"meal_allergens.write",
					"events.all.read",
				}
			}
		}

		usedFallback := false
		for _, rID := range rIDs {
			if !seenRoles[rID] {
				seenRoles[rID] = true
				allRoles = append(allRoles, rID)
			}
			if a.Store != nil {
				dbRole, err := a.Store.GetRole(c, rID)
				if err == nil && dbRole != nil {
					for _, p := range dbRole.Permissions {
						permSet[p] = true
					}
					continue
				}
			}
			if a.RolesConfig != nil {
				if rc := a.RolesConfig.GetRole(rID); rc != nil {
					for _, p := range rc.Permissions {
						permSet[p] = true
					}
					continue
				}
			}
			usedFallback = true
		}
		if usedFallback {
			for _, p := range fallbackPerms {
				permSet[p] = true
			}
		}
	}

	allPerms := make([]string, 0, len(permSet))
	for p := range permSet {
		allPerms = append(allPerms, p)
	}
	return allRoles, allPerms
}

// DeniedPermissionsForRoles resolves all denied permissions configured for the given role IDs
// from the Store (roles table) first, falling back to RolesConfig.
func (a *Authenticator) DeniedPermissionsForRoles(ctx context.Context, roleIDs []string) []string {
	if len(roleIDs) == 0 {
		return nil
	}
	denyMap := make(map[string]bool)
	for _, roleID := range roleIDs {
		if a.Store != nil {
			r, err := a.Store.GetRole(ctx, roleID)
			if err == nil && r != nil {
				for _, dp := range r.DenyPermissions {
					denyMap[dp] = true
				}
				if len(r.DenyPermissions) > 0 {
					continue
				}
			}
		}
		if a.RolesConfig != nil {
			if rc := a.RolesConfig.GetRole(roleID); rc != nil {
				for _, dp := range rc.DenyPermissions {
					denyMap[dp] = true
				}
			}
		}
	}
	res := make([]string, 0, len(denyMap))
	for dp := range denyMap {
		res = append(res, dp)
	}
	return res
}

// PermissionsForRoles resolves all permissions granted by the given role IDs
// from the Store (roles table) and RolesConfig (default_roles.yaml).
func (a *Authenticator) PermissionsForRoles(ctx context.Context, roleIDs []string) []string {
	permSet := make(map[string]bool)
	for _, roleID := range roleIDs {
		if a.Store != nil {
			r, err := a.Store.GetRole(ctx, roleID)
			if err == nil && r != nil {
				for _, p := range r.Permissions {
					permSet[p] = true
				}
				continue
			}
		}
		if a.RolesConfig != nil {
			if rc := a.RolesConfig.GetRole(roleID); rc != nil {
				for _, p := range rc.Permissions {
					permSet[p] = true
				}
			}
		}
	}
	allPerms := make([]string, 0, len(permSet))
	for p := range permSet {
		allPerms = append(allPerms, p)
	}
	return allPerms
}

// ResolveSimulatedUser determines the roles, permissions, and family ID for a simulated target.
func (a *Authenticator) ResolveSimulatedUser(ctx context.Context, cfg models.SimulationConfig) (*models.UserWithPermissions, error) {
	if cfg.Mode == "user" {
		email := models.CanonicalEmail(cfg.UserEmail)
		if email == "" {
			return nil, fmt.Errorf("user email is required for user simulation")
		}

		var simUser *models.UserWithPermissions
		if a.Store != nil {
			u, err := a.Store.GetUserWithPermissionsByEmail(ctx, email)
			if err == nil {
				simUser = u
			} else if err != pgx.ErrNoRows {
				return nil, err
			}

			parentID, familyID, pErr := a.Store.GetParentInfoByIdentifierEmail(ctx, email)
			if pErr != nil {
				return nil, pErr
			}
			empID, empTypes, eErr := a.Store.GetEmployeeInfoByIdentifierEmail(ctx, email)
			if eErr != nil {
				return nil, eErr
			}
			var jobRoles []string
			if parentID != nil {
				if jr, err := a.Store.GetJobRolesForParent(ctx, *parentID); err == nil {
					jobRoles = append(jobRoles, jr...)
				}
			}
			if empID != nil {
				if jr, err := a.Store.GetJobRolesForEmployee(ctx, *empID); err == nil {
					jobRoles = append(jobRoles, jr...)
				}
			}

			triggers := a.TriggersForIdentifierEmail(familyID, empTypes)

			if simUser == nil && len(triggers) == 0 && len(jobRoles) == 0 {
				return nil, fmt.Errorf("user %q not found in known users or identifying emails", email)
			}

			if simUser == nil {
				// Pure identifying parent or employee
				identRoles, identPerms := a.RolesAndPermissionsForTriggers(triggers, ctx)

				allRolesMap := make(map[string]bool)
				for _, r := range identRoles {
					allRolesMap[r] = true
				}
				for _, r := range jobRoles {
					allRolesMap[r] = true
				}
				var combinedRoles []string
				for r := range allRolesMap {
					combinedRoles = append(combinedRoles, r)
				}

				jobRolePerms := a.PermissionsForRoles(ctx, jobRoles)
				permSet := make(map[string]bool)
				for _, p := range identPerms {
					permSet[p] = true
				}
				for _, p := range jobRolePerms {
					permSet[p] = true
				}
				effectivePerms := make([]string, 0, len(permSet))
				for p := range permSet {
					effectivePerms = append(effectivePerms, p)
				}
				simUser = &models.UserWithPermissions{
					Email:                email,
					Roles:                combinedRoles,
					Permissions:          identPerms,
					EffectivePermissions: effectivePerms,
					FamilyID:             familyID,
					ParentID:             parentID,
					EmployeeID:           empID,
				}
			} else if len(triggers) > 0 || len(jobRoles) > 0 {
				if familyID != nil {
					simUser.FamilyID = familyID
				}
				if parentID != nil {
					simUser.ParentID = parentID
				}
				if empID != nil {
					simUser.EmployeeID = empID
				}
				identRoles, implicitPerms := a.RolesAndPermissionsForTriggers(triggers, ctx)
				for _, ir := range append(identRoles, jobRoles...) {
					found := false
					for _, r := range simUser.Roles {
						if r == ir {
							found = true
							break
						}
					}
					if !found {
						simUser.Roles = append(simUser.Roles, ir)
					}
				}
				jobRolePerms := a.PermissionsForRoles(ctx, jobRoles)
				permSet := make(map[string]bool)
				for _, p := range simUser.EffectivePermissions {
					permSet[p] = true
				}
				for _, p := range implicitPerms {
					permSet[p] = true
				}
				for _, p := range jobRolePerms {
					permSet[p] = true
				}
				simUser.EffectivePermissions = make([]string, 0, len(permSet))
				for p := range permSet {
					simUser.EffectivePermissions = append(simUser.EffectivePermissions, p)
				}
			}
		} else {
			simUser = &models.UserWithPermissions{Email: email}
		}

		simUser.EnsureImpliedPermissions()
		if len(simUser.Roles) > 0 {
			denied := a.DeniedPermissionsForRoles(ctx, simUser.Roles)
			simUser.RemovePermissions(denied)
		}
		if simUser != nil && simUser.FirstName == "" && a.Store != nil {
			if fn, err := a.Store.GetFirstNameByIdentifierEmail(ctx, simUser.Email); err == nil && fn != "" {
				simUser.FirstName = fn
			}
		}
		return simUser, nil
	}

	// Mode: custom (simulated roles / direct permissions, keeping caller's identity)
	permSet := make(map[string]bool)
	for _, p := range cfg.Permissions {
		if strings.TrimSpace(p) != "" {
			permSet[strings.TrimSpace(p)] = true
		}
	}

	if a.Store != nil {
		for _, roleID := range cfg.Roles {
			r, err := a.Store.GetRole(ctx, roleID)
			if err == nil && r != nil {
				for _, p := range r.Permissions {
					permSet[p] = true
				}
			} else if a.RolesConfig != nil {
				for _, rc := range a.RolesConfig.Roles {
					if rc.ID == roleID {
						for _, p := range rc.Permissions {
							permSet[p] = true
						}
					}
				}
			}
		}
	} else if a.RolesConfig != nil {
		for _, roleID := range cfg.Roles {
			for _, rc := range a.RolesConfig.Roles {
				if rc.ID == roleID {
					for _, p := range rc.Permissions {
						permSet[p] = true
					}
				}
			}
		}
	}

	perms := make([]string, 0, len(permSet))
	for p := range permSet {
		perms = append(perms, p)
	}

	simUser := &models.UserWithPermissions{
		Roles:                cfg.Roles,
		Permissions:          cfg.Permissions,
		EffectivePermissions: perms,
	}
	simUser.EnsureImpliedPermissions()
	if len(cfg.Roles) > 0 {
		denied := a.DeniedPermissionsForRoles(ctx, cfg.Roles)
		simUser.RemovePermissions(denied)
	}
	return simUser, nil
}

// ResolveUserByEmail resolves a user's full roles, effective permissions, and parent/employee/family IDs
// from the database (both users table and verified parent/employee identifier emails).
// Returns pgx.ErrNoRows if the email is neither in the users table nor a verified identifier email.
func (a *Authenticator) ResolveUserByEmail(ctx context.Context, rawEmail string) (*models.UserWithPermissions, error) {
	email := models.CanonicalEmail(rawEmail)
	if email == "" {
		return nil, pgx.ErrNoRows
	}
	if a == nil || a.Store == nil {
		u := &models.UserWithPermissions{Email: email}
		u.EnsureImpliedPermissions()
		return u, nil
	}

	user, err := a.Store.GetUserWithPermissionsByEmail(ctx, email)
	if err != nil {
		if err != pgx.ErrNoRows {
			return nil, err
		}
		parentID, familyID, pErr := a.Store.GetParentInfoByIdentifierEmail(ctx, email)
		if pErr != nil {
			return nil, pErr
		}
		empID, empTypes, eErr := a.Store.GetEmployeeInfoByIdentifierEmail(ctx, email)
		if eErr != nil {
			return nil, eErr
		}

		var jobRoles []string
		if parentID != nil {
			if jr, err := a.Store.GetJobRolesForParent(ctx, *parentID); err == nil {
				jobRoles = append(jobRoles, jr...)
			}
		}
		if empID != nil {
			if jr, err := a.Store.GetJobRolesForEmployee(ctx, *empID); err == nil {
				jobRoles = append(jobRoles, jr...)
			}
		}

		triggers := a.TriggersForIdentifierEmail(familyID, empTypes)
		if len(triggers) == 0 && len(jobRoles) == 0 {
			return nil, pgx.ErrNoRows
		}
		identRoles, identPerms := a.RolesAndPermissionsForTriggers(triggers, ctx)

		allRolesMap := make(map[string]bool)
		for _, r := range identRoles {
			allRolesMap[r] = true
		}
		for _, r := range jobRoles {
			allRolesMap[r] = true
		}
		var combinedRoles []string
		for r := range allRolesMap {
			combinedRoles = append(combinedRoles, r)
		}

		jobRolePerms := a.PermissionsForRoles(ctx, jobRoles)

		allPermsMap := make(map[string]bool)
		for _, p := range identPerms {
			allPermsMap[p] = true
		}
		for _, p := range jobRolePerms {
			allPermsMap[p] = true
		}
		effectivePerms := make([]string, 0, len(allPermsMap))
		for p := range allPermsMap {
			effectivePerms = append(effectivePerms, p)
		}

		user = &models.UserWithPermissions{
			Email:                email,
			Roles:                combinedRoles,
			Permissions:          identPerms,
			EffectivePermissions: effectivePerms,
			FamilyID:             familyID,
			ParentID:             parentID,
			EmployeeID:           empID,
		}
	} else {
		parentID, familyID, pErr := a.Store.GetParentInfoByIdentifierEmail(ctx, email)
		if pErr == nil && familyID != nil {
			user.FamilyID = familyID
			user.ParentID = parentID
		}
		empID, empTypes, _ := a.Store.GetEmployeeInfoByIdentifierEmail(ctx, email)
		if empID != nil {
			user.EmployeeID = empID
		}
		triggers := a.TriggersForIdentifierEmail(familyID, empTypes)

		var jobRoles []string
		if parentID != nil {
			if jr, err := a.Store.GetJobRolesForParent(ctx, *parentID); err == nil {
				jobRoles = append(jobRoles, jr...)
			}
		}
		if empID != nil {
			if jr, err := a.Store.GetJobRolesForEmployee(ctx, *empID); err == nil {
				jobRoles = append(jobRoles, jr...)
			}
		}

		if len(triggers) > 0 || len(jobRoles) > 0 {
			identRoles, implicitPerms := a.RolesAndPermissionsForTriggers(triggers, ctx)
			for _, ir := range append(identRoles, jobRoles...) {
				found := false
				for _, r := range user.Roles {
					if r == ir {
						found = true
						break
					}
				}
				if !found {
					user.Roles = append(user.Roles, ir)
				}
			}
			jobRolePerms := a.PermissionsForRoles(ctx, jobRoles)
			permSet := make(map[string]bool)
			for _, p := range user.EffectivePermissions {
				permSet[p] = true
			}
			for _, p := range implicitPerms {
				permSet[p] = true
			}
			for _, p := range jobRolePerms {
				permSet[p] = true
			}
			user.EffectivePermissions = make([]string, 0, len(permSet))
			for p := range permSet {
				user.EffectivePermissions = append(user.EffectivePermissions, p)
			}
		}
	}

	user.EnsureImpliedPermissions()
	if len(user.Roles) > 0 {
		denied := a.DeniedPermissionsForRoles(ctx, user.Roles)
		user.RemovePermissions(denied)
	}
	return user, nil
}

// GetUser returns the authenticated user from the request context.
func GetUser(ctx context.Context) *models.UserWithPermissions {
	user, ok := ctx.Value(UserContextKey).(*models.UserWithPermissions)
	if !ok {
		return nil
	}
	return user
}

// GetActualUser returns the real authenticated user before any permission simulation was applied.
func GetActualUser(ctx context.Context) *models.UserWithPermissions {
	user := GetUser(ctx)
	if user == nil {
		return nil
	}
	if user.ActualUser != nil {
		return user.ActualUser
	}
	return user
}

func ExtractIDToken(r *http.Request) string {
	var idToken string
	authHeader := r.Header.Get("Authorization")
	if strings.HasPrefix(authHeader, "Bearer ") {
		idToken = strings.TrimPrefix(authHeader, "Bearer ")
	}
	idToken = strings.TrimSpace(idToken)
	if idToken == "null" || idToken == "undefined" {
		idToken = ""
	}

	if idToken == "" {
		idToken = strings.TrimSpace(r.Header.Get("X-Forwarded-ID-Token"))
		if idToken == "null" || idToken == "undefined" {
			idToken = ""
		}
	}

	if idToken == "" {
		if q := r.URL.Query().Get("token"); q != "" {
			idToken = strings.TrimSpace(q)
		} else if q := r.URL.Query().Get("id_token"); q != "" {
			idToken = strings.TrimSpace(q)
		}
		if idToken == "null" || idToken == "undefined" {
			idToken = ""
		}
	}

	return idToken
}

func ExtractKmsAccessToken(r *http.Request) string {
	raw := strings.TrimSpace(r.Header.Get("X-KMS-Access-Token"))
	if raw == "null" || raw == "undefined" {
		return ""
	}
	return raw
}

func GetAccessToken(ctx context.Context) string {
	token, _ := ctx.Value(AccessTokenContextKey).(string)
	return token
}

func RequirePermission(perm string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			user := GetUser(r.Context())
			if user == nil || !user.HasPermission(perm) {
				writeJSONError(w, "Forbidden", http.StatusForbidden)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

func RequireAnyPermission(perms ...string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			user := GetUser(r.Context())
			if user == nil {
				writeJSONError(w, "Forbidden", http.StatusForbidden)
				return
			}
			for _, perm := range perms {
				if user.HasPermission(perm) {
					next.ServeHTTP(w, r)
					return
				}
			}
			writeJSONError(w, "Forbidden", http.StatusForbidden)
		})
	}
}
