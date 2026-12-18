package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/pavolmarko/thweb-backend/internal/auth"
	"github.com/pavolmarko/thweb-backend/internal/crypto"
	"github.com/pavolmarko/thweb-backend/internal/kioskcert"
	"github.com/pavolmarko/thweb-backend/internal/metrics"
	"github.com/pavolmarko/thweb-backend/internal/models"
	"github.com/pavolmarko/thweb-backend/internal/store"
)

type Server struct {
	Store                *store.Store
	Authenticator        *auth.Authenticator
	Hub                  *Hub
	KMSProvider          crypto.KMSProvider
	AllergiesKMSProvider crypto.KMSProvider
	AllergiesCipher      *crypto.CachedCipherContext
	allergiesCipherMu    sync.Mutex
	KioskGenerator       *kioskcert.Generator
	ActivityRecorder     *metrics.ActivityRecorder
}

func (s *Server) getAllergiesCipher() *crypto.CachedCipherContext {
	if s == nil || s.AllergiesKMSProvider == nil {
		return nil
	}
	s.allergiesCipherMu.Lock()
	defer s.allergiesCipherMu.Unlock()
	if s.AllergiesCipher == nil {
		s.AllergiesCipher = crypto.NewCachedCipherContext(s.AllergiesKMSProvider, s.Store, crypto.PurposeAllergies, crypto.DefaultAllergiesKeyTTL)
	}
	return s.AllergiesCipher
}

func jsonResponse(w http.ResponseWriter, data interface{}) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(data)
}

func httpErrorLog(w http.ResponseWriter, r *http.Request, msg string, code int, err error) {
	if err != nil {
		log.Printf("[HTTP %d] %s %s error: %s (detail: %v)", code, r.Method, r.URL.Path, msg, err)
	} else {
		log.Printf("[HTTP %d] %s %s error: %s", code, r.Method, r.URL.Path, msg)
	}
	http.Error(w, msg, code)
}

func getActorEmail(r *http.Request) string {
	if u := auth.GetActualUser(r.Context()); u != nil {
		return u.Email
	}
	if u := auth.GetUser(r.Context()); u != nil {
		return u.Email
	}
	return ""
}

func parseFlexibleDate(dateStr string) (time.Time, error) {
	if dateStr == "" {
		return time.Time{}, errors.New("empty date string")
	}
	formats := []string{
		"2006-01-02",
		time.RFC3339,
		"2006-01-02T15:04:05.999Z07:00",
		"2006-01-02T15:04:05",
	}
	for _, fmtStr := range formats {
		if t, err := time.Parse(fmtStr, dateStr); err == nil {
			return t, nil
		}
	}
	return time.Time{}, fmt.Errorf("unable to parse date %q", dateStr)
}

func (s *Server) HandleGetMe(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	resp := map[string]interface{}{
		"email":                 user.Email,
		"roles":                 user.Roles,
		"permissions":           user.Permissions,
		"effective_permissions": user.EffectivePermissions,
	}
	if user.FirstName != "" {
		resp["first_name"] = user.FirstName
	}
	if user.FamilyID != nil {
		resp["family_id"] = user.FamilyID.String()
	}
	if user.ParentID != nil {
		resp["parent_id"] = user.ParentID.String()
	}
	if user.EmployeeID != nil {
		resp["employee_id"] = user.EmployeeID.String()
	}
	if user.Simulation != nil {
		resp["simulation"] = user.Simulation
	}
	jsonResponse(w, resp)
}

func (s *Server) HandleGetMyUpcomingEvents(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	if user == nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	dateParam := strings.TrimSpace(r.URL.Query().Get("date"))
	var targetDate time.Time
	if dateParam == "" {
		loc, err := time.LoadLocation("Europe/Berlin")
		var now time.Time
		if err == nil {
			now = time.Now().In(loc)
		} else {
			now = time.Now()
		}
		targetDate = time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	} else {
		parsed, err := time.Parse("2006-01-02", dateParam)
		if err != nil {
			httpErrorLog(w, r, "Invalid date format, expected YYYY-MM-DD", http.StatusBadRequest, err)
			return
		}
		targetDate = time.Date(parsed.Year(), parsed.Month(), parsed.Day(), 0, 0, 0, 0, time.UTC)
	}

	if user.IsKiosk || s.Store == nil {
		jsonResponse(w, models.MyUpcomingEventsResponse{Events: []models.UpcomingEvent{}})
		return
	}

	scope := s.Store.ResolveUserEventScope(r.Context(), user)
	events, err := s.Store.GetMyUpcomingEventsWithCalendar(
		r.Context(),
		targetDate,
		scope.ParentID,
		scope.EmployeeID,
		scope.FamilyID,
		scope.CanReadEvents,
		scope.IncludeAllGroupEAs,
	)
	if err != nil {
		httpErrorLog(w, r, "Failed to get upcoming events", http.StatusInternalServerError, err)
		return
	}

	jsonResponse(w, models.MyUpcomingEventsResponse{Events: events})
}

func (s *Server) HandleGetSimulationOptions(w http.ResponseWriter, r *http.Request) {
	actualUser := auth.GetActualUser(r.Context())
	if actualUser == nil || !actualUser.HasPermission("permissions.simulate") {
		http.Error(w, "Forbidden: permissions.simulate required", http.StatusForbidden)
		return
	}

	users, err := s.Store.ListUsers(r.Context())
	if err != nil {
		httpErrorLog(w, r, "Failed to list users", http.StatusInternalServerError, err)
		return
	}

	identEmails, err := s.Store.ListIdentifyingEmails(r.Context())
	if err != nil {
		httpErrorLog(w, r, "Failed to list identifying emails", http.StatusInternalServerError, err)
		return
	}

	empIdentEmails, err := s.Store.ListEmployeeIdentifyingEmails(r.Context())
	if err != nil {
		httpErrorLog(w, r, "Failed to list employee identifying emails", http.StatusInternalServerError, err)
		return
	}

	candidatesMap := make(map[string]*models.SimulationCandidate)

	for _, u := range users {
		norm := models.CanonicalEmail(u.Email)
		cand := &models.SimulationCandidate{
			Email:                norm,
			Source:               "user",
			Roles:                u.Roles,
			Permissions:          u.Permissions,
			EffectivePermissions: u.EffectivePermissions,
		}

		var famIDPtr *uuid.UUID
		if famID, ok := identEmails[norm]; ok {
			famIDPtr = &famID
			cand.FamilyID = &famID
		}
		empTypes := empIdentEmails[norm]
		triggers := s.Authenticator.TriggersForIdentifierEmail(famIDPtr, empTypes)

		var jobRoles []string
		if pID, _, err := s.Store.GetParentInfoByIdentifierEmail(r.Context(), norm); err == nil && pID != nil {
			if jr, err := s.Store.GetJobRolesForParent(r.Context(), *pID); err == nil {
				jobRoles = append(jobRoles, jr...)
			}
		}
		if eID, _, err := s.Store.GetEmployeeInfoByIdentifierEmail(r.Context(), norm); err == nil && eID != nil {
			if jr, err := s.Store.GetJobRolesForEmployee(r.Context(), *eID); err == nil {
				jobRoles = append(jobRoles, jr...)
			}
		}

		if len(triggers) > 0 || len(jobRoles) > 0 {
			if len(triggers) > 0 {
				cand.Source = "both"
			}
			identRoles, implicitPerms := s.Authenticator.RolesAndPermissionsForTriggers(triggers, r.Context())
			for _, ir := range append(identRoles, jobRoles...) {
				found := false
				for _, r := range cand.Roles {
					if r == ir {
						found = true
						break
					}
				}
				if !found {
					cand.Roles = append(cand.Roles, ir)
				}
			}
			jobRolePerms := s.Authenticator.PermissionsForRoles(r.Context(), jobRoles)
			permSet := make(map[string]bool)
			for _, p := range cand.EffectivePermissions {
				permSet[p] = true
			}
			for _, p := range implicitPerms {
				permSet[p] = true
			}
			for _, p := range jobRolePerms {
				permSet[p] = true
			}
			cand.EffectivePermissions = make([]string, 0, len(permSet))
			for p := range permSet {
				cand.EffectivePermissions = append(cand.EffectivePermissions, p)
			}
		}

		// Ensure implied permissions & strip denied
		uModel := &models.UserWithPermissions{
			Roles:                cand.Roles,
			Permissions:          cand.Permissions,
			EffectivePermissions: cand.EffectivePermissions,
		}
		uModel.EnsureImpliedPermissions()
		if len(uModel.Roles) > 0 {
			denied := s.Authenticator.DeniedPermissionsForRoles(r.Context(), uModel.Roles)
			uModel.RemovePermissions(denied)
		}
		cand.EffectivePermissions = uModel.EffectivePermissions
		candidatesMap[norm] = cand
	}

	// Collect all unique identifier emails (parent and employee)
	allIdentEmails := make(map[string]bool)
	for email := range identEmails {
		allIdentEmails[models.CanonicalEmail(email)] = true
	}
	for email := range empIdentEmails {
		allIdentEmails[models.CanonicalEmail(email)] = true
	}

	for norm := range allIdentEmails {
		if _, exists := candidatesMap[norm]; !exists {
			var famIDPtr *uuid.UUID
			if fid, ok := identEmails[norm]; ok {
				famIDPtr = &fid
			}
			empTypes := empIdentEmails[norm]
			triggers := s.Authenticator.TriggersForIdentifierEmail(famIDPtr, empTypes)
			identRoles, identPerms := s.Authenticator.RolesAndPermissionsForTriggers(triggers, r.Context())

			var jobRoles []string
			if pID, _, err := s.Store.GetParentInfoByIdentifierEmail(r.Context(), norm); err == nil && pID != nil {
				if jr, err := s.Store.GetJobRolesForParent(r.Context(), *pID); err == nil {
					jobRoles = append(jobRoles, jr...)
				}
			}
			if eID, _, err := s.Store.GetEmployeeInfoByIdentifierEmail(r.Context(), norm); err == nil && eID != nil {
				if jr, err := s.Store.GetJobRolesForEmployee(r.Context(), *eID); err == nil {
					jobRoles = append(jobRoles, jr...)
				}
			}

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

			jobRolePerms := s.Authenticator.PermissionsForRoles(r.Context(), jobRoles)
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

			uModel := &models.UserWithPermissions{
				Email:                norm,
				Roles:                combinedRoles,
				Permissions:          identPerms,
				EffectivePermissions: effectivePerms,
				FamilyID:             famIDPtr,
			}
			uModel.EnsureImpliedPermissions()
			if len(uModel.Roles) > 0 {
				denied := s.Authenticator.DeniedPermissionsForRoles(r.Context(), uModel.Roles)
				uModel.RemovePermissions(denied)
			}
			candidatesMap[norm] = &models.SimulationCandidate{
				Email:                norm,
				Source:               "identifier_email",
				Roles:                uModel.Roles,
				Permissions:          uModel.Permissions,
				EffectivePermissions: uModel.EffectivePermissions,
				FamilyID:             famIDPtr,
			}
		}
	}

	candidates := make([]models.SimulationCandidate, 0, len(candidatesMap))
	for _, c := range candidatesMap {
		candidates = append(candidates, *c)
	}
	sort.Slice(candidates, func(i, j int) bool {
		return candidates[i].Email < candidates[j].Email
	})

	allRoles, err := s.Store.ListRoles(r.Context())
	if err != nil {
		allRoles = []models.Role{}
	}
	s.enrichRolesMetadata(allRoles)

	jsonResponse(w, map[string]interface{}{
		"users":       candidates,
		"roles":       allRoles,
		"permissions": models.AllKnownPermissions,
	})
}

func (s *Server) HandleStartSimulation(w http.ResponseWriter, r *http.Request) {
	actualUser := auth.GetActualUser(r.Context())
	if actualUser == nil || !actualUser.HasPermission("permissions.simulate") {
		http.Error(w, "Forbidden: permissions.simulate required", http.StatusForbidden)
		return
	}

	var req models.SimulationConfig
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request payload: "+err.Error(), http.StatusBadRequest)
		return
	}

	if req.Mode != "user" && req.Mode != "custom" {
		http.Error(w, "Mode must be 'user' or 'custom'", http.StatusBadRequest)
		return
	}

	identityMode, idErr := models.NormalizeSimulationIdentityMode(req.Mode, req.IdentityMode)
	if idErr != nil {
		http.Error(w, idErr.Error(), http.StatusBadRequest)
		return
	}
	req.IdentityMode = identityMode

	if req.Mode == "user" {
		req.UserEmail = models.CanonicalEmail(req.UserEmail)
		if req.UserEmail == "" {
			http.Error(w, "User email is required for user simulation", http.StatusBadRequest)
			return
		}
	}

	req.Active = true

	simUser, err := s.Authenticator.ResolveSimulatedUser(r.Context(), req)
	if err != nil {
		http.Error(w, "Failed to resolve simulation target: "+err.Error(), http.StatusBadRequest)
		return
	}

	cookieBytes, err := json.Marshal(req)
	if err != nil {
		http.Error(w, "Failed to encode simulation cookie: "+err.Error(), http.StatusInternalServerError)
		return
	}

	http.SetCookie(w, &http.Cookie{
		Name:     "thweb_sim",
		Value:    url.QueryEscape(string(cookieBytes)),
		Path:     "/",
		MaxAge:   86400,
		SameSite: http.SameSiteLaxMode,
	})

	intersected := models.IntersectPermissions(actualUser.EffectivePermissions, simUser.EffectivePermissions)

	jsonResponse(w, map[string]interface{}{
		"status":                "ok",
		"simulation":            req,
		"identity_mode":         identityMode,
		"read_only":             identityMode == models.SimulationIdentityTarget,
		"simulated_roles":       simUser.Roles,
		"simulated_permissions": simUser.EffectivePermissions,
		"effective_permissions": intersected,
	})
}

func (s *Server) HandleLeaveSimulation(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	actualUser := auth.GetActualUser(r.Context())
	if (user != nil && user.Simulation != nil && user.Simulation.Active) || (actualUser != nil && actualUser.HasPermission("permissions.simulate")) {
		http.SetCookie(w, &http.Cookie{
			Name:     "thweb_sim",
			Value:    "",
			Path:     "/",
			MaxAge:   -1,
			SameSite: http.SameSiteLaxMode,
		})
		jsonResponse(w, map[string]string{"status": "ok"})
		return
	}

	http.Error(w, "Forbidden", http.StatusForbidden)
}

type OverviewChild struct {
	ID                      uuid.UUID                 `json:"id"`
	FirstName               string                    `json:"first_name"`
	FirstNameForAddressList string                    `json:"first_name_for_address_list,omitempty"`
	LastName                string                    `json:"last_name"`
	CurrentGroup            *int                      `json:"current_group,omitempty"`
	PlannedGroup            *int                      `json:"planned_group,omitempty"`
	IsFormer                bool                      `json:"is_former,omitempty"`
	GroupChanges            []models.ChildGroupChange `json:"group_changes,omitempty"`
}

func computeChildOverviewGroupStatus(rawChanges []models.ChildGroupChange, now time.Time) (*int, *int, bool) {
	if len(rawChanges) == 0 {
		return nil, nil, false
	}
	changes := make([]models.ChildGroupChange, len(rawChanges))
	copy(changes, rawChanges)
	sort.SliceStable(changes, func(i, j int) bool {
		if changes[i].ChangeDate.Equal(changes[j].ChangeDate) {
			return changes[i].ID.String() < changes[j].ID.String()
		}
		return changes[i].ChangeDate.Before(changes[j].ChangeDate)
	})

	todayStr := now.Format("2006-01-02")
	var effective []models.ChildGroupChange
	var future []models.ChildGroupChange
	for _, c := range changes {
		if c.ChangeDate.Format("2006-01-02") <= todayStr {
			effective = append(effective, c)
		} else {
			future = append(future, c)
		}
	}

	var plannedGroup *int
	for _, fc := range future {
		if fc.TargetGroup > 0 {
			pGrp := fc.TargetGroup
			plannedGroup = &pGrp
			break
		}
	}

	if len(effective) == 0 {
		return nil, plannedGroup, false
	}

	latest := effective[len(effective)-1]
	if latest.TargetGroup == 0 {
		hasPriorEnroll := false
		for _, ech := range effective {
			if ech.TargetGroup > 0 {
				hasPriorEnroll = true
				break
			}
		}
		if hasPriorEnroll && plannedGroup == nil {
			return nil, nil, true
		}
		return nil, plannedGroup, false
	}
	grp := latest.TargetGroup
	return &grp, plannedGroup, false
}

type OverviewParent struct {
	ID                      uuid.UUID               `json:"id"`
	FirstName               string                  `json:"first_name"`
	FirstNameForAddressList string                  `json:"first_name_for_address_list,omitempty"`
	LastName                string                  `json:"last_name"`
	Emails                  models.MultiValueList   `json:"emails"`
	Phones                  models.MultiValueList   `json:"phones"`
	Address                 string                  `json:"address"`
	Memberships             *[]models.THMembership  `json:"memberships,omitempty"`
	ContactConsents         *[]models.ContactConsent `json:"contact_consents,omitempty"`
	Jobs                    []models.Job            `json:"jobs"`
}

type OverviewFamily struct {
	ID              uuid.UUID        `json:"id"`
	FamilyName      string           `json:"family_name,omitempty"`
	FamilyType      string           `json:"family_type,omitempty"`
	PhotoUpdatedAt  *time.Time       `json:"photo_updated_at,omitempty"`
	Photo2UpdatedAt *time.Time       `json:"photo2_updated_at,omitempty"`
	Parents         []OverviewParent `json:"parents"`
	Children        []OverviewChild  `json:"children"`
}

func parseDateOnly(t time.Time) time.Time {
	d, _ := time.Parse("2006-01-02", t.Format("2006-01-02"))
	return d
}

// shouldIncludeChildInOverview determines whether an individual child should be shown in contacts.
// Rules:
// 1. If child is actively enrolled in a group today (TargetGroup > 0): included.
// 2. If child exited (TargetGroup == 0 after prior enrollment): included if exit date was within the last 1 year.
// 3. For children that have not started yet: only show them if they start in the next 4 weeks (28 days).
// 4. If no group start date is configured yet (no changes or no TargetGroup > 0): excluded.
func shouldIncludeChildInOverview(c models.Child, now time.Time) bool {
	changes := make([]models.ChildGroupChange, len(c.GroupChanges))
	copy(changes, c.GroupChanges)
	sort.SliceStable(changes, func(i, j int) bool {
		if changes[i].ChangeDate.Equal(changes[j].ChangeDate) {
			return changes[i].ID.String() < changes[j].ID.String()
		}
		return changes[i].ChangeDate.Before(changes[j].ChangeDate)
	})

	today := parseDateOnly(now)
	todayStr := today.Format("2006-01-02")

	var effective []models.ChildGroupChange
	for _, ch := range changes {
		if ch.ChangeDate.Format("2006-01-02") <= todayStr {
			effective = append(effective, ch)
		}
	}

	if len(effective) > 0 {
		latest := effective[len(effective)-1]
		if latest.TargetGroup > 0 {
			return true
		}
		// TargetGroup == 0: check if there was a prior enrollment
		hasPriorEnroll := false
		for _, ech := range effective {
			if ech.TargetGroup > 0 {
				hasPriorEnroll = true
				break
			}
		}
		if hasPriorEnroll {
			exitDate := parseDateOnly(latest.ChangeDate)
			oneYearAfterExit := exitDate.AddDate(1, 0, 0)
			if !today.After(oneYearAfterExit) {
				return true
			}
			// If exited > 1 year ago, check below if there is a new planned start
		}
	}

	// Check for future planned start (TargetGroup > 0 with ChangeDate > todayStr)
	var earliestPlannedStart time.Time
	hasPlannedStart := false
	for _, ch := range changes {
		if ch.ChangeDate.Format("2006-01-02") > todayStr && ch.TargetGroup > 0 {
			plannedDate := parseDateOnly(ch.ChangeDate)
			if !hasPlannedStart || plannedDate.Before(earliestPlannedStart) {
				hasPlannedStart = true
				earliestPlannedStart = plannedDate
			}
		}
	}

	if hasPlannedStart {
		fourWeeksBefore := earliestPlannedStart.AddDate(0, 0, -28)
		return !today.Before(fourWeeksBefore)
	}

	return false
}

// shouldIncludeFamilyInOverview determines whether a family should be shown in contacts.
// A family is only shown if it has at least one child that is eligible to be displayed in contacts.
func shouldIncludeFamilyInOverview(fam models.Family, now time.Time) bool {
	for _, c := range fam.Children {
		if shouldIncludeChildInOverview(c, now) {
			return true
		}
	}
	return false
}

func (s *Server) HandleListContacts(w http.ResponseWriter, r *http.Request) {
	families, err := s.Store.ListFamilies(r.Context())
	if err != nil {
		httpErrorLog(w, r, "Failed to list contacts", http.StatusInternalServerError, err)
		return
	}

	user := auth.GetUser(r.Context())
	hasSelfService := user != nil && user.HasPermission("families.self.selfservice")
	hasFamiliesAll := user != nil && user.HasPermission("families.all.read")
	now := time.Now()

	overview := make([]OverviewFamily, 0, len(families))
	for _, fam := range families {
		if fam.FamilyType == "historical_alumni" {
			continue
		}
		if !shouldIncludeFamilyInOverview(fam, now) {
			continue
		}
		isOwnFamily := user != nil && user.IsSelfFamily(fam.ID)
		canViewGroupChanges := (isOwnFamily && hasSelfService) || hasFamiliesAll
		canViewMemberships := (isOwnFamily && user != nil && user.HasPermission("memberships.self.read")) || (user != nil && user.HasPermission("memberships.all.read"))

		ovParents := make([]OverviewParent, 0, len(fam.Parents))
		for _, p := range fam.Parents {
			var filteredEmails models.MultiValueList
			for _, em := range p.Emails {
				if em.AddressList {
					filteredEmails = append(filteredEmails, em)
				}
			}
			if filteredEmails == nil {
				filteredEmails = models.MultiValueList{}
			}
			var filteredPhones models.MultiValueList
			for _, ph := range p.Phones {
				if ph.AddressList {
					filteredPhones = append(filteredPhones, ph)
				}
			}
			if filteredPhones == nil {
				filteredPhones = models.MultiValueList{}
			}
			var pMemberships *[]models.THMembership
			if canViewMemberships {
				mCopy := p.Memberships
				pMemberships = &mCopy
			}
			displayFirstName := p.FirstName
			if strings.TrimSpace(p.FirstNameForAddressList) != "" {
				displayFirstName = p.FirstNameForAddressList
			}
			pJobs := p.Jobs
			if pJobs == nil {
				pJobs = []models.Job{}
			}
			ovParents = append(ovParents, OverviewParent{
				ID:                      p.ID,
				FirstName:               displayFirstName,
				FirstNameForAddressList: p.FirstNameForAddressList,
				LastName:                p.LastName,
				Emails:                  filteredEmails,
				Phones:                  filteredPhones,
				Address:                 p.Address,
				Memberships:             pMemberships,
				Jobs:                    pJobs,
			})
		}

		famChildren := make([]models.Child, len(fam.Children))
		copy(famChildren, fam.Children)
		sort.SliceStable(famChildren, func(i, j int) bool {
			if famChildren[i].BirthDate.Equal(famChildren[j].BirthDate) {
				return famChildren[i].FirstName < famChildren[j].FirstName
			}
			return famChildren[i].BirthDate.Before(famChildren[j].BirthDate)
		})

		ovChildren := make([]OverviewChild, 0, len(famChildren))
		for _, c := range famChildren {
			if !shouldIncludeChildInOverview(c, now) {
				continue
			}
			currGrp, plannedGrp, isFormer := computeChildOverviewGroupStatus(c.GroupChanges, now)
			displayFirstName := c.FirstName
			if strings.TrimSpace(c.FirstNameForAddressList) != "" {
				displayFirstName = c.FirstNameForAddressList
			}
			ovc := OverviewChild{
				ID:                      c.ID,
				FirstName:               displayFirstName,
				FirstNameForAddressList: c.FirstNameForAddressList,
				LastName:                c.LastName,
				CurrentGroup:            currGrp,
				PlannedGroup:            plannedGrp,
				IsFormer:                isFormer,
			}
			if canViewGroupChanges {
				ovc.GroupChanges = c.GroupChanges
			}
			ovChildren = append(ovChildren, ovc)
		}

		overview = append(overview, OverviewFamily{
			ID:              fam.ID,
			FamilyName:      fam.GetFamilyName(),
			FamilyType:      fam.FamilyType,
			PhotoUpdatedAt:  fam.PhotoUpdatedAt,
			Photo2UpdatedAt: fam.Photo2UpdatedAt,
			Parents:         ovParents,
			Children:        ovChildren,
		})
	}

	jsonResponse(w, overview)
}

func (s *Server) HandleListCaregiverContacts(w http.ResponseWriter, r *http.Request) {
	employees, err := s.Store.ListEmployees(r.Context())
	if err != nil {
		httpErrorLog(w, r, "Failed to list caregiver contacts", http.StatusInternalServerError, err)
		return
	}

	caregivers := make([]OverviewParent, 0)
	for _, emp := range employees {
		if emp.EmployeeType != "caregiver" {
			continue
		}
		var filteredEmails models.MultiValueList
		for _, em := range emp.Emails {
			if em.AddressList {
				filteredEmails = append(filteredEmails, em)
			}
		}
		if filteredEmails == nil {
			filteredEmails = models.MultiValueList{}
		}
		var filteredPhones models.MultiValueList
		for _, ph := range emp.Phones {
			if ph.AddressList {
				filteredPhones = append(filteredPhones, ph)
			}
		}
		if filteredPhones == nil {
			filteredPhones = models.MultiValueList{}
		}
		eJobs := emp.Jobs
		if eJobs == nil {
			eJobs = []models.Job{}
		}
		caregivers = append(caregivers, OverviewParent{
			ID:        emp.ID,
			FirstName: emp.FirstName,
			LastName:  emp.LastName,
			Emails:    filteredEmails,
			Phones:    filteredPhones,
			Address:   emp.Address,
			Jobs:      eJobs,
		})
	}

	jsonResponse(w, caregivers)
}

func (s *Server) HandleListFamilies(w http.ResponseWriter, r *http.Request) {
	families, err := s.Store.ListFamilies(r.Context())
	if err != nil {
		httpErrorLog(w, r, "Failed to list families", http.StatusInternalServerError, err)
		return
	}

	user := auth.GetUser(r.Context())
	accessToken := auth.GetAccessToken(r.Context())
	if s.KMSProvider != nil && user != nil && accessToken != "" && user.HasPermission("vaccination.status.manage") {
		reqCtx := crypto.NewRequestCipherContext(s.KMSProvider, s.Store, crypto.PurposeVaccination, user.Email, accessToken)
		defer reqCtx.Close()

		hasProtectedRecords := false
		for fIdx := range families {
			for cIdx := range families[fIdx].Children {
				if len(families[fIdx].Children[cIdx].VaccinationStatusProtected) > 0 {
					hasProtectedRecords = true
					break
				}
			}
			if hasProtectedRecords {
				break
			}
			for pIdx := range families[fIdx].Parents {
				if len(families[fIdx].Parents[pIdx].VaccinationStatusProtected) > 0 {
					hasProtectedRecords = true
					break
				}
			}
			if hasProtectedRecords {
				break
			}
		}

		if !hasProtectedRecords {
			if err := s.KMSProvider.ValidateAccess(r.Context(), user.Email, accessToken); err != nil {
				log.Printf("[WARN] User %s has no access to KMS key: %v\n", user.Email, err)
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusForbidden)
				json.NewEncoder(w).Encode(map[string]string{
					"error":   "kms_access_denied",
					"message": "User has no access to the KMS key",
				})
				return
			}
		}

		for fIdx := range families {
			for cIdx := range families[fIdx].Children {
				child := &families[fIdx].Children[cIdx]
				if len(child.VaccinationStatusProtected) > 0 {
					plainJSON, err := reqCtx.Decrypt(r.Context(), child.VaccinationStatusProtected)
					if err != nil {
						log.Printf("[WARN] Failed to decrypt vaccination status for child %s: %v\n", child.ID, err)
						w.Header().Set("Content-Type", "application/json")
						w.WriteHeader(http.StatusForbidden)
						json.NewEncoder(w).Encode(map[string]string{
							"error":   "kms_access_denied",
							"message": "User has no access to the KMS key",
						})
						return
					} else if len(plainJSON) > 0 {
						var status models.VaccinationStatusProtected
						if err := json.Unmarshal(plainJSON, &status); err == nil {
							child.VaccinationChecks = status.VaccinationChecks
						} else {
							log.Printf("[WARN] Failed to unmarshal decrypted vaccination status for child %s: %v\n", child.ID, err)
						}
					}
				}
			}

			for pIdx := range families[fIdx].Parents {
				parent := &families[fIdx].Parents[pIdx]
				if len(parent.VaccinationStatusProtected) > 0 {
					plainJSON, err := reqCtx.Decrypt(r.Context(), parent.VaccinationStatusProtected)
					if err != nil {
						log.Printf("[WARN] Failed to decrypt vaccination status for parent %s: %v\n", parent.ID, err)
						w.Header().Set("Content-Type", "application/json")
						w.WriteHeader(http.StatusForbidden)
						json.NewEncoder(w).Encode(map[string]string{
							"error":   "kms_access_denied",
							"message": "User has no access to the KMS key",
						})
						return
					} else if len(plainJSON) > 0 {
						var status models.VaccinationStatusProtected
						if err := json.Unmarshal(plainJSON, &status); err == nil {
							parent.VaccinationChecks = status.VaccinationChecks
						} else {
							log.Printf("[WARN] Failed to unmarshal decrypted vaccination status for parent %s: %v\n", parent.ID, err)
						}
					}
				}
			}
		}
	}

	if user != nil {
		allergiesCipher := s.getAllergiesCipher()
		if allergiesCipher != nil {
			hasAllergiesChildrenRead := user.HasPermission("allergies.children.read")
			for fIdx := range families {
				canViewAllergies := hasAllergiesChildrenRead || user.IsSelfFamily(families[fIdx].ID)
				if !canViewAllergies {
					continue
				}
				for cIdx := range families[fIdx].Children {
					child := &families[fIdx].Children[cIdx]
					if len(child.AllergiesProtected) > 0 {
						if plainJSON, err := allergiesCipher.Decrypt(r.Context(), child.AllergiesProtected); err == nil && len(plainJSON) > 0 {
							if items, err := models.DecodeAllergiesPayloadItems(plainJSON); err == nil {
								child.AllergiesItems = items
								allergies := make([]string, 0, len(items))
								for _, it := range items {
									allergies = append(allergies, it.Name)
								}
								child.Allergies = allergies
							} else {
								log.Printf("[WARN] Failed to decode decrypted allergies for child %s: %v\n", child.ID, err)
							}
						} else if err != nil {
							log.Printf("[WARN] Failed to decrypt allergies for child %s: %v\n", child.ID, err)
						}
					}
				}
			}
		}
	}

	for fIdx := range families {
		for cIdx := range families[fIdx].Children {
			// Clear the encrypted ciphertext blobs so they are not exposed in the API response
			families[fIdx].Children[cIdx].VaccinationStatusProtected = nil
			families[fIdx].Children[cIdx].AllergiesProtected = nil
		}
		for pIdx := range families[fIdx].Parents {
			families[fIdx].Parents[pIdx].VaccinationStatusProtected = nil
		}
	}

	jsonResponse(w, families)
}

func (s *Server) HandleListAuditLogs(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	if user == nil || !user.HasPermission("audit.view") {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusForbidden)
		json.NewEncoder(w).Encode(map[string]string{"error": "Forbidden"})
		return
	}

	filter := models.AuditLogFilter{}

	// Parse search query parameter (e.g. ?q=... or ?search=...)
	if q := strings.TrimSpace(r.URL.Query().Get("q")); q != "" {
		filter.Search = q
	} else if search := strings.TrimSpace(r.URL.Query().Get("search")); search != "" {
		filter.Search = search
	}

	// Parse limit parameter (default 50, max 100)
	limitStr := r.URL.Query().Get("limit")
	if limitStr != "" {
		if l, err := strconv.Atoi(limitStr); err == nil && l > 0 {
			if l > 100 {
				l = 100
			}
			filter.Limit = l
		}
	} else {
		filter.Limit = 50
	}

	// Parse before timestamp parameter
	if beforeStr := r.URL.Query().Get("before"); beforeStr != "" {
		if t, err := time.Parse(time.RFC3339Nano, beforeStr); err == nil {
			filter.Before = &t
		} else if t, err := time.Parse(time.RFC3339, beforeStr); err == nil {
			filter.Before = &t
		}
	}

	// Parse before_id parameter
	if beforeIDStr := r.URL.Query().Get("before_id"); beforeIDStr != "" {
		if id, err := uuid.Parse(beforeIDStr); err == nil {
			filter.BeforeID = &id
		}
	}

	logs, hasMore, err := s.Store.QueryAuditLogsForUser(r.Context(), user, filter)
	if err != nil {
		httpErrorLog(w, r, "Failed to list audit logs", http.StatusInternalServerError, err)
		return
	}
	if logs == nil {
		logs = []models.AuditLog{}
	}

	w.Header().Set("X-Has-More", strconv.FormatBool(hasMore))
	if len(logs) > 0 {
		w.Header().Set("X-Next-Before", logs[len(logs)-1].CreatedAt.Format(time.RFC3339Nano))
		w.Header().Set("X-Next-Before-ID", logs[len(logs)-1].ID.String())
	}

	if r.URL.Query().Get("format") == "envelope" {
		resp := map[string]interface{}{
			"logs":     logs,
			"has_more": hasMore,
		}
		if len(logs) > 0 {
			resp["next_before"] = logs[len(logs)-1].CreatedAt.Format(time.RFC3339Nano)
			resp["next_before_id"] = logs[len(logs)-1].ID.String()
		}
		jsonResponse(w, resp)
		return
	}

	jsonResponse(w, logs)
}

func (s *Server) HandleCreateFamily(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	var req struct {
		FamilyType              string                `json:"family_type"`
		FirstName               string                `json:"first_name"`
		FirstNameForAddressList string                `json:"first_name_for_address_list"`
		Nicknames               models.NicknameList   `json:"nicknames"`
		LastName                string                `json:"last_name"`
		Emails                  models.MultiValueList `json:"emails"`
		Phones                  models.MultiValueList `json:"phones"`
		Address                 string                `json:"address"`
		Notes                   string                `json:"notes"`
		Parents                 []struct {
			FirstName               string                `json:"first_name"`
			FirstNameForAddressList string                `json:"first_name_for_address_list"`
			Nicknames               models.NicknameList   `json:"nicknames"`
			LastName                string                `json:"last_name"`
			Emails                  models.MultiValueList `json:"emails"`
			Phones                  models.MultiValueList `json:"phones"`
			Address                 string                `json:"address"`
			Notes                   string                `json:"notes"`
		} `json:"parents"`
	}

	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpErrorLog(w, r, "Invalid request body JSON", http.StatusBadRequest, err)
		return
	}

	var parents []models.Parent
	if len(req.Parents) > 0 {
		for _, p := range req.Parents {
			parents = append(parents, models.Parent{
				FirstName:               p.FirstName,
				FirstNameForAddressList: p.FirstNameForAddressList,
				Nicknames:               p.Nicknames,
				LastName:                p.LastName,
				Emails:                  p.Emails,
				Phones:                  p.Phones,
				Address:                 p.Address,
				Notes:                   p.Notes,
			})
		}
	} else if req.FirstName != "" || req.LastName != "" {
		parents = append(parents, models.Parent{
			FirstName:               req.FirstName,
			FirstNameForAddressList: req.FirstNameForAddressList,
			Nicknames:               req.Nicknames,
			LastName:                req.LastName,
			Emails:                  req.Emails,
			Phones:                  req.Phones,
			Address:                 req.Address,
			Notes:                   req.Notes,
		})
	}

	familyType := req.FamilyType
	if familyType == "" {
		familyType = "regular"
	}

	family, err := s.Store.CreateFamilyWithParents(r.Context(), user.ID, parents, familyType, getActorEmail(r))
	if err != nil {
		httpErrorLog(w, r, "Failed to create family with parents", http.StatusInternalServerError, err)
		return
	}

	s.Hub.Broadcast(WSMessage{
		Type:    "FAMILY_CREATED",
		Payload: map[string]string{"id": family.ID.String()},
	})

	jsonResponse(w, family)
}

func (s *Server) HandleUpdateFamilyParents(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	familyID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid family ID", http.StatusBadRequest, err)
		return
	}

	var req struct {
		Parents []models.Parent `json:"parents"`
	}

	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpErrorLog(w, r, "Invalid request body JSON", http.StatusBadRequest, err)
		return
	}

	hasVaccinationChange := false
	hasChecksToEncrypt := false
	for _, p := range req.Parents {
		if p.VaccinationChecks != nil {
			hasVaccinationChange = true
		}
		if len(p.VaccinationChecks) > 0 {
			hasChecksToEncrypt = true
		}
	}

	if hasVaccinationChange && (user == nil || !user.HasPermission("vaccination.status.manage")) {
		httpErrorLog(w, r, "Forbidden: vaccination.status.manage permission required", http.StatusForbidden, nil)
		return
	}

	// Permission check for identifier emails:
	// Removing or editing an email with identifier_email = true requires families.all.write.
	if user == nil || !user.HasPermission("families.all.write") {
		existingParents, err := s.Store.GetParentsByFamilyID(r.Context(), familyID)
		if err != nil {
			httpErrorLog(w, r, "Failed to load existing parents", http.StatusInternalServerError, err)
			return
		}
		existingParentsMap := make(map[uuid.UUID]models.Parent, len(existingParents))
		for _, ep := range existingParents {
			existingParentsMap[ep.ID] = ep
		}

		// 1. Verify that every existing identifier email is preserved in req.Parents without removal or value changes
		for _, ep := range existingParents {
			var matchingReqParent *models.Parent
			for i := range req.Parents {
				if req.Parents[i].ID == ep.ID {
					matchingReqParent = &req.Parents[i]
					break
				}
			}

			for _, oldEmail := range ep.Emails {
				if !oldEmail.IdentifierEmail {
					continue
				}
				if matchingReqParent == nil {
					w.Header().Set("Content-Type", "application/json")
					w.WriteHeader(http.StatusForbidden)
					json.NewEncoder(w).Encode(map[string]string{
						"error": "Forbidden: families.all.write permission required to remove or edit an identifier email",
					})
					return
				}
				found := false
				for _, newEmail := range matchingReqParent.Emails {
					if models.CanonicalEmail(newEmail.Value) == models.CanonicalEmail(oldEmail.Value) && newEmail.IdentifierEmail {
						found = true
						break
					}
				}
				if !found {
					w.Header().Set("Content-Type", "application/json")
					w.WriteHeader(http.StatusForbidden)
					json.NewEncoder(w).Encode(map[string]string{
						"error": "Forbidden: families.all.write permission required to remove or edit an identifier email",
					})
					return
				}
			}
		}

		// 2. Verify that no new or non-identifier email in req.Parents has been assigned IdentifierEmail = true
		for _, reqParent := range req.Parents {
			ep, exists := existingParentsMap[reqParent.ID]
			if reqParent.Nicknames != nil {
				sanitizedReq := models.SanitizeNicknames(reqParent.Nicknames)
				if (!exists && len(sanitizedReq) > 0) || (exists && !models.NicknamesEqual(sanitizedReq, ep.Nicknames)) {
					w.Header().Set("Content-Type", "application/json")
					w.WriteHeader(http.StatusForbidden)
					json.NewEncoder(w).Encode(map[string]string{
						"error": "Forbidden: families.all.write permission required to modify nicknames",
					})
					return
				}
			}
			for _, newEmail := range reqParent.Emails {
				if !newEmail.IdentifierEmail {
					continue
				}
				if !exists {
					w.Header().Set("Content-Type", "application/json")
					w.WriteHeader(http.StatusForbidden)
					json.NewEncoder(w).Encode(map[string]string{
						"error": "Forbidden: families.all.write permission required to assign an identifier email",
					})
					return
				}
				alreadyIdentifier := false
				for _, oldEmail := range ep.Emails {
					if models.CanonicalEmail(oldEmail.Value) == models.CanonicalEmail(newEmail.Value) && oldEmail.IdentifierEmail {
						alreadyIdentifier = true
						break
					}
				}
				if !alreadyIdentifier {
					w.Header().Set("Content-Type", "application/json")
					w.WriteHeader(http.StatusForbidden)
					json.NewEncoder(w).Encode(map[string]string{
						"error": "Forbidden: families.all.write permission required to assign an identifier email",
					})
					return
				}
			}
		}
	}

	if hasChecksToEncrypt && s.KMSProvider != nil && user != nil {
		accessToken := auth.GetAccessToken(r.Context())
		if accessToken == "" {
			httpErrorLog(w, r, "KMS authentication required to save vaccination status", http.StatusUnauthorized, nil)
			return
		}
		reqCtx := crypto.NewRequestCipherContext(s.KMSProvider, s.Store, crypto.PurposeVaccination, user.Email, accessToken)
		defer reqCtx.Close()

		for i := range req.Parents {
			p := &req.Parents[i]
			if len(p.VaccinationChecks) > 0 {
				for cIdx := range p.VaccinationChecks {
					if p.VaccinationChecks[cIdx].EntryCreatedBy == "" {
						p.VaccinationChecks[cIdx].EntryCreatedBy = user.Email
					}
				}
				statusPayload := models.VaccinationStatusProtected{
					VaccinationChecks: p.VaccinationChecks,
				}
				rawJSON, err := json.Marshal(statusPayload)
				if err != nil {
					httpErrorLog(w, r, "Failed to marshal vaccination status JSON", http.StatusBadRequest, err)
					return
				}
				blob, err := reqCtx.Encrypt(r.Context(), rawJSON)
				if err != nil {
					log.Printf("[WARN] Failed to encrypt vaccination status for parent %s: %v\n", p.ID, err)
					w.Header().Set("Content-Type", "application/json")
					w.WriteHeader(http.StatusForbidden)
					json.NewEncoder(w).Encode(map[string]string{
						"error":   "kms_access_denied",
						"message": "User has no access to the KMS key",
					})
					return
				}
				p.VaccinationStatusProtected = blob
			}
		}
	}

	if err := s.Store.UpdateFamilyParents(r.Context(), user.ID, familyID, req.Parents, getActorEmail(r)); err != nil {
		httpErrorLog(w, r, "Failed to update family parents", http.StatusInternalServerError, err)
		return
	}

	s.Hub.Broadcast(WSMessage{
		Type:    "FAMILY_UPDATED",
		Payload: map[string]string{"id": familyID.String()},
	})

	w.WriteHeader(http.StatusOK)
}

func (s *Server) HandleGetSelfServiceParents(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	if user == nil || user.FamilyID == nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusForbidden)
		json.NewEncoder(w).Encode(map[string]string{
			"error": "Forbidden: no family associated with current user",
		})
		return
	}

	parents, err := s.Store.GetParentsByFamilyID(r.Context(), *user.FamilyID)
	if err != nil {
		httpErrorLog(w, r, "Failed to load parents", http.StatusInternalServerError, err)
		return
	}

	for i := range parents {
		parents[i].Notes = ""
		parents[i].Nicknames = nil
		parents[i].VaccinationStatusProtected = nil
		parents[i].VaccinationChecks = nil
		if parents[i].Emails == nil {
			parents[i].Emails = models.MultiValueList{}
		}
		if parents[i].Phones == nil {
			parents[i].Phones = models.MultiValueList{}
		}
	}

	photoUpdatedAt, photo2UpdatedAt, err := s.Store.GetFamilyPhotoUpdatedAts(r.Context(), *user.FamilyID)
	if err != nil {
		httpErrorLog(w, r, "Failed to load family photo metadata", http.StatusInternalServerError, err)
		return
	}

	jsonResponse(w, map[string]interface{}{
		"family_id":         user.FamilyID.String(),
		"parents":           parents,
		"photo_updated_at":  photoUpdatedAt,
		"photo2_updated_at": photo2UpdatedAt,
	})
}

func (s *Server) HandleUpdateSelfServiceParents(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	if user == nil || user.FamilyID == nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusForbidden)
		json.NewEncoder(w).Encode(map[string]string{
			"error": "Forbidden: no family associated with current user",
		})
		return
	}
	familyID := *user.FamilyID

	var req struct {
		Parents []models.Parent `json:"parents"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpErrorLog(w, r, "Invalid request body JSON", http.StatusBadRequest, err)
		return
	}

	existingParents, err := s.Store.GetParentsByFamilyID(r.Context(), familyID)
	if err != nil {
		httpErrorLog(w, r, "Failed to load existing parents", http.StatusInternalServerError, err)
		return
	}
	existingParentsMap := make(map[uuid.UUID]models.Parent, len(existingParents))
	for _, ep := range existingParents {
		existingParentsMap[ep.ID] = ep
	}

	updatedMap := make(map[uuid.UUID]models.Parent)
	for _, submitted := range req.Parents {
		ep, exists := existingParentsMap[submitted.ID]
		if !exists {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusForbidden)
			json.NewEncoder(w).Encode(map[string]string{
				"error": "Forbidden: parent does not belong to user's family",
			})
			return
		}

		// 1. Verify that every existing identifier email is preserved without removal or value changes
		for _, oldEmail := range ep.Emails {
			if !oldEmail.IdentifierEmail {
				continue
			}
			found := false
			for _, newEmail := range submitted.Emails {
				if models.CanonicalEmail(newEmail.Value) == models.CanonicalEmail(oldEmail.Value) && newEmail.IdentifierEmail {
					found = true
					break
				}
			}
			if !found {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusForbidden)
				json.NewEncoder(w).Encode(map[string]string{
					"error": "Forbidden: modifying or removing an identifier email is not permitted in self-service",
				})
				return
			}
		}

		// 2. Verify that no new or non-identifier email in submitted has been assigned IdentifierEmail = true
		for _, newEmail := range submitted.Emails {
			if !newEmail.IdentifierEmail {
				continue
			}
			alreadyIdentifier := false
			for _, oldEmail := range ep.Emails {
				if models.CanonicalEmail(oldEmail.Value) == models.CanonicalEmail(newEmail.Value) && oldEmail.IdentifierEmail {
					alreadyIdentifier = true
					break
				}
			}
			if !alreadyIdentifier {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusForbidden)
				json.NewEncoder(w).Encode(map[string]string{
					"error": "Forbidden: adding or assigning an identifier email is not permitted in self-service",
				})
				return
			}
		}

		updatedParent := ep
		updatedParent.Phones = submitted.Phones
		updatedParent.Emails = submitted.Emails
		updatedMap[ep.ID] = updatedParent
	}

	var allParentsToSave []models.Parent
	for _, ep := range existingParents {
		if up, ok := updatedMap[ep.ID]; ok {
			allParentsToSave = append(allParentsToSave, up)
		} else {
			allParentsToSave = append(allParentsToSave, ep)
		}
	}

	if err := s.Store.UpdateFamilyParents(r.Context(), user.ID, familyID, allParentsToSave, getActorEmail(r)); err != nil {
		httpErrorLog(w, r, "Failed to update family parents", http.StatusInternalServerError, err)
		return
	}

	s.Hub.Broadcast(WSMessage{
		Type:    "FAMILY_UPDATED",
		Payload: map[string]string{"id": familyID.String()},
	})

	for i := range allParentsToSave {
		allParentsToSave[i].Notes = ""
		allParentsToSave[i].Nicknames = nil
		allParentsToSave[i].VaccinationStatusProtected = nil
		allParentsToSave[i].VaccinationChecks = nil
	}

	jsonResponse(w, map[string]interface{}{
		"family_id": familyID.String(),
		"parents":   allParentsToSave,
	})
}

func (s *Server) HandleDeleteFamily(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	familyID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid family ID", http.StatusBadRequest, err)
		return
	}

	if err := s.Store.DeleteFamily(r.Context(), user.ID, familyID, getActorEmail(r)); err != nil {
		httpErrorLog(w, r, "Failed to delete family", http.StatusInternalServerError, err)
		return
	}

	s.Hub.Broadcast(WSMessage{
		Type:    "FAMILY_DELETED",
		Payload: map[string]string{"id": familyID.String()},
	})

	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) HandleUpdateFamilyMentor(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	familyID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid family ID", http.StatusBadRequest, err)
		return
	}

	var req struct {
		MentorFamilyID  *uuid.UUID  `json:"mentor_family_id"`
		MentorParentIDs []uuid.UUID `json:"mentor_parent_ids"`
	}

	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpErrorLog(w, r, "Invalid request body JSON", http.StatusBadRequest, err)
		return
	}

	if err := s.Store.UpdateFamilyMentor(r.Context(), user.ID, familyID, req.MentorFamilyID, req.MentorParentIDs, getActorEmail(r)); err != nil {
		if strings.Contains(err.Error(), "not found") {
			httpErrorLog(w, r, err.Error(), http.StatusNotFound, err)
			return
		}
		if strings.Contains(err.Error(), "cannot be its own mentor") || strings.Contains(err.Error(), "does not belong") {
			httpErrorLog(w, r, err.Error(), http.StatusBadRequest, err)
			return
		}
		httpErrorLog(w, r, "Failed to update family mentor", http.StatusInternalServerError, err)
		return
	}

	s.Hub.Broadcast(WSMessage{
		Type:    "FAMILY_UPDATED",
		Payload: map[string]string{"id": familyID.String()},
	})

	w.WriteHeader(http.StatusOK)
}

func (s *Server) HandleUpdateFamilyNotes(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	familyID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid family ID", http.StatusBadRequest, err)
		return
	}

	var req struct {
		Notes string `json:"notes"`
	}

	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpErrorLog(w, r, "Invalid request body JSON", http.StatusBadRequest, err)
		return
	}

	if err := s.Store.UpdateFamilyNotes(r.Context(), user.ID, familyID, req.Notes, getActorEmail(r)); err != nil {
		if strings.Contains(err.Error(), "not found") {
			httpErrorLog(w, r, err.Error(), http.StatusNotFound, err)
			return
		}
		httpErrorLog(w, r, "Failed to update family notes", http.StatusInternalServerError, err)
		return
	}

	s.Hub.Broadcast(WSMessage{
		Type:    "FAMILY_UPDATED",
		Payload: map[string]string{"id": familyID.String()},
	})

	w.WriteHeader(http.StatusOK)
}

func (s *Server) HandleUpdateFamilyType(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	familyID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid family ID", http.StatusBadRequest, err)
		return
	}

	var req struct {
		FamilyType string `json:"family_type"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpErrorLog(w, r, "Invalid request body JSON", http.StatusBadRequest, err)
		return
	}

	if err := s.Store.UpdateFamilyType(r.Context(), user.ID, familyID, req.FamilyType, getActorEmail(r)); err != nil {
		if strings.Contains(err.Error(), "not found") {
			httpErrorLog(w, r, err.Error(), http.StatusNotFound, err)
			return
		}
		if strings.Contains(err.Error(), "invalid family_type") {
			httpErrorLog(w, r, err.Error(), http.StatusBadRequest, err)
			return
		}
		httpErrorLog(w, r, "Failed to update family type", http.StatusInternalServerError, err)
		return
	}

	s.Hub.Broadcast(WSMessage{
		Type:    "FAMILY_UPDATED",
		Payload: map[string]string{"id": familyID.String()},
	})

	w.WriteHeader(http.StatusOK)
}

func (s *Server) HandleCreateContactConsent(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	var req struct {
		ParentID    uuid.UUID `json:"parent_id"`
		ConsentType string    `json:"consent_type"`
		Status      string    `json:"status"`
		GrantedAt   *string   `json:"granted_at"`
		Channel     string    `json:"channel"`
		Notes       string    `json:"notes"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpErrorLog(w, r, "Invalid request body JSON", http.StatusBadRequest, err)
		return
	}
	if req.ParentID == uuid.Nil {
		httpErrorLog(w, r, "Missing parent_id", http.StatusBadRequest, nil)
		return
	}

	grantedAt := time.Now()
	if req.GrantedAt != nil && *req.GrantedAt != "" {
		if t, err := parseFlexibleDate(*req.GrantedAt); err == nil {
			grantedAt = t
		}
	}

	cc := models.ContactConsent{
		ParentID:    req.ParentID,
		ConsentType: req.ConsentType,
		Status:      req.Status,
		GrantedAt:   grantedAt,
		Channel:     req.Channel,
		Notes:       req.Notes,
	}

	created, err := s.Store.CreateContactConsent(r.Context(), user.ID, cc, getActorEmail(r))
	if err != nil {
		httpErrorLog(w, r, "Failed to create contact consent", http.StatusInternalServerError, err)
		return
	}

	s.Hub.Broadcast(WSMessage{
		Type:    "CONTACT_CONSENT_CREATED",
		Payload: map[string]string{"id": created.ID.String(), "parent_id": created.ParentID.String()},
	})

	jsonResponse(w, created)
}

func (s *Server) HandleUpdateContactConsent(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	consentID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid consent ID", http.StatusBadRequest, err)
		return
	}

	var req struct {
		ConsentType string  `json:"consent_type"`
		Status      string  `json:"status"`
		GrantedAt   *string `json:"granted_at"`
		Channel     string  `json:"channel"`
		Notes       string  `json:"notes"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpErrorLog(w, r, "Invalid request body JSON", http.StatusBadRequest, err)
		return
	}

	grantedAt := time.Now()
	if req.GrantedAt != nil && *req.GrantedAt != "" {
		if t, err := parseFlexibleDate(*req.GrantedAt); err == nil {
			grantedAt = t
		}
	}

	cc := models.ContactConsent{
		ID:          consentID,
		ConsentType: req.ConsentType,
		Status:      req.Status,
		GrantedAt:   grantedAt,
		Channel:     req.Channel,
		Notes:       req.Notes,
	}

	updated, err := s.Store.UpdateContactConsent(r.Context(), user.ID, cc, getActorEmail(r))
	if err != nil {
		httpErrorLog(w, r, "Failed to update contact consent", http.StatusInternalServerError, err)
		return
	}

	s.Hub.Broadcast(WSMessage{
		Type:    "CONTACT_CONSENT_UPDATED",
		Payload: map[string]string{"id": updated.ID.String(), "parent_id": updated.ParentID.String()},
	})

	jsonResponse(w, updated)
}

func (s *Server) HandleDeleteContactConsent(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	consentID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid consent ID", http.StatusBadRequest, err)
		return
	}

	if err := s.Store.DeleteContactConsent(r.Context(), user.ID, consentID, getActorEmail(r)); err != nil {
		httpErrorLog(w, r, "Failed to delete contact consent", http.StatusInternalServerError, err)
		return
	}

	s.Hub.Broadcast(WSMessage{
		Type:    "CONTACT_CONSENT_DELETED",
		Payload: map[string]string{"id": consentID.String()},
	})

	w.WriteHeader(http.StatusNoContent)
}

func sanitizeAndEnforceDietaryExclusivity(items []models.AllergyItem) ([]models.AllergyItem, []string) {
	outItems := make([]models.AllergyItem, 0, len(items))
	outStrings := make([]string, 0, len(items))
	var lastDietItem *models.AllergyItem

	for _, it := range items {
		name := strings.TrimSpace(it.Name)
		if name == "" {
			continue
		}
		category := strings.TrimSpace(it.Category)
		if models.IsDietaryPreference(name) || category == "ernaehrung" {
			category = "ernaehrung"
			normName := strings.ToLower(name)
			if normName == "vegetarisch" || normName == "vegetarian" {
				name = "Vegetarisch"
			} else if normName == "vegan" {
				name = "Vegan"
			}
			lastDietItem = &models.AllergyItem{
				Name:     name,
				Category: category,
			}
			continue
		}
		outItems = append(outItems, models.AllergyItem{
			Name:     name,
			Category: category,
		})
		outStrings = append(outStrings, name)
	}

	if lastDietItem != nil {
		outItems = append([]models.AllergyItem{*lastDietItem}, outItems...)
		outStrings = append([]string{lastDietItem.Name}, outStrings...)
	}

	return outItems, outStrings
}

func (s *Server) HandleUpdateChild(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	var childID uuid.UUID
	var familyID uuid.UUID

	// May be /api/families/{id}/children or /api/children/{id}
	parsedID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid ID parameter", http.StatusBadRequest, err)
		return
	}

	var req struct {
		ID                      *uuid.UUID                `json:"id"`
		FamilyID                *uuid.UUID                `json:"family_id"`
		FirstName               string                    `json:"first_name"`
		FirstNameForAddressList string                    `json:"first_name_for_address_list"`
		LastName                string                    `json:"last_name"`
		BirthDate               string                    `json:"birth_date"`
		Notes                   string                    `json:"notes"`
		VaccinationChecks       []models.VaccinationCheck `json:"vaccination_checks"`
		Familiencards           *models.FamiliencardList  `json:"familiencards"`
		Allergies               *[]models.AllergyItem     `json:"allergies"`
	}

	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpErrorLog(w, r, "Invalid request body JSON", http.StatusBadRequest, err)
		return
	}

	if req.ID != nil && *req.ID != uuid.Nil {
		childID = *req.ID
		if req.FamilyID != nil && *req.FamilyID != uuid.Nil {
			familyID = *req.FamilyID
		} else {
			familyID = parsedID
		}
	} else {
		childID = parsedID
		if req.FamilyID != nil && *req.FamilyID != uuid.Nil {
			familyID = *req.FamilyID
		} else {
			familyID = parsedID
		}
	}

	existingChild, _ := s.Store.GetChildByID(r.Context(), childID)
	hasChildrenWrite := user != nil && user.HasPermission("children.all.write")

	if existingChild == nil && !hasChildrenWrite {
		httpErrorLog(w, r, "Forbidden: children.all.write permission required to create child", http.StatusForbidden, nil)
		return
	}

	var birthDate time.Time
	if req.BirthDate == "" && existingChild != nil {
		birthDate = existingChild.BirthDate
	} else {
		birthDate, err = parseFlexibleDate(req.BirthDate)
		if err != nil {
			httpErrorLog(w, r, fmt.Sprintf("Invalid birth_date format %q", req.BirthDate), http.StatusBadRequest, err)
			return
		}
	}

	if existingChild != nil && !hasChildrenWrite {
		if (req.FirstName != "" && req.FirstName != existingChild.FirstName) ||
			(req.LastName != "" && req.LastName != existingChild.LastName) ||
			(req.BirthDate != "" && birthDate.Format("2006-01-02") != existingChild.BirthDate.Format("2006-01-02")) ||
			(req.Notes != "" && req.Notes != existingChild.Notes) {
			httpErrorLog(w, r, "Forbidden: children.all.write permission required", http.StatusForbidden, nil)
			return
		}
		req.FirstName = existingChild.FirstName
		req.FirstNameForAddressList = existingChild.FirstNameForAddressList
		req.LastName = existingChild.LastName
		birthDate = existingChild.BirthDate
		req.Notes = existingChild.Notes
		familyID = existingChild.FamilyID
	}

	if req.VaccinationChecks != nil && (user == nil || !user.HasPermission("vaccination.status.manage")) {
		httpErrorLog(w, r, "Forbidden: vaccination.status.manage permission required", http.StatusForbidden, nil)
		return
	}

	var encryptedAllergiesBlob []byte
	var clearAllergies bool
	var allergiesUpdated bool
	var sanitizedAllergies []string

	if req.Allergies != nil {
		sanitizedItems, sanitizedStrings := sanitizeAndEnforceDietaryExclusivity(*req.Allergies)
		sanitizedAllergies = sanitizedStrings

		var existingItems []models.AllergyItem
		if existingChild != nil && len(existingChild.AllergiesProtected) > 0 {
			if allergiesCipher := s.getAllergiesCipher(); allergiesCipher != nil {
				if plainJSON, err := allergiesCipher.Decrypt(r.Context(), existingChild.AllergiesProtected); err == nil && len(plainJSON) > 0 {
					existingItems, _ = models.DecodeAllergiesPayloadItems(plainJSON)
				}
			}
		}

		allergiesChanged := !models.AllergyItemsEqual(sanitizedItems, existingItems)
		if allergiesChanged || !hasChildrenWrite {
			if user == nil || !user.HasPermission("allergies.children.write") {
				httpErrorLog(w, r, "Forbidden: allergies.children.write permission required", http.StatusForbidden, nil)
				return
			}
		}

		if allergiesChanged {
			if len(sanitizedItems) == 0 {
				clearAllergies = true
				allergiesUpdated = true
			} else {
				allergiesCipher := s.getAllergiesCipher()
				if allergiesCipher == nil {
					httpErrorLog(w, r, "Allergies KMS provider is not configured", http.StatusServiceUnavailable, nil)
					return
				}
				rawJSON, err := models.EncodeAllergiesPayloadItems(sanitizedItems)
				if err != nil {
					httpErrorLog(w, r, "Failed to marshal allergies payload JSON", http.StatusBadRequest, err)
					return
				}
				blob, err := allergiesCipher.Encrypt(r.Context(), rawJSON)
				if err != nil {
					httpErrorLog(w, r, "Failed to encrypt allergies", http.StatusInternalServerError, err)
					return
				}
				encryptedAllergiesBlob = blob
				allergiesUpdated = true
			}
		}
	} else if !hasChildrenWrite {
		httpErrorLog(w, r, "Forbidden: children.all.write permission required", http.StatusForbidden, nil)
		return
	}

	var encryptedBlob []byte
	if len(req.VaccinationChecks) > 0 && s.KMSProvider != nil && user != nil {
		accessToken := auth.GetAccessToken(r.Context())
		if accessToken == "" {
			httpErrorLog(w, r, "KMS authentication required to save vaccination status", http.StatusUnauthorized, nil)
			return
		}
		reqCtx := crypto.NewRequestCipherContext(s.KMSProvider, s.Store, crypto.PurposeVaccination, user.Email, accessToken)
		defer reqCtx.Close()

		for cIdx := range req.VaccinationChecks {
			if req.VaccinationChecks[cIdx].EntryCreatedBy == "" {
				req.VaccinationChecks[cIdx].EntryCreatedBy = user.Email
			}
		}

		statusPayload := models.VaccinationStatusProtected{
			VaccinationChecks: req.VaccinationChecks,
		}
		rawJSON, err := json.Marshal(statusPayload)
		if err != nil {
			httpErrorLog(w, r, "Failed to marshal vaccination status JSON", http.StatusBadRequest, err)
			return
		}

		blob, err := reqCtx.Encrypt(r.Context(), rawJSON)
		if err != nil {
			log.Printf("[WARN] Failed to encrypt vaccination status for child %s: %v\n", childID, err)
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusForbidden)
			json.NewEncoder(w).Encode(map[string]string{
				"error":   "kms_access_denied",
				"message": "User has no access to the KMS key",
			})
			return
		}
		encryptedBlob = blob
	}

	var familiencards models.FamiliencardList
	if req.Familiencards != nil {
		seen := make(map[int]bool)
		familiencards = make(models.FamiliencardList, 0, len(*req.Familiencards))
		for _, yr := range *req.Familiencards {
			if yr < 1900 || yr > 2100 {
				httpErrorLog(w, r, fmt.Sprintf("Invalid Familiencard year: %d (must be between 1900 and 2100)", yr), http.StatusBadRequest, nil)
				return
			}
			if !seen[yr] {
				seen[yr] = true
				familiencards = append(familiencards, yr)
			}
		}
		sort.Ints(familiencards)
	}

	child := models.Child{
		ID:                         childID,
		FamilyID:                   familyID,
		FirstName:                  req.FirstName,
		FirstNameForAddressList:    req.FirstNameForAddressList,
		LastName:                   req.LastName,
		BirthDate:                  birthDate,
		Notes:                      req.Notes,
		VaccinationStatusProtected: encryptedBlob,
		VaccinationChecks:          req.VaccinationChecks,
		AllergiesProtected:         encryptedAllergiesBlob,
		Allergies:                  sanitizedAllergies,
		AllergiesUpdated:           allergiesUpdated,
		ClearAllergies:             clearAllergies,
		Familiencards:              familiencards,
	}

	if err := s.Store.UpdateChild(r.Context(), user.ID, childID, child, getActorEmail(r)); err != nil {
		httpErrorLog(w, r, "Failed to update child in database", http.StatusInternalServerError, err)
		return
	}

	s.Hub.Broadcast(WSMessage{
		Type:    "CHILD_UPDATED",
		Payload: map[string]string{"id": childID.String()},
	})

	w.WriteHeader(http.StatusOK)
}

func (s *Server) HandleDeleteChild(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	childID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid child ID", http.StatusBadRequest, err)
		return
	}

	if err := s.Store.DeleteChild(r.Context(), user.ID, childID, getActorEmail(r)); err != nil {
		httpErrorLog(w, r, "Failed to delete child", http.StatusInternalServerError, err)
		return
	}

	s.Hub.Broadcast(WSMessage{
		Type:    "CHILD_DELETED",
		Payload: map[string]string{"id": childID.String()},
	})

	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) HandleCreateChildGroupChange(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	var childID uuid.UUID
	var err error

	var req struct {
		ChildID     *uuid.UUID `json:"child_id"`
		Child       *uuid.UUID `json:"child"`
		ChangeDate  string     `json:"change_date"`
		TargetGroup int        `json:"target_group"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpErrorLog(w, r, "Invalid request body JSON", http.StatusBadRequest, err)
		return
	}

	if idStr != "" {
		childID, err = uuid.Parse(idStr)
		if err != nil {
			httpErrorLog(w, r, "Invalid child ID in URL", http.StatusBadRequest, err)
			return
		}
	} else if req.Child != nil && *req.Child != uuid.Nil {
		childID = *req.Child
	} else if req.ChildID != nil && *req.ChildID != uuid.Nil {
		childID = *req.ChildID
	} else {
		httpErrorLog(w, r, "Missing child ID", http.StatusBadRequest, nil)
		return
	}

	changeDate, err := parseFlexibleDate(req.ChangeDate)
	if err != nil {
		httpErrorLog(w, r, fmt.Sprintf("Invalid change_date format %q", req.ChangeDate), http.StatusBadRequest, err)
		return
	}

	gc := models.ChildGroupChange{
		Child:       childID,
		ChangeDate:  changeDate,
		TargetGroup: req.TargetGroup,
	}

	created, err := s.Store.CreateChildGroupChange(r.Context(), user.ID, gc, getActorEmail(r))
	if err != nil {
		httpErrorLog(w, r, "Failed to create child group change", http.StatusInternalServerError, err)
		return
	}

	s.Hub.Broadcast(WSMessage{
		Type:    "CHILD_UPDATED",
		Payload: map[string]string{"id": childID.String()},
	})

	jsonResponse(w, created)
}

func (s *Server) HandleDeleteChildGroupChange(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	changeID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid group change ID", http.StatusBadRequest, err)
		return
	}

	if err := s.Store.DeleteChildGroupChange(r.Context(), user.ID, changeID, getActorEmail(r)); err != nil {
		if errors.Is(err, pgx.ErrNoRows) || strings.Contains(err.Error(), "no rows in result set") || strings.Contains(err.Error(), "not found") {
			httpErrorLog(w, r, "Child group change not found", http.StatusNotFound, err)
			return
		}
		httpErrorLog(w, r, "Failed to delete child group change", http.StatusInternalServerError, err)
		return
	}

	s.Hub.Broadcast(WSMessage{
		Type:    "CHILD_UPDATED",
		Payload: map[string]string{},
	})

	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) HandleUpdateChildGroupChange(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	changeID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid group change ID", http.StatusBadRequest, err)
		return
	}

	var req struct {
		ChangeDate  string `json:"change_date"`
		TargetGroup int    `json:"target_group"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpErrorLog(w, r, "Invalid request body JSON", http.StatusBadRequest, err)
		return
	}

	changeDate, err := parseFlexibleDate(req.ChangeDate)
	if err != nil {
		httpErrorLog(w, r, fmt.Sprintf("Invalid change_date format %q", req.ChangeDate), http.StatusBadRequest, err)
		return
	}

	updated, err := s.Store.UpdateChildGroupChange(r.Context(), user.ID, changeID, changeDate, req.TargetGroup, getActorEmail(r))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) || strings.Contains(err.Error(), "no rows in result set") || strings.Contains(err.Error(), "not found") {
			httpErrorLog(w, r, "Child group change not found", http.StatusNotFound, err)
			return
		}
		httpErrorLog(w, r, "Failed to update child group change", http.StatusInternalServerError, err)
		return
	}

	s.Hub.Broadcast(WSMessage{
		Type:    "CHILD_UPDATED",
		Payload: map[string]string{"id": updated.Child.String()},
	})

	jsonResponse(w, updated)
}

func (s *Server) HandleDeleteParent(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	parentID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid parent ID", http.StatusBadRequest, err)
		return
	}

	if err := s.Store.DeleteParent(r.Context(), user.ID, parentID, getActorEmail(r)); err != nil {
		httpErrorLog(w, r, "Failed to delete parent", http.StatusInternalServerError, err)
		return
	}

	s.Hub.Broadcast(WSMessage{
		Type:    "PARENT_DELETED",
		Payload: map[string]string{"id": parentID.String()},
	})

	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) HandleCreateHygieneEvent(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	var parentID uuid.UUID
	var err error

	var req struct {
		ParentID      *uuid.UUID `json:"parent_id"`
		EventDate     string     `json:"event_date"`
		EventType     string     `json:"event_type"`
		Documentation string     `json:"documentation"`
		DocumentID    *uuid.UUID `json:"document_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpErrorLog(w, r, "Invalid request body JSON", http.StatusBadRequest, err)
		return
	}

	if idStr != "" {
		parentID, err = uuid.Parse(idStr)
		if err != nil {
			httpErrorLog(w, r, "Invalid parent ID in URL", http.StatusBadRequest, err)
			return
		}
	} else if req.ParentID != nil && *req.ParentID != uuid.Nil {
		parentID = *req.ParentID
	} else {
		httpErrorLog(w, r, "Missing parent_id", http.StatusBadRequest, nil)
		return
	}

	eventDate, err := parseFlexibleDate(req.EventDate)
	if err != nil {
		httpErrorLog(w, r, fmt.Sprintf("Invalid event_date format %q", req.EventDate), http.StatusBadRequest, err)
		return
	}

	event := models.HygieneBelehrungEvent{
		ParentID:      parentID,
		EventDate:     eventDate,
		EventType:     req.EventType,
		Documentation: req.Documentation,
		DocumentID:    req.DocumentID,
	}

	created, err := s.Store.CreateHygieneEvent(r.Context(), user.ID, event, getActorEmail(r))
	if err != nil {
		httpErrorLog(w, r, "Failed to create hygiene event", http.StatusInternalServerError, err)
		return
	}

	jsonResponse(w, created)
}

func (s *Server) HandleDeleteHygieneEvent(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	eventID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid event ID", http.StatusBadRequest, err)
		return
	}

	if err := s.Store.DeleteHygieneEvent(r.Context(), user.ID, eventID, getActorEmail(r)); err != nil {
		httpErrorLog(w, r, "Failed to delete hygiene event", http.StatusInternalServerError, err)
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) HandleUpdateHygieneEvent(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	eventID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid event ID", http.StatusBadRequest, err)
		return
	}

	var req struct {
		EventDate     string `json:"event_date"`
		EventType     string `json:"event_type"`
		Documentation string `json:"documentation"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpErrorLog(w, r, "Invalid request body JSON", http.StatusBadRequest, err)
		return
	}

	if req.EventType != "initial" && req.EventType != "recertify" {
		httpErrorLog(w, r, "Invalid event_type (must be 'initial' or 'recertify')", http.StatusBadRequest, nil)
		return
	}

	eventDate, err := parseFlexibleDate(req.EventDate)
	if err != nil {
		httpErrorLog(w, r, fmt.Sprintf("Invalid event_date format %q", req.EventDate), http.StatusBadRequest, err)
		return
	}

	updated, err := s.Store.UpdateHygieneEvent(r.Context(), user.ID, eventID, eventDate, req.EventType, req.Documentation, getActorEmail(r))
	if err != nil {
		httpErrorLog(w, r, "Failed to update hygiene event", http.StatusInternalServerError, err)
		return
	}

	jsonResponse(w, updated)
}

func (s *Server) HandleListMembers(w http.ResponseWriter, r *http.Request) {
	members, err := s.Store.ListMembers(r.Context())
	if err != nil {
		httpErrorLog(w, r, "Failed to list members", http.StatusInternalServerError, err)
		return
	}
	if members == nil {
		members = []models.MemberRow{}
	}
	jsonResponse(w, members)
}

func (s *Server) HandleCreateTHMembership(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	var parentID uuid.UUID
	var err error

	var req struct {
		ParentID       *uuid.UUID `json:"parent_id"`
		StartDate      string     `json:"start_date"`
		EndDate        *string    `json:"end_date"`
		MembershipType string     `json:"membership_type"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpErrorLog(w, r, "Invalid request body JSON", http.StatusBadRequest, err)
		return
	}

	if idStr != "" {
		parentID, err = uuid.Parse(idStr)
		if err != nil {
			httpErrorLog(w, r, "Invalid parent ID in URL", http.StatusBadRequest, err)
			return
		}
	} else if req.ParentID != nil && *req.ParentID != uuid.Nil {
		parentID = *req.ParentID
	} else {
		httpErrorLog(w, r, "Missing parent_id", http.StatusBadRequest, nil)
		return
	}

	startDate, err := parseFlexibleDate(req.StartDate)
	if err != nil {
		httpErrorLog(w, r, fmt.Sprintf("Invalid start_date format %q", req.StartDate), http.StatusBadRequest, err)
		return
	}

	var endDate *time.Time
	if req.EndDate != nil && *req.EndDate != "" {
		t, err := parseFlexibleDate(*req.EndDate)
		if err != nil {
			httpErrorLog(w, r, fmt.Sprintf("Invalid end_date format %q", *req.EndDate), http.StatusBadRequest, err)
			return
		}
		if t.Format("2006-01-02") <= startDate.Format("2006-01-02") {
			httpErrorLog(w, r, "End date must be greater than start date", http.StatusBadRequest, nil)
			return
		}
		endDate = &t
	}

	membership := models.THMembership{
		ParentID:       parentID,
		StartDate:      startDate,
		EndDate:        endDate,
		MembershipType: req.MembershipType,
	}

	created, err := s.Store.CreateTHMembership(r.Context(), user.ID, membership, getActorEmail(r))
	if err != nil {
		if strings.Contains(err.Error(), "overlap") || strings.Contains(err.Error(), "greater than") {
			httpErrorLog(w, r, err.Error(), http.StatusBadRequest, err)
			return
		}
		httpErrorLog(w, r, "Failed to create TH membership", http.StatusInternalServerError, err)
		return
	}

	jsonResponse(w, created)
}

func (s *Server) HandleDeleteTHMembership(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	membershipID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid membership ID", http.StatusBadRequest, err)
		return
	}

	if err := s.Store.DeleteTHMembership(r.Context(), user.ID, membershipID, getActorEmail(r)); err != nil {
		httpErrorLog(w, r, "Failed to delete TH membership", http.StatusInternalServerError, err)
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) HandleUpdateTHMembership(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	membershipID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid membership ID", http.StatusBadRequest, err)
		return
	}

	var req struct {
		StartDate      string  `json:"start_date"`
		EndDate        *string `json:"end_date"`
		MembershipType string  `json:"membership_type"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpErrorLog(w, r, "Invalid request body JSON", http.StatusBadRequest, err)
		return
	}

	startDate, err := parseFlexibleDate(req.StartDate)
	if err != nil {
		httpErrorLog(w, r, fmt.Sprintf("Invalid start_date format %q", req.StartDate), http.StatusBadRequest, err)
		return
	}

	var endDate *time.Time
	if req.EndDate != nil && strings.TrimSpace(*req.EndDate) != "" {
		t, err := parseFlexibleDate(*req.EndDate)
		if err != nil {
			httpErrorLog(w, r, fmt.Sprintf("Invalid end_date format %q", *req.EndDate), http.StatusBadRequest, err)
			return
		}
		if t.Format("2006-01-02") <= startDate.Format("2006-01-02") {
			httpErrorLog(w, r, "End date must be greater than start date", http.StatusBadRequest, nil)
			return
		}
		endDate = &t
	}

	updated, err := s.Store.UpdateTHMembership(r.Context(), user.ID, membershipID, startDate, endDate, req.MembershipType, getActorEmail(r))
	if err != nil {
		if strings.Contains(err.Error(), "overlap") || strings.Contains(err.Error(), "greater than") {
			httpErrorLog(w, r, err.Error(), http.StatusBadRequest, err)
			return
		}
		httpErrorLog(w, r, "Failed to update TH membership", http.StatusInternalServerError, err)
		return
	}

	s.Hub.Broadcast(WSMessage{
		Type:    "FAMILY_UPDATED",
		Payload: map[string]string{"id": updated.ParentID.String()},
	})

	jsonResponse(w, updated)
}

func (s *Server) HandleGetMealPlanDay(w http.ResponseWriter, r *http.Request) {
	dateParam := strings.TrimSpace(r.URL.Query().Get("date"))
	var targetDate time.Time
	if dateParam == "" {
		loc, err := time.LoadLocation("Europe/Berlin")
		var now time.Time
		if err == nil {
			now = time.Now().In(loc)
		} else {
			now = time.Now()
		}
		targetDate = time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	} else {
		parsed, err := time.Parse("2006-01-02", dateParam)
		if err != nil {
			httpErrorLog(w, r, "Invalid date format, expected YYYY-MM-DD", http.StatusBadRequest, err)
			return
		}
		targetDate = time.Date(parsed.Year(), parsed.Month(), parsed.Day(), 0, 0, 0, 0, time.UTC)
	}

	plan, err := s.Store.GetMealPlanDay(r.Context(), targetDate)
	if err != nil {
		httpErrorLog(w, r, "Failed to get meal plan", http.StatusInternalServerError, err)
		return
	}

	jsonResponse(w, plan)
}

func (s *Server) HandleGetDailyBrief(w http.ResponseWriter, r *http.Request) {
	dateParam := strings.TrimSpace(r.URL.Query().Get("date"))
	loc, err := time.LoadLocation("Europe/Berlin")
	var now time.Time
	if err == nil {
		now = time.Now().In(loc)
	} else {
		now = time.Now()
	}
	todayDate := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)

	var targetDate time.Time
	if dateParam == "" {
		targetDate = todayDate
	} else {
		parsed, err := time.Parse("2006-01-02", dateParam)
		if err != nil {
			httpErrorLog(w, r, "Invalid date format, expected YYYY-MM-DD", http.StatusBadRequest, err)
			return
		}
		targetDate = time.Date(parsed.Year(), parsed.Month(), parsed.Day(), 0, 0, 0, 0, time.UTC)
	}

	brief, err := s.Store.GetDailyBrief(r.Context(), targetDate)
	if err != nil {
		httpErrorLog(w, r, "Failed to get daily brief", http.StatusInternalServerError, err)
		return
	}

	user := auth.GetUser(r.Context())
	if user != nil {
		if user.IsKiosk {
			brief.IsCurrentUserCooking = true
			brief.HasCookingDutyToday = true
		} else if s.Store != nil {
			scope := s.Store.ResolveUserEventScope(r.Context(), user)
			brief.IsCurrentUserCooking = s.Store.HasUserCookingDutyOnDate(r.Context(), targetDate, scope.ParentID, scope.EmployeeID)
			if targetDate.Equal(todayDate) {
				brief.HasCookingDutyToday = brief.IsCurrentUserCooking
			} else {
				brief.HasCookingDutyToday = s.Store.HasUserCookingDutyOnDate(r.Context(), todayDate, scope.ParentID, scope.EmployeeID)
			}
		}
	}

	jsonResponse(w, brief)
}

type UpdateTaskCompletionRequest struct {
	Date      string `json:"date"`
	Completed *bool  `json:"completed"`
}

func (s *Server) HandleCompleteTask(w http.ResponseWriter, r *http.Request) {
	taskTypeID := strings.TrimSpace(chi.URLParam(r, "taskTypeId"))
	if unescaped, err := url.PathUnescape(taskTypeID); err == nil && unescaped != "" {
		taskTypeID = unescaped
	}
	if taskTypeID == "" {
		httpErrorLog(w, r, "taskTypeId is required", http.StatusBadRequest, nil)
		return
	}

	dateParam := strings.TrimSpace(r.URL.Query().Get("date"))
	if dateParam == "" && r.Body != nil {
		var req UpdateTaskCompletionRequest
		_ = json.NewDecoder(r.Body).Decode(&req)
		dateParam = strings.TrimSpace(req.Date)
	}

	loc, err := time.LoadLocation("Europe/Berlin")
	var now time.Time
	if err == nil {
		now = time.Now().In(loc)
	} else {
		now = time.Now()
	}
	todayStr := now.Format("2006-01-02")

	if dateParam == "" {
		dateParam = todayStr
	}

	targetDate, err := time.Parse("2006-01-02", dateParam)
	if err != nil {
		httpErrorLog(w, r, "Invalid date format, expected YYYY-MM-DD", http.StatusBadRequest, err)
		return
	}

	// Rule: One of the tasks should be "Allergene eintragen". When trying to check this, it should open the allergens editor instead.
	// Finalizing allergens in that editor will also mark the task as done.
	if taskTypeID == "enter_allergens" || taskTypeID == "allergene_eintragen" {
		httpErrorLog(w, r, "Task 'Allergene eintragen' must be finalized through the allergens editor", http.StatusBadRequest, nil)
		return
	}
	if s.Store != nil {
		if todoDef, err := s.Store.GetDashboardTodo(r.Context(), taskTypeID); err == nil && todoDef != nil && todoDef.Action == "fill_allergens" {
			httpErrorLog(w, r, "Task with fill_allergens action must be finalized through the allergens editor", http.StatusBadRequest, nil)
			return
		}
	}

	// Rule: It should only be possible to mark tasks as done for a day if today is the day
	if dateParam != todayStr {
		httpErrorLog(w, r, "Tasks can only be marked as done for the current day", http.StatusBadRequest, nil)
		return
	}

	u := auth.GetActualUser(r.Context())
	if u == nil {
		httpErrorLog(w, r, "Unauthorized", http.StatusUnauthorized, nil)
		return
	}
	effUser := auth.GetUser(r.Context())
	if effUser == nil {
		effUser = u
	}
	if !effUser.IsKiosk {
		if s.Store == nil {
			httpErrorLog(w, r, "Forbidden: tasks can only be modified when you have cooking duty today", http.StatusForbidden, nil)
			return
		}
		scope := s.Store.ResolveUserEventScope(r.Context(), effUser)
		if !s.Store.HasUserCookingDutyOnDate(r.Context(), targetDate, scope.ParentID, scope.EmployeeID) {
			httpErrorLog(w, r, "Forbidden: tasks can only be modified when you have cooking duty today", http.StatusForbidden, nil)
			return
		}
	}
	actor := models.ActorFromUser(u)

	completed, err := s.Store.CompleteTask(r.Context(), targetDate, taskTypeID, actor)
	if err != nil {
		httpErrorLog(w, r, "Failed to complete task", http.StatusInternalServerError, err)
		return
	}

	if s.Hub != nil {
		s.Hub.Broadcast(WSMessage{
			Type:    "DASHBOARD_TASKS_UPDATED",
			Payload: map[string]string{"date": dateParam, "task_type_id": taskTypeID},
		})
		s.Hub.Broadcast(WSMessage{
			Type:    "DAILY_BRIEF_INVALIDATE",
			Payload: map[string]string{"date": dateParam},
		})
	}

	jsonResponse(w, completed)
}

func (s *Server) HandleUncompleteTask(w http.ResponseWriter, r *http.Request) {
	taskTypeID := strings.TrimSpace(chi.URLParam(r, "taskTypeId"))
	if unescaped, err := url.PathUnescape(taskTypeID); err == nil && unescaped != "" {
		taskTypeID = unescaped
	}
	if taskTypeID == "" {
		httpErrorLog(w, r, "taskTypeId is required", http.StatusBadRequest, nil)
		return
	}

	dateParam := strings.TrimSpace(r.URL.Query().Get("date"))
	if dateParam == "" && r.Body != nil {
		var req UpdateTaskCompletionRequest
		_ = json.NewDecoder(r.Body).Decode(&req)
		dateParam = strings.TrimSpace(req.Date)
	}

	loc, err := time.LoadLocation("Europe/Berlin")
	var now time.Time
	if err == nil {
		now = time.Now().In(loc)
	} else {
		now = time.Now()
	}
	todayStr := now.Format("2006-01-02")

	if dateParam == "" {
		dateParam = todayStr
	}

	targetDate, err := time.Parse("2006-01-02", dateParam)
	if err != nil {
		httpErrorLog(w, r, "Invalid date format, expected YYYY-MM-DD", http.StatusBadRequest, err)
		return
	}

	if taskTypeID == "enter_allergens" || taskTypeID == "allergene_eintragen" {
		httpErrorLog(w, r, "Allergens task cannot be uncompleted directly", http.StatusBadRequest, nil)
		return
	}
	if s.Store != nil {
		if todoDef, err := s.Store.GetDashboardTodo(r.Context(), taskTypeID); err == nil && todoDef != nil && todoDef.Action == "fill_allergens" {
			httpErrorLog(w, r, "Allergens task cannot be uncompleted directly", http.StatusBadRequest, nil)
			return
		}
	}

	if dateParam != todayStr {
		httpErrorLog(w, r, "Tasks can only be modified for the current day", http.StatusBadRequest, nil)
		return
	}

	u := auth.GetActualUser(r.Context())
	if u == nil {
		httpErrorLog(w, r, "Unauthorized", http.StatusUnauthorized, nil)
		return
	}
	effUser := auth.GetUser(r.Context())
	if effUser == nil {
		effUser = u
	}
	if !effUser.IsKiosk {
		if s.Store == nil {
			httpErrorLog(w, r, "Forbidden: tasks can only be modified when you have cooking duty today", http.StatusForbidden, nil)
			return
		}
		scope := s.Store.ResolveUserEventScope(r.Context(), effUser)
		if !s.Store.HasUserCookingDutyOnDate(r.Context(), targetDate, scope.ParentID, scope.EmployeeID) {
			httpErrorLog(w, r, "Forbidden: tasks can only be modified when you have cooking duty today", http.StatusForbidden, nil)
			return
		}
	}

	if err := s.Store.UncompleteTask(r.Context(), targetDate, taskTypeID); err != nil {
		httpErrorLog(w, r, "Failed to uncomplete task", http.StatusInternalServerError, err)
		return
	}

	if s.Hub != nil {
		s.Hub.Broadcast(WSMessage{
			Type:    "DASHBOARD_TASKS_UPDATED",
			Payload: map[string]string{"date": dateParam, "task_type_id": taskTypeID},
		})
		s.Hub.Broadcast(WSMessage{
			Type:    "DAILY_BRIEF_INVALIDATE",
			Payload: map[string]string{"date": dateParam},
		})
	}

	jsonResponse(w, map[string]string{"status": "ok", "task_type_id": taskTypeID, "date": dateParam})
}

func (s *Server) HandleCreateFeedback(w http.ResponseWriter, r *http.Request) {
	var req models.CreateFeedbackRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpErrorLog(w, r, "Invalid request body", http.StatusBadRequest, err)
		return
	}

	req.FeedbackType = strings.TrimSpace(req.FeedbackType)
	req.Description = strings.TrimSpace(req.Description)
	req.ContactName = strings.TrimSpace(req.ContactName)

	if req.FeedbackType == "" {
		httpErrorLog(w, r, "feedback_type is required", http.StatusBadRequest, nil)
		return
	}
	if req.Description == "" {
		httpErrorLog(w, r, "description is required", http.StatusBadRequest, nil)
		return
	}

	var actor models.MealAllergenActor
	u := auth.GetActualUser(r.Context())
	if u != nil {
		actor = models.ActorFromUser(u)
	} else {
		actor = models.MealAllergenActor{
			Email:   "kiosk@internal",
			IsKiosk: true,
		}
	}

	fb, err := s.Store.CreateFeedback(r.Context(), req.FeedbackType, req.Description, req.ContactName, actor)
	if err != nil {
		httpErrorLog(w, r, "Failed to create feedback", http.StatusInternalServerError, err)
		return
	}

	w.WriteHeader(http.StatusCreated)
	jsonResponse(w, fb)
}

func (s *Server) HandleListFeedback(w http.ResponseWriter, r *http.Request) {
	limit := 50
	if l := r.URL.Query().Get("limit"); l != "" {
		if parsed, err := strconv.Atoi(l); err == nil && parsed > 0 {
			limit = parsed
		}
	}

	list, err := s.Store.ListFeedback(r.Context(), limit)
	if err != nil {
		httpErrorLog(w, r, "Failed to list feedback", http.StatusInternalServerError, err)
		return
	}
	jsonResponse(w, list)
}


type IssueKioskCertRequest struct {
	DeviceName string `json:"device_name"`
	Password   string `json:"password"`
	Days       int    `json:"days"`
}

func (s *Server) HandleGetKioskCertStatus(w http.ResponseWriter, r *http.Request) {
	hasCA := s.KioskGenerator != nil && s.KioskGenerator.HasCA()
	jsonResponse(w, map[string]interface{}{
		"ca_initialized": hasCA,
	})
}

func (s *Server) HandleIssueKioskCert(w http.ResponseWriter, r *http.Request) {
	if s.KioskGenerator == nil || !s.KioskGenerator.HasCA() {
		httpErrorLog(w, r, "Kiosk CA is not configured or certificates not found on server", http.StatusServiceUnavailable, nil)
		return
	}

	var req IssueKioskCertRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpErrorLog(w, r, "Invalid request body", http.StatusBadRequest, err)
		return
	}

	req.DeviceName = strings.TrimSpace(req.DeviceName)
	if req.DeviceName == "" {
		httpErrorLog(w, r, "device_name is required", http.StatusBadRequest, nil)
		return
	}
	if req.Days <= 0 {
		req.Days = 5475
	}

	p12Bytes, err := s.KioskGenerator.IssueKioskCert(req.DeviceName, req.Password, req.Days)
	if err != nil {
		httpErrorLog(w, r, "Failed to issue kiosk certificate", http.StatusInternalServerError, err)
		return
	}

	user := auth.GetUser(r.Context())
	actorEmail := "unknown"
	if user != nil {
		actorEmail = user.Email
	}
	log.Printf("[AUDIT] Kiosk certificate issued for device %q by %q (validity: %d days)", req.DeviceName, actorEmail, req.Days)

	filename := fmt.Sprintf("%s.p12", req.DeviceName)
	w.Header().Set("Content-Type", "application/x-pkcs12")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", filename))
	w.Header().Set("Content-Length", strconv.Itoa(len(p12Bytes)))
	w.WriteHeader(http.StatusOK)
	w.Write(p12Bytes)
}

func (s *Server) HandleListEmployees(w http.ResponseWriter, r *http.Request) {
	employees, err := s.Store.ListEmployees(r.Context())
	if err != nil {
		httpErrorLog(w, r, "Failed to list employees", http.StatusInternalServerError, err)
		return
	}
	if employees == nil {
		employees = []models.Employee{}
	}

	user := auth.GetUser(r.Context())
	canViewEmployees := user != nil && user.HasPermission("employees.all.read")
	canViewAllergies := user != nil && user.HasPermission("allergies.employees.read")

	var allergiesCipher *crypto.CachedCipherContext
	if canViewAllergies {
		allergiesCipher = s.getAllergiesCipher()
	}

	for i := range employees {
		if !canViewEmployees {
			employees[i].Nicknames = nil
		}
		if canViewAllergies && len(employees[i].AllergiesProtected) > 0 && allergiesCipher != nil {
			if plainJSON, err := allergiesCipher.Decrypt(r.Context(), employees[i].AllergiesProtected); err == nil && len(plainJSON) > 0 {
				if items, err := models.DecodeAllergiesPayloadItems(plainJSON); err == nil {
					employees[i].AllergiesItems = items
					allergies := make([]string, 0, len(items))
					for _, it := range items {
						allergies = append(allergies, it.Name)
					}
					employees[i].Allergies = allergies
				} else {
					log.Printf("[WARN] Failed to decode decrypted allergies for employee %s: %v\n", employees[i].ID, err)
				}
			} else if err != nil {
				log.Printf("[WARN] Failed to decrypt allergies for employee %s: %v\n", employees[i].ID, err)
			}
		}
		employees[i].AllergiesProtected = nil
	}

	jsonResponse(w, employees)
}

func (s *Server) HandleCreateEmployee(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	var emp models.Employee
	if err := json.NewDecoder(r.Body).Decode(&emp); err != nil {
		httpErrorLog(w, r, "Invalid request body JSON", http.StatusBadRequest, err)
		return
	}

	var sanitizedAllergies []string
	if emp.Allergies != nil {
		sanitizedAllergies = models.SanitizeAllergiesList(emp.Allergies)
		if len(sanitizedAllergies) > 0 {
			if user == nil || !user.HasPermission("allergies.employees.write") {
				httpErrorLog(w, r, "Forbidden: allergies.employees.write permission required", http.StatusForbidden, nil)
				return
			}
			allergiesCipher := s.getAllergiesCipher()
			if allergiesCipher == nil {
				httpErrorLog(w, r, "Allergies KMS provider is not configured", http.StatusServiceUnavailable, nil)
				return
			}
			rawJSON, err := models.EncodeAllergiesPayload(sanitizedAllergies)
			if err != nil {
				httpErrorLog(w, r, "Failed to marshal allergies payload JSON", http.StatusBadRequest, err)
				return
			}
			blob, err := allergiesCipher.Encrypt(r.Context(), rawJSON)
			if err != nil {
				httpErrorLog(w, r, "Failed to encrypt employee allergies", http.StatusInternalServerError, err)
				return
			}
			emp.AllergiesProtected = blob
			emp.AllergiesUpdated = true
		}
	}

	created, err := s.Store.CreateEmployee(r.Context(), user.ID, emp, getActorEmail(r))
	if err != nil {
		httpErrorLog(w, r, err.Error(), http.StatusBadRequest, err)
		return
	}

	created.AllergiesProtected = nil
	created.AllergiesUpdated = false
	if user != nil && user.HasPermission("allergies.employees.read") && len(sanitizedAllergies) > 0 {
		created.Allergies = sanitizedAllergies
	} else {
		created.Allergies = nil
	}

	if s.Hub != nil {
		s.Hub.Broadcast(WSMessage{
			Type:    "EMPLOYEE_CREATED",
			Payload: map[string]string{"id": created.ID.String()},
		})
	}

	w.WriteHeader(http.StatusCreated)
	jsonResponse(w, created)
}

func (s *Server) HandleUpdateEmployee(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	empID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid employee ID in URL", http.StatusBadRequest, err)
		return
	}

	var emp models.Employee
	if err := json.NewDecoder(r.Body).Decode(&emp); err != nil {
		httpErrorLog(w, r, "Invalid request body JSON", http.StatusBadRequest, err)
		return
	}
	emp.ID = empID

	existingEmp, err := s.Store.GetEmployeeByID(r.Context(), empID)
	if err != nil {
		if strings.Contains(err.Error(), "not found") || errors.Is(err, pgx.ErrNoRows) {
			httpErrorLog(w, r, "employee not found", http.StatusNotFound, err)
			return
		}
		httpErrorLog(w, r, "Failed to load employee", http.StatusInternalServerError, err)
		return
	}

	hasEmployeesWrite := user != nil && user.HasPermission("employees.all.write")
	if !hasEmployeesWrite {
		if (emp.FirstName != "" && emp.FirstName != existingEmp.FirstName) ||
			(emp.LastName != "" && emp.LastName != existingEmp.LastName) ||
			(emp.EmployeeType != "" && emp.EmployeeType != existingEmp.EmployeeType) ||
			(emp.Address != "" && emp.Address != existingEmp.Address) ||
			(emp.Nicknames != nil && !models.NicknamesEqual(models.SanitizeNicknames(emp.Nicknames), existingEmp.Nicknames)) {
			httpErrorLog(w, r, "Forbidden: employees.all.write permission required", http.StatusForbidden, nil)
			return
		}
		emp.FirstName = existingEmp.FirstName
		emp.Nicknames = existingEmp.Nicknames
		emp.LastName = existingEmp.LastName
		emp.EmployeeType = existingEmp.EmployeeType
		emp.Emails = existingEmp.Emails
		emp.Phones = existingEmp.Phones
		emp.Address = existingEmp.Address
		emp.IsKinderschutzbeauftragter = existingEmp.IsKinderschutzbeauftragter
	}

	var existingItems []models.AllergyItem
	if len(existingEmp.AllergiesProtected) > 0 {
		if allergiesCipher := s.getAllergiesCipher(); allergiesCipher != nil {
			if plainJSON, err := allergiesCipher.Decrypt(r.Context(), existingEmp.AllergiesProtected); err == nil && len(plainJSON) > 0 {
				existingItems, _ = models.DecodeAllergiesPayloadItems(plainJSON)
			}
		}
	}

	finalAllergies := make([]string, 0, len(existingItems))
	for _, it := range existingItems {
		finalAllergies = append(finalAllergies, it.Name)
	}

	if emp.Allergies != nil || len(emp.AllergiesItems) > 0 {
		var inputItems []models.AllergyItem
		if len(emp.AllergiesItems) > 0 {
			inputItems = emp.AllergiesItems
		} else {
			for _, s := range emp.Allergies {
				inputItems = append(inputItems, models.AllergyItem{Name: s})
			}
		}
		sanitizedItems, _ := sanitizeAndEnforceDietaryExclusivity(inputItems)
		allergiesChanged := !models.AllergyItemsEqual(sanitizedItems, existingItems)
		if allergiesChanged || !hasEmployeesWrite {
			if user == nil || !user.HasPermission("allergies.employees.write") {
				httpErrorLog(w, r, "Forbidden: allergies.employees.write permission required", http.StatusForbidden, nil)
				return
			}
		}
		if allergiesChanged {
			if len(sanitizedItems) == 0 {
				emp.ClearAllergies = true
				emp.AllergiesUpdated = true
			} else {
				allergiesCipher := s.getAllergiesCipher()
				if allergiesCipher == nil {
					httpErrorLog(w, r, "Allergies KMS provider is not configured", http.StatusServiceUnavailable, nil)
					return
				}
				rawJSON, err := models.EncodeAllergiesPayloadItems(sanitizedItems)
				if err != nil {
					httpErrorLog(w, r, "Failed to marshal allergies payload JSON", http.StatusBadRequest, err)
					return
				}
				blob, err := allergiesCipher.Encrypt(r.Context(), rawJSON)
				if err != nil {
					httpErrorLog(w, r, "Failed to encrypt employee allergies", http.StatusInternalServerError, err)
					return
				}
				emp.AllergiesProtected = blob
				emp.AllergiesUpdated = true
			}
		}
		finalAllergies = make([]string, 0, len(sanitizedItems))
		for _, it := range sanitizedItems {
			finalAllergies = append(finalAllergies, it.Name)
		}
	} else if !hasEmployeesWrite {
		httpErrorLog(w, r, "Forbidden: employees.all.write permission required", http.StatusForbidden, nil)
		return
	}

	updated, err := s.Store.UpdateEmployee(r.Context(), user.ID, emp, getActorEmail(r))
	if err != nil {
		if strings.Contains(err.Error(), "not found") {
			httpErrorLog(w, r, err.Error(), http.StatusNotFound, err)
			return
		}
		httpErrorLog(w, r, err.Error(), http.StatusBadRequest, err)
		return
	}

	updated.AllergiesProtected = nil
	updated.AllergiesUpdated = false
	if user == nil || !user.HasPermission("employees.all.read") {
		updated.Nicknames = nil
	}
	if user != nil && user.HasPermission("allergies.employees.read") && len(finalAllergies) > 0 {
		updated.Allergies = finalAllergies
	} else {
		updated.Allergies = nil
	}

	if s.Hub != nil {
		s.Hub.Broadcast(WSMessage{
			Type:    "EMPLOYEE_UPDATED",
			Payload: map[string]string{"id": updated.ID.String()},
		})
	}

	jsonResponse(w, updated)
}

type AllergySummaryItem struct {
	Name     string `json:"name"`
	Count    int    `json:"count"`
	Category string `json:"category,omitempty"` // "ernaehrung", "lebensmittel", "andere"
	IsFood   bool   `json:"is_food"`
}

type GroupAllergiesSummary struct {
	GroupID       int                  `json:"group_id"`
	GroupName     string               `json:"group_name"`
	Allergies     []string             `json:"allergies"`
	FoodAllergies []string             `json:"food_allergies,omitempty"`
	Items         []AllergySummaryItem `json:"items"`
	Counts        map[string]int       `json:"counts,omitempty"`
}

type AllergiesSummaryResponse struct {
	Date           string                        `json:"date"`
	Groups         []GroupAllergiesSummary       `json:"groups"`
	Employees      []string                      `json:"employees"`
	FoodEmployees  []string                      `json:"food_employees,omitempty"`
	EmployeeItems  []AllergySummaryItem          `json:"employee_items"`
	EmployeeCounts map[string]int                `json:"employee_counts,omitempty"`
	MealComponents []models.MealAllergenComponent `json:"meal_components"`
}

func buildAllergySummary(personItemLists [][]models.AllergyItem) ([]AllergySummaryItem, map[string]int, []string, []string) {
	type entryData struct {
		displayName string
		category    string
		count       int
	}

	countsMap := make(map[string]*entryData)

	for _, personItems := range personItemLists {
		seenForPerson := make(map[string]bool)
		for _, it := range personItems {
			name := strings.TrimSpace(it.Name)
			if name == "" {
				continue
			}
			cat := strings.TrimSpace(it.Category)
			if models.IsDietaryPreference(name) || cat == "ernaehrung" {
				cat = "ernaehrung"
				normName := strings.ToLower(name)
				if normName == "vegetarisch" || normName == "vegetarian" {
					name = "Vegetarisch"
				} else if normName == "vegan" {
					name = "Vegan"
				}
			} else if cat == "lebensmittel" || models.IsKnownFoodAllergen(name) {
				cat = "lebensmittel"
			} else if cat == "" {
				cat = "andere"
			}

			key := strings.ToLower(name)
			if seenForPerson[key] {
				continue
			}
			seenForPerson[key] = true

			if existing, ok := countsMap[key]; ok {
				existing.count++
				if existing.category == "andere" && cat != "andere" {
					existing.category = cat
				}
			} else {
				countsMap[key] = &entryData{
					displayName: name,
					category:    cat,
					count:       1,
				}
			}
		}
	}

	items := make([]AllergySummaryItem, 0, len(countsMap))
	countsResult := make(map[string]int, len(countsMap))
	allNames := make([]string, 0, len(countsMap))
	foodNames := make([]string, 0, len(countsMap))

	for _, data := range countsMap {
		isFood := data.category == "lebensmittel" || models.IsKnownFoodAllergen(data.displayName)
		items = append(items, AllergySummaryItem{
			Name:     data.displayName,
			Count:    data.count,
			Category: data.category,
			IsFood:   isFood,
		})
		countsResult[data.displayName] = data.count
		allNames = append(allNames, data.displayName)
		if isFood {
			foodNames = append(foodNames, data.displayName)
		}
	}

	getCatPriority := func(c string) int {
		switch c {
		case "ernaehrung":
			return 0
		case "lebensmittel":
			return 1
		default:
			return 2
		}
	}

	sort.Slice(items, func(i, j int) bool {
		pi, pj := getCatPriority(items[i].Category), getCatPriority(items[j].Category)
		if pi != pj {
			return pi < pj
		}
		if items[i].Count != items[j].Count {
			return items[i].Count > items[j].Count
		}
		return strings.ToLower(items[i].Name) < strings.ToLower(items[j].Name)
	})

	sort.Slice(allNames, func(i, j int) bool {
		return strings.ToLower(allNames[i]) < strings.ToLower(allNames[j])
	})
	sort.Slice(foodNames, func(i, j int) bool {
		return strings.ToLower(foodNames[i]) < strings.ToLower(foodNames[j])
	})

	return items, countsResult, allNames, foodNames
}

func deduplicateAndSortAllergies(lists ...[]string) []string {
	seen := make(map[string]string)
	for _, list := range lists {
		for _, item := range list {
			trimmed := strings.TrimSpace(item)
			if trimmed == "" {
				continue
			}
			lower := strings.ToLower(trimmed)
			if _, exists := seen[lower]; !exists {
				seen[lower] = trimmed
			}
		}
	}
	result := make([]string, 0, len(seen))
	for _, val := range seen {
		result = append(result, val)
	}
	sort.Slice(result, func(i, j int) bool {
		li, lj := strings.ToLower(result[i]), strings.ToLower(result[j])
		if li != lj {
			return li < lj
		}
		return result[i] < result[j]
	})
	return result
}

func (s *Server) HandleGetAllergiesSummary(w http.ResponseWriter, r *http.Request) {
	dateParam := strings.TrimSpace(r.URL.Query().Get("date"))
	var targetDate time.Time
	if dateParam == "" {
		loc, err := time.LoadLocation("Europe/Berlin")
		var now time.Time
		if err == nil {
			now = time.Now().In(loc)
		} else {
			now = time.Now()
		}
		targetDate = time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	} else {
		parsed, err := time.Parse("2006-01-02", dateParam)
		if err != nil {
			httpErrorLog(w, r, "Invalid date format, expected YYYY-MM-DD", http.StatusBadRequest, err)
			return
		}
		targetDate = time.Date(parsed.Year(), parsed.Month(), parsed.Day(), 0, 0, 0, 0, time.UTC)
	}

	families, err := s.Store.ListFamilies(r.Context())
	if err != nil {
		httpErrorLog(w, r, "Failed to list families for allergies summary", http.StatusInternalServerError, err)
		return
	}

	employees, err := s.Store.ListEmployees(r.Context())
	if err != nil {
		httpErrorLog(w, r, "Failed to list employees for allergies summary", http.StatusInternalServerError, err)
		return
	}

	allergiesCipher := s.getAllergiesCipher()

	groupItemLists := map[int][][]models.AllergyItem{
		1: {},
		2: {},
		3: {},
	}
	var empItemLists [][]models.AllergyItem

	if allergiesCipher != nil {
		for _, fam := range families {
			for _, c := range fam.Children {
				if len(c.AllergiesProtected) == 0 {
					continue
				}
				currGrp, _, isFormer := computeChildOverviewGroupStatus(c.GroupChanges, targetDate)
				if isFormer || currGrp == nil || *currGrp < 1 || *currGrp > 3 {
					continue
				}
				if plainJSON, err := allergiesCipher.Decrypt(r.Context(), c.AllergiesProtected); err == nil && len(plainJSON) > 0 {
					if decodedItems, err := models.DecodeAllergiesPayloadItems(plainJSON); err == nil && len(decodedItems) > 0 {
						groupItemLists[*currGrp] = append(groupItemLists[*currGrp], decodedItems)
					}
				}
			}
		}

		for _, emp := range employees {
			if len(emp.AllergiesProtected) == 0 {
				continue
			}
			if plainJSON, err := allergiesCipher.Decrypt(r.Context(), emp.AllergiesProtected); err == nil && len(plainJSON) > 0 {
				if decodedItems, err := models.DecodeAllergiesPayloadItems(plainJSON); err == nil && len(decodedItems) > 0 {
					empItemLists = append(empItemLists, decodedItems)
				}
			}
		}
	}

	mealDay, err := s.Store.GetMealAllergenDay(r.Context(), targetDate)
	mealComponents := make([]models.MealAllergenComponent, 0)
	if err == nil && mealDay != nil && mealDay.HasAllergenRecord && len(mealDay.MealComponents) > 0 {
		for _, comp := range mealDay.MealComponents {
			mealComponents = append(mealComponents, models.MealAllergenComponent{
				Name:      comp.Name,
				Allergens: comp.Allergens,
			})
		}
	}

	grp1Items, grp1Counts, grp1Allergies, grp1FoodAllergies := buildAllergySummary(groupItemLists[1])
	grp2Items, grp2Counts, grp2Allergies, grp2FoodAllergies := buildAllergySummary(groupItemLists[2])
	grp3Items, grp3Counts, grp3Allergies, grp3FoodAllergies := buildAllergySummary(groupItemLists[3])
	empItems, empCounts, empAllergies, empFoodAllergies := buildAllergySummary(empItemLists)

	resp := AllergiesSummaryResponse{
		Date: targetDate.Format("2006-01-02"),
		Groups: []GroupAllergiesSummary{
			{
				GroupID:       1,
				GroupName:     "Kleine Gruppe",
				Allergies:     grp1Allergies,
				FoodAllergies: grp1FoodAllergies,
				Items:         grp1Items,
				Counts:        grp1Counts,
			},
			{
				GroupID:       2,
				GroupName:     "Große Gruppe",
				Allergies:     grp2Allergies,
				FoodAllergies: grp2FoodAllergies,
				Items:         grp2Items,
				Counts:        grp2Counts,
			},
			{
				GroupID:       3,
				GroupName:     "Hort",
				Allergies:     grp3Allergies,
				FoodAllergies: grp3FoodAllergies,
				Items:         grp3Items,
				Counts:        grp3Counts,
			},
		},
		Employees:      empAllergies,
		FoodEmployees:  empFoodAllergies,
		EmployeeItems:  empItems,
		EmployeeCounts: empCounts,
		MealComponents: mealComponents,
	}

	jsonResponse(w, resp)
}

func (s *Server) HandleDeleteEmployee(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	empID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid employee ID in URL", http.StatusBadRequest, err)
		return
	}

	if err := s.Store.DeleteEmployee(r.Context(), user.ID, empID, getActorEmail(r)); err != nil {
		if strings.Contains(err.Error(), "not found") {
			httpErrorLog(w, r, err.Error(), http.StatusNotFound, err)
			return
		}
		httpErrorLog(w, r, "Failed to delete employee", http.StatusInternalServerError, err)
		return
	}

	if s.Hub != nil {
		s.Hub.Broadcast(WSMessage{
			Type:    "EMPLOYEE_DELETED",
			Payload: map[string]string{"id": empID.String()},
		})
	}

	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) HandleTestReset(w http.ResponseWriter, r *http.Request) {
	if s.Authenticator == nil || !s.Authenticator.AllowMockAuth {
		httpErrorLog(w, r, "Test reset is only available when mock auth is enabled", http.StatusForbidden, nil)
		return
	}
	if err := s.Store.ResetTestData(r.Context()); err != nil {
		httpErrorLog(w, r, "Failed to reset test data", http.StatusInternalServerError, err)
		return
	}
	if s.Hub != nil {
		s.Hub.Broadcast(WSMessage{
			Type:    "DATA_REFRESH",
			Payload: map[string]string{"action": "reset"},
		})
	}
	jsonResponse(w, map[string]string{"status": "ok", "message": "Test data reset successfully"})
}

type SeedMealPlanEntry struct {
	Date                 string                      `json:"date"`
	CookName             string                      `json:"cook_name"`
	Cooks                models.MealAllergenCookList `json:"cooks,omitempty"`
	CookResolutionStatus string                      `json:"cook_resolution_status,omitempty"`
	MealComponents       []string                    `json:"meal_components"`
	FoodComponent1       string                      `json:"food_component_1"`
	FoodComponent2       string                      `json:"food_component_2"`
	FoodComponent3       string                      `json:"food_component_3"`
}

func (s *Server) HandleTestSeedMealPlan(w http.ResponseWriter, r *http.Request) {
	if s.Authenticator == nil || !s.Authenticator.AllowMockAuth {
		httpErrorLog(w, r, "Test seed meal plan is only available when mock auth is enabled", http.StatusForbidden, nil)
		return
	}

	bodyBytes, err := io.ReadAll(r.Body)
	if err != nil {
		httpErrorLog(w, r, "Failed to read request body", http.StatusBadRequest, err)
		return
	}

	var entries []SeedMealPlanEntry
	if err := json.Unmarshal(bodyBytes, &entries); err != nil {
		var single SeedMealPlanEntry
		if errSingle := json.Unmarshal(bodyBytes, &single); errSingle != nil {
			httpErrorLog(w, r, "Invalid JSON payload", http.StatusBadRequest, err)
			return
		}
		entries = []SeedMealPlanEntry{single}
	}

	for _, entry := range entries {
		if _, err := time.Parse("2006-01-02", entry.Date); err != nil {
			httpErrorLog(w, r, "Invalid date format, expected YYYY-MM-DD", http.StatusBadRequest, err)
			return
		}
		c1, c2, c3 := entry.FoodComponent1, entry.FoodComponent2, entry.FoodComponent3
		if len(entry.MealComponents) > 0 && c1 == "" && c2 == "" && c3 == "" {
			if len(entry.MealComponents) > 0 {
				c1 = entry.MealComponents[0]
			}
			if len(entry.MealComponents) > 1 {
				c2 = entry.MealComponents[1]
			}
			if len(entry.MealComponents) > 2 {
				c3 = entry.MealComponents[2]
			}
		}
		if err := s.Store.SeedTestMealPlanWithCooks(r.Context(), entry.Date, entry.CookName, entry.Cooks, entry.CookResolutionStatus, c1, c2, c3); err != nil {
			httpErrorLog(w, r, "Failed to seed meal plan", http.StatusInternalServerError, err)
			return
		}
	}

	jsonResponse(w, map[string]string{"status": "ok"})
}

func (s *Server) HandleTestSeedYellowBag(w http.ResponseWriter, r *http.Request) {
	if s.Authenticator == nil || !s.Authenticator.AllowMockAuth {
		httpErrorLog(w, r, "Test seed yellow bag is only available when mock auth is enabled", http.StatusForbidden, nil)
		return
	}
	var req struct {
		Dates []string `json:"dates"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpErrorLog(w, r, "Invalid request body", http.StatusBadRequest, err)
		return
	}
	if err := s.Store.SeedTestYellowBagDays(r.Context(), req.Dates); err != nil {
		httpErrorLog(w, r, "Failed to seed yellow bag days", http.StatusInternalServerError, err)
		return
	}
	jsonResponse(w, map[string]string{"status": "ok"})
}

func (s *Server) HandleListMealAllergenCooks(w http.ResponseWriter, r *http.Request) {
	cooks, err := s.Store.ListCookOptions(r.Context())
	if err != nil {
		httpErrorLog(w, r, "Failed to list cook options", http.StatusInternalServerError, err)
		return
	}
	jsonResponse(w, cooks)
}

func (s *Server) HandleListMealAllergens(w http.ResponseWriter, r *http.Request) {
	user, _ := r.Context().Value(auth.UserContextKey).(*models.UserWithPermissions)
	scope := s.Store.ResolveUserEventScope(r.Context(), user)
	if r.URL.Query().Get("all") == "true" {
		entries, err := s.Store.GetAllMealAllergenEntries(r.Context())
		if err != nil {
			httpErrorLog(w, r, "Failed to list all meal allergen entries", http.StatusInternalServerError, err)
			return
		}
		store.MarkMealAllergenDaysForUser(entries, scope.ParentID, scope.EmployeeID)
		jsonResponse(w, entries)
		return
	}

	startStr := strings.TrimSpace(r.URL.Query().Get("start_date"))
	endStr := strings.TrimSpace(r.URL.Query().Get("end_date"))

	var startDate, endDate time.Time
	if startStr == "" || endStr == "" {
		now := time.Now().UTC()
		startDate = time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC).AddDate(0, 0, -7)
		endDate = startDate.AddDate(0, 0, 42)
	} else {
		var err error
		startDate, err = time.Parse("2006-01-02", startStr)
		if err != nil {
			httpErrorLog(w, r, "Invalid start_date format, expected YYYY-MM-DD", http.StatusBadRequest, err)
			return
		}
		endDate, err = time.Parse("2006-01-02", endStr)
		if err != nil {
			httpErrorLog(w, r, "Invalid end_date format, expected YYYY-MM-DD", http.StatusBadRequest, err)
			return
		}
		if endDate.Before(startDate) {
			httpErrorLog(w, r, "end_date cannot be before start_date", http.StatusBadRequest, nil)
			return
		}
	}

	days, err := s.Store.GetMealAllergenDaysRange(r.Context(), startDate, endDate)
	if err != nil {
		httpErrorLog(w, r, "Failed to get meal allergen days", http.StatusInternalServerError, err)
		return
	}
	store.MarkMealAllergenDaysForUser(days, scope.ParentID, scope.EmployeeID)

	jsonResponse(w, days)
}

func (s *Server) HandleGetMealAllergenDay(w http.ResponseWriter, r *http.Request) {
	dateStr := strings.TrimSpace(chi.URLParam(r, "date"))
	targetDate, err := time.Parse("2006-01-02", dateStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid date format, expected YYYY-MM-DD", http.StatusBadRequest, err)
		return
	}

	day, err := s.Store.GetMealAllergenDay(r.Context(), targetDate)
	if err != nil {
		httpErrorLog(w, r, "Failed to get meal allergen day", http.StatusInternalServerError, err)
		return
	}
	if day != nil {
		user, _ := r.Context().Value(auth.UserContextKey).(*models.UserWithPermissions)
		scope := s.Store.ResolveUserEventScope(r.Context(), user)
		day.IsCurrentUserCooking = store.IsUserCookingOnMealAllergenDay(*day, scope.ParentID, scope.EmployeeID)
	}

	jsonResponse(w, day)
}

type UpsertMealAllergensRequest struct {
	Cooks          models.MealAllergenCookList      `json:"cooks,omitempty"`
	CookParentID   *uuid.UUID                       `json:"cook_parent_id"`
	CookEmployeeID *uuid.UUID                       `json:"cook_employee_id"`
	CookCustomName string                           `json:"cook_custom_name"`
	MealComponents models.MealAllergenComponentList `json:"meal_components"`
	Documentation  models.MealAllergenDocumentation `json:"documentation"`
	Status         *models.MealAllergenStatus       `json:"status,omitempty"`
}

func (s *Server) HandleUpsertMealAllergens(w http.ResponseWriter, r *http.Request) {
	dateStr := strings.TrimSpace(chi.URLParam(r, "date"))
	targetDate, err := time.Parse("2006-01-02", dateStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid date format, expected YYYY-MM-DD", http.StatusBadRequest, err)
		return
	}

	var req UpsertMealAllergensRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpErrorLog(w, r, "Invalid request body", http.StatusBadRequest, err)
		return
	}

	if len(req.Cooks) == 0 && req.CookParentID != nil && req.CookEmployeeID != nil {
		httpErrorLog(w, r, "Cannot specify both cook_parent_id and cook_employee_id", http.StatusBadRequest, nil)
		return
	}

	// Allow explicit "not_relevant" status; otherwise status is derived automatically from cook + components.
	var explicitStatus *models.MealAllergenStatus
	if req.Status != nil && *req.Status == models.MealAllergenStatusNotRelevant {
		explicitStatus = req.Status
	}

	actor := models.ActorFromUser(auth.GetActualUser(r.Context()))

	updated, err := s.Store.UpsertMealAllergensWithCooks(
		r.Context(),
		targetDate,
		req.Cooks,
		req.CookParentID,
		req.CookEmployeeID,
		req.CookCustomName,
		req.MealComponents,
		req.Documentation,
		explicitStatus,
		actor,
	)
	if err != nil {
		httpErrorLog(w, r, "Failed to save meal allergens", http.StatusInternalServerError, err)
		return
	}

	if s.Hub != nil {
		s.Hub.Broadcast(WSMessage{
			Type:    "MEAL_ALLERGENS_UPDATED",
			Payload: map[string]string{"date": dateStr},
		})
	}

	jsonResponse(w, updated)
}

func (s *Server) HandleFinalizeMealAllergens(w http.ResponseWriter, r *http.Request) {
	dateStr := strings.TrimSpace(chi.URLParam(r, "date"))
	targetDate, err := time.Parse("2006-01-02", dateStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid date format, expected YYYY-MM-DD", http.StatusBadRequest, err)
		return
	}

	actor := models.ActorFromUser(auth.GetActualUser(r.Context()))

	bodyBytes, _ := io.ReadAll(r.Body)
	if len(strings.TrimSpace(string(bodyBytes))) > 0 {
		var req UpsertMealAllergensRequest
		if err := json.Unmarshal(bodyBytes, &req); err != nil {
			httpErrorLog(w, r, "Invalid request body", http.StatusBadRequest, err)
			return
		}
		finalizedStatus := models.MealAllergenStatusFinalized
		updated, err := s.Store.UpsertMealAllergensWithCooks(
			r.Context(),
			targetDate,
			req.Cooks,
			req.CookParentID,
			req.CookEmployeeID,
			req.CookCustomName,
			req.MealComponents,
			req.Documentation,
			&finalizedStatus,
			actor,
		)
		if err != nil {
			httpErrorLog(w, r, "Failed to finalize meal allergens", http.StatusInternalServerError, err)
			return
		}
		if s.Hub != nil {
			s.Hub.Broadcast(WSMessage{
				Type:    "MEAL_ALLERGENS_UPDATED",
				Payload: map[string]string{"date": dateStr},
			})
		}
		jsonResponse(w, updated)
		return
	}

	updated, err := s.Store.FinalizeMealAllergens(r.Context(), targetDate, actor)
	if err != nil {
		httpErrorLog(w, r, "Failed to finalize meal allergens", http.StatusInternalServerError, err)
		return
	}

	if s.Hub != nil {
		s.Hub.Broadcast(WSMessage{
			Type:    "MEAL_ALLERGENS_UPDATED",
			Payload: map[string]string{"date": dateStr},
		})
	}

	jsonResponse(w, updated)
}

func (s *Server) HandleListMealAllergensHistory(w http.ResponseWriter, r *http.Request) {
	dateParam := strings.TrimSpace(r.URL.Query().Get("date"))
	if dateParam == "" {
		dateParam = strings.TrimSpace(r.URL.Query().Get("cooking_date"))
	}
	if dateParam != "" {
		if _, err := time.Parse("2006-01-02", dateParam); err != nil {
			httpErrorLog(w, r, "Invalid date format, expected YYYY-MM-DD", http.StatusBadRequest, err)
			return
		}
	}

	limit := 100
	if limitStr := strings.TrimSpace(r.URL.Query().Get("limit")); limitStr != "" {
		if parsed, err := strconv.Atoi(limitStr); err == nil && parsed > 0 {
			limit = parsed
		}
	}

	entries, err := s.Store.ListMealAllergensHistory(r.Context(), dateParam, limit)
	if err != nil {
		httpErrorLog(w, r, "Failed to list meal allergens history", http.StatusInternalServerError, err)
		return
	}

	jsonResponse(w, entries)
}

func slicesEqualPerms(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	counts := make(map[string]int)
	for _, x := range a {
		counts[x]++
	}
	for _, x := range b {
		counts[x]--
		if counts[x] < 0 {
			return false
		}
	}
	return true
}

func (s *Server) HandleListJobs(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	jobs, err := s.Store.ListJobs(r.Context())
	if err != nil {
		httpErrorLog(w, r, "Failed to list jobs", http.StatusInternalServerError, err)
		return
	}
	if jobs == nil {
		jobs = []models.JobWithAssignees{}
	}
	if user == nil || !user.HasPermission("job.role_assignment.read") {
		for i := range jobs {
			jobs[i].Roles = []string{}
		}
	}
	jsonResponse(w, jobs)
}

func (s *Server) HandleCreateJob(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	var job models.Job
	if err := json.NewDecoder(r.Body).Decode(&job); err != nil {
		httpErrorLog(w, r, "Invalid request body", http.StatusBadRequest, err)
		return
	}
	if job.SollPersons < 0 {
		job.SollPersons = 0
	}
	if strings.TrimSpace(job.Name) == "" {
		httpErrorLog(w, r, "Job name is required", http.StatusBadRequest, fmt.Errorf("job name is required"))
		return
	}
	if len(job.Roles) > 0 && (user == nil || !user.HasPermission("job.role_assignment.write")) {
		http.Error(w, "Forbidden: job.role_assignment.write required to assign job roles", http.StatusForbidden)
		return
	}

	created, err := s.Store.CreateJob(r.Context(), user.ID, job, getActorEmail(r))
	if err != nil {
		httpErrorLog(w, r, "Failed to create job", http.StatusInternalServerError, err)
		return
	}

	if s.Hub != nil {
		s.Hub.Broadcast(WSMessage{
			Type:    "JOB_CREATED",
			Payload: map[string]string{"id": created.ID.String()},
		})
	}

	w.WriteHeader(http.StatusCreated)
	jsonResponse(w, created)
}

func (s *Server) HandleUpdateJob(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	id, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid job ID", http.StatusBadRequest, err)
		return
	}

	bodyBytes, err := io.ReadAll(r.Body)
	if err != nil {
		httpErrorLog(w, r, "Invalid request body", http.StatusBadRequest, err)
		return
	}

	var job models.Job
	if err := json.Unmarshal(bodyBytes, &job); err != nil {
		httpErrorLog(w, r, "Invalid request body", http.StatusBadRequest, err)
		return
	}
	job.ID = id
	if strings.TrimSpace(job.Name) == "" {
		httpErrorLog(w, r, "Job name is required", http.StatusBadRequest, fmt.Errorf("job name is required"))
		return
	}

	var rawMap map[string]json.RawMessage
	_ = json.Unmarshal(bodyBytes, &rawMap)

	existingJob, err := s.Store.GetJobByID(r.Context(), id)
	if err != nil {
		httpErrorLog(w, r, "Failed to fetch existing job", http.StatusInternalServerError, err)
		return
	}
	if existingJob == nil {
		httpErrorLog(w, r, "Job not found", http.StatusNotFound, fmt.Errorf("job not found"))
		return
	}

	if _, hasSoll := rawMap["soll_persons"]; !hasSoll {
		job.SollPersons = existingJob.SollPersons
	}
	if job.SollPersons < 0 {
		job.SollPersons = 0
	}

	_, hasRoles := rawMap["roles"]
	if !hasRoles {
		job.Roles = existingJob.Roles
	} else if user == nil || !user.HasPermission("job.role_assignment.write") {
		if !user.HasPermission("job.role_assignment.read") {
			// User cannot read roles, so any empty/sanitized roles array should be ignored,
			// while non-empty roles must be rejected.
			if len(job.Roles) > 0 {
				http.Error(w, "Forbidden: job.role_assignment.write required to update roles", http.StatusForbidden)
				return
			}
			job.Roles = existingJob.Roles
		} else {
			if !slicesEqualPerms(existingJob.Roles, job.Roles) {
				http.Error(w, "Forbidden: job.role_assignment.write required to update roles", http.StatusForbidden)
				return
			}
			job.Roles = existingJob.Roles
		}
	}

	updated, err := s.Store.UpdateJob(r.Context(), user.ID, job, getActorEmail(r))
	if err != nil {
		httpErrorLog(w, r, "Failed to update job", http.StatusInternalServerError, err)
		return
	}

	if s.Hub != nil {
		s.Hub.Broadcast(WSMessage{
			Type:    "JOB_UPDATED",
			Payload: map[string]string{"id": updated.ID.String()},
		})
	}

	jsonResponse(w, updated)
}

func (s *Server) HandleDeleteJob(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	id, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid job ID", http.StatusBadRequest, err)
		return
	}

	err = s.Store.DeleteJob(r.Context(), user.ID, id, getActorEmail(r))
	if err != nil {
		if strings.Contains(err.Error(), "active associations") {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusBadRequest)
			_ = json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
			return
		}
		httpErrorLog(w, r, "Failed to delete job", http.StatusInternalServerError, err)
		return
	}

	if s.Hub != nil {
		s.Hub.Broadcast(WSMessage{
			Type:    "JOB_DELETED",
			Payload: map[string]string{"id": id.String()},
		})
	}

	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) HandleSetParentJobs(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	parentID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid parent ID", http.StatusBadRequest, err)
		return
	}

	var req struct {
		JobIDs []uuid.UUID `json:"job_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpErrorLog(w, r, "Invalid request body", http.StatusBadRequest, err)
		return
	}
	if req.JobIDs == nil {
		req.JobIDs = []uuid.UUID{}
	}

	err = s.Store.SetParentJobs(r.Context(), user.ID, parentID, req.JobIDs, getActorEmail(r))
	if err != nil {
		httpErrorLog(w, r, "Failed to set parent jobs", http.StatusInternalServerError, err)
		return
	}

	if s.Hub != nil {
		s.Hub.Broadcast(WSMessage{
			Type: "PARENT_JOBS_UPDATED",
			Payload: map[string]interface{}{
				"parent_id": parentID.String(),
			},
		})
	}

	jsonResponse(w, map[string]interface{}{
		"parent_id": parentID,
		"job_ids":   req.JobIDs,
	})
}

func (s *Server) HandleSetEmployeeJobs(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	employeeID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid employee ID", http.StatusBadRequest, err)
		return
	}

	var req struct {
		JobIDs []uuid.UUID `json:"job_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpErrorLog(w, r, "Invalid request body", http.StatusBadRequest, err)
		return
	}
	if req.JobIDs == nil {
		req.JobIDs = []uuid.UUID{}
	}

	err = s.Store.SetEmployeeJobs(r.Context(), user.ID, employeeID, req.JobIDs, getActorEmail(r))
	if err != nil {
		httpErrorLog(w, r, "Failed to set employee jobs", http.StatusInternalServerError, err)
		return
	}

	if s.Hub != nil {
		s.Hub.Broadcast(WSMessage{
			Type: "EMPLOYEE_JOBS_UPDATED",
			Payload: map[string]interface{}{
				"employee_id": employeeID.String(),
			},
		})
	}

	jsonResponse(w, map[string]interface{}{
		"employee_id": employeeID,
		"job_ids":     req.JobIDs,
	})
}

func (s *Server) HandleListJobPeople(w http.ResponseWriter, r *http.Request) {
	people, err := s.Store.ListJobPeopleOptions(r.Context())
	if err != nil {
		httpErrorLog(w, r, "Failed to list people for jobs", http.StatusInternalServerError, err)
		return
	}
	jsonResponse(w, people)
}

func (s *Server) HandleSetJobAssignees(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	jobID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid job ID", http.StatusBadRequest, err)
		return
	}

	var req struct {
		ParentIDs   []uuid.UUID `json:"parent_ids"`
		EmployeeIDs []uuid.UUID `json:"employee_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpErrorLog(w, r, "Invalid request body", http.StatusBadRequest, err)
		return
	}
	if req.ParentIDs == nil {
		req.ParentIDs = []uuid.UUID{}
	}
	if req.EmployeeIDs == nil {
		req.EmployeeIDs = []uuid.UUID{}
	}

	err = s.Store.SetJobAssignees(r.Context(), user.ID, jobID, req.ParentIDs, req.EmployeeIDs, getActorEmail(r))
	if err != nil {
		if strings.Contains(err.Error(), "not found") {
			httpErrorLog(w, r, "Job not found", http.StatusNotFound, err)
			return
		}
		httpErrorLog(w, r, "Failed to set job assignees", http.StatusInternalServerError, err)
		return
	}

	if s.Hub != nil {
		s.Hub.Broadcast(WSMessage{
			Type: "JOB_UPDATED",
			Payload: map[string]interface{}{
				"job_id": jobID.String(),
			},
		})
		s.Hub.Broadcast(WSMessage{
			Type: "PARENT_JOBS_UPDATED",
			Payload: map[string]interface{}{
				"job_id": jobID.String(),
			},
		})
		s.Hub.Broadcast(WSMessage{
			Type: "EMPLOYEE_JOBS_UPDATED",
			Payload: map[string]interface{}{
				"job_id": jobID.String(),
			},
		})
	}

	updatedJob, err := s.Store.GetJobByID(r.Context(), jobID)
	if err != nil || updatedJob == nil {
		jsonResponse(w, map[string]interface{}{
			"job_id":       jobID,
			"parent_ids":   req.ParentIDs,
			"employee_ids": req.EmployeeIDs,
		})
		return
	}

	jsonResponse(w, updatedJob)
}

func (s *Server) HandleSetJobRoles(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	jobID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid job ID", http.StatusBadRequest, err)
		return
	}

	var req struct {
		Roles []string `json:"roles"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpErrorLog(w, r, "Invalid request body", http.StatusBadRequest, err)
		return
	}
	if req.Roles == nil {
		req.Roles = []string{}
	}

	updated, err := s.Store.SetJobRoles(r.Context(), user.ID, jobID, req.Roles, getActorEmail(r))
	if err != nil {
		if strings.Contains(err.Error(), "not found") {
			httpErrorLog(w, r, "Job not found", http.StatusNotFound, err)
			return
		}
		httpErrorLog(w, r, "Failed to update job roles", http.StatusInternalServerError, err)
		return
	}

	if s.Hub != nil {
		s.Hub.Broadcast(WSMessage{
			Type: "JOB_UPDATED",
			Payload: map[string]interface{}{
				"job_id": jobID.String(),
			},
		})
	}

	jsonResponse(w, updated)
}

func (s *Server) HandleGetPermissions(w http.ResponseWriter, r *http.Request) {
	jsonResponse(w, map[string]interface{}{
		"permissions": models.AllKnownPermissions,
	})
}

func (s *Server) HandleGetVolunteerAbsenceSettings(w http.ResponseWriter, r *http.Request) {
	name, err := s.Store.GetBufdiName(r.Context())
	if err != nil {
		httpErrorLog(w, r, "Failed to get volunteer absence settings", http.StatusInternalServerError, err)
		return
	}
	jsonResponse(w, models.VolunteerAbsenceSettings{BufdiName: name})
}

func (s *Server) HandleUpdateVolunteerAbsenceSettings(w http.ResponseWriter, r *http.Request) {
	var payload models.VolunteerAbsenceSettings
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		httpErrorLog(w, r, "Invalid request body", http.StatusBadRequest, err)
		return
	}

	trimmed := strings.TrimSpace(payload.BufdiName)
	if trimmed == "" {
		trimmed = "BuFDI"
	}

	if err := s.Store.SetBufdiName(r.Context(), trimmed); err != nil {
		httpErrorLog(w, r, "Failed to update volunteer absence settings", http.StatusInternalServerError, err)
		return
	}

	if s.Hub != nil {
		s.Hub.Broadcast(WSMessage{
			Type:    "VOLUNTEER_ABSENCE_SETTINGS_UPDATED",
			Payload: map[string]string{"bufdi_name": trimmed},
		})
		s.Hub.Broadcast(WSMessage{
			Type:    "DAILY_BRIEF_INVALIDATE",
			Payload: map[string]string{},
		})
	}

	jsonResponse(w, models.VolunteerAbsenceSettings{BufdiName: trimmed})
}

func (s *Server) HandleListVolunteerAbsences(w http.ResponseWriter, r *http.Request) {
	absences, err := s.Store.ListVolunteerAbsences(r.Context())
	if err != nil {
		httpErrorLog(w, r, "Failed to list volunteer absences", http.StatusInternalServerError, err)
		return
	}
	jsonResponse(w, absences)
}

func (s *Server) HandleCreateVolunteerAbsence(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	var absence models.VolunteerAbsence
	if err := json.NewDecoder(r.Body).Decode(&absence); err != nil {
		httpErrorLog(w, r, "Invalid request body", http.StatusBadRequest, err)
		return
	}

	created, err := s.Store.CreateVolunteerAbsence(r.Context(), user.ID, absence, getActorEmail(r))
	if err != nil {
		if errors.Is(err, store.ErrAbsenceOverlap) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusConflict)
			_ = json.NewEncoder(w).Encode(map[string]string{"error": "Abwesenheit überschneidet sich mit einem bestehenden Eintrag."})
			return
		}
		if strings.Contains(err.Error(), "invalid") || strings.Contains(err.Error(), "must be") {
			httpErrorLog(w, r, err.Error(), http.StatusBadRequest, err)
			return
		}
		httpErrorLog(w, r, "Failed to create volunteer absence", http.StatusInternalServerError, err)
		return
	}

	if s.Hub != nil {
		s.Hub.Broadcast(WSMessage{
			Type:    "VOLUNTEER_ABSENCE_CREATED",
			Payload: map[string]string{"id": created.ID.String()},
		})
		s.Hub.Broadcast(WSMessage{
			Type:    "DAILY_BRIEF_INVALIDATE",
			Payload: map[string]string{},
		})
	}

	w.WriteHeader(http.StatusCreated)
	jsonResponse(w, created)
}

func (s *Server) HandleUpdateVolunteerAbsence(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	id, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid volunteer absence ID", http.StatusBadRequest, err)
		return
	}

	var absence models.VolunteerAbsence
	if err := json.NewDecoder(r.Body).Decode(&absence); err != nil {
		httpErrorLog(w, r, "Invalid request body", http.StatusBadRequest, err)
		return
	}
	absence.ID = id

	updated, err := s.Store.UpdateVolunteerAbsence(r.Context(), user.ID, absence, getActorEmail(r))
	if err != nil {
		if errors.Is(err, store.ErrAbsenceOverlap) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusConflict)
			_ = json.NewEncoder(w).Encode(map[string]string{"error": "Abwesenheit überschneidet sich mit einem bestehenden Eintrag."})
			return
		}
		if strings.Contains(err.Error(), "not found") {
			httpErrorLog(w, r, err.Error(), http.StatusNotFound, err)
			return
		}
		if strings.Contains(err.Error(), "invalid") || strings.Contains(err.Error(), "must be") {
			httpErrorLog(w, r, err.Error(), http.StatusBadRequest, err)
			return
		}
		httpErrorLog(w, r, "Failed to update volunteer absence", http.StatusInternalServerError, err)
		return
	}

	if s.Hub != nil {
		s.Hub.Broadcast(WSMessage{
			Type:    "VOLUNTEER_ABSENCE_UPDATED",
			Payload: map[string]string{"id": updated.ID.String()},
		})
		s.Hub.Broadcast(WSMessage{
			Type:    "DAILY_BRIEF_INVALIDATE",
			Payload: map[string]string{},
		})
	}

	jsonResponse(w, updated)
}

func (s *Server) HandleDeleteVolunteerAbsence(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	id, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid volunteer absence ID", http.StatusBadRequest, err)
		return
	}

	err = s.Store.DeleteVolunteerAbsence(r.Context(), user.ID, id, getActorEmail(r))
	if err != nil {
		if strings.Contains(err.Error(), "not found") {
			httpErrorLog(w, r, err.Error(), http.StatusNotFound, err)
			return
		}
		httpErrorLog(w, r, "Failed to delete volunteer absence", http.StatusInternalServerError, err)
		return
	}

	if s.Hub != nil {
		s.Hub.Broadcast(WSMessage{
			Type:    "VOLUNTEER_ABSENCE_DELETED",
			Payload: map[string]string{"id": id.String()},
		})
		s.Hub.Broadcast(WSMessage{
			Type:    "DAILY_BRIEF_INVALIDATE",
			Payload: map[string]string{},
		})
	}

	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) HandleListDashboardTodos(w http.ResponseWriter, r *http.Request) {
	todos, err := s.Store.ListDashboardTodos(r.Context())
	if err != nil {
		httpErrorLog(w, r, "Failed to list dashboard todos", http.StatusInternalServerError, err)
		return
	}
	jsonResponse(w, todos)
}

func (s *Server) HandleCreateDashboardTodo(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	var payload models.DashboardTodo
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		httpErrorLog(w, r, "Invalid request body", http.StatusBadRequest, err)
		return
	}

	var actorID uuid.UUID
	if user != nil {
		actorID = user.ID
	}
	created, err := s.Store.CreateDashboardTodo(r.Context(), actorID, getActorEmail(r), payload)
	if err != nil {
		if strings.Contains(err.Error(), "already exists") {
			httpErrorLog(w, r, err.Error(), http.StatusConflict, err)
			return
		}
		if strings.Contains(err.Error(), "required") || strings.Contains(err.Error(), "unsupported") {
			httpErrorLog(w, r, err.Error(), http.StatusBadRequest, err)
			return
		}
		httpErrorLog(w, r, "Failed to create dashboard todo", http.StatusInternalServerError, err)
		return
	}

	if s.Hub != nil {
		s.Hub.Broadcast(WSMessage{
			Type:    "DASHBOARD_TASKS_UPDATED",
			Payload: map[string]string{"id": created.ID},
		})
		s.Hub.Broadcast(WSMessage{
			Type:    "DAILY_BRIEF_INVALIDATE",
			Payload: map[string]string{},
		})
	}

	w.WriteHeader(http.StatusCreated)
	jsonResponse(w, created)
}

func (s *Server) HandleUpdateDashboardTodo(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := strings.TrimSpace(chi.URLParam(r, "id"))
	if unescaped, err := url.PathUnescape(idStr); err == nil && unescaped != "" {
		idStr = unescaped
	}
	if idStr == "" {
		httpErrorLog(w, r, "Missing dashboard todo ID", http.StatusBadRequest, nil)
		return
	}

	var payload models.DashboardTodo
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		httpErrorLog(w, r, "Invalid request body", http.StatusBadRequest, err)
		return
	}

	var actorID uuid.UUID
	if user != nil {
		actorID = user.ID
	}
	updated, err := s.Store.UpdateDashboardTodo(r.Context(), actorID, getActorEmail(r), idStr, payload)
	if err != nil {
		if strings.Contains(err.Error(), "not found") {
			httpErrorLog(w, r, err.Error(), http.StatusNotFound, err)
			return
		}
		if strings.Contains(err.Error(), "required") || strings.Contains(err.Error(), "unsupported") {
			httpErrorLog(w, r, err.Error(), http.StatusBadRequest, err)
			return
		}
		httpErrorLog(w, r, "Failed to update dashboard todo", http.StatusInternalServerError, err)
		return
	}

	if s.Hub != nil {
		s.Hub.Broadcast(WSMessage{
			Type:    "DASHBOARD_TASKS_UPDATED",
			Payload: map[string]string{"id": updated.ID},
		})
		s.Hub.Broadcast(WSMessage{
			Type:    "DAILY_BRIEF_INVALIDATE",
			Payload: map[string]string{},
		})
	}

	jsonResponse(w, updated)
}

func (s *Server) HandleDeleteDashboardTodo(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := strings.TrimSpace(chi.URLParam(r, "id"))
	if unescaped, err := url.PathUnescape(idStr); err == nil && unescaped != "" {
		idStr = unescaped
	}
	if idStr == "" {
		httpErrorLog(w, r, "Missing dashboard todo ID", http.StatusBadRequest, nil)
		return
	}

	var actorID uuid.UUID
	if user != nil {
		actorID = user.ID
	}
	err := s.Store.DeleteDashboardTodo(r.Context(), actorID, getActorEmail(r), idStr)
	if err != nil {
		if strings.Contains(err.Error(), "not found") {
			httpErrorLog(w, r, err.Error(), http.StatusNotFound, err)
			return
		}
		httpErrorLog(w, r, "Failed to delete dashboard todo", http.StatusInternalServerError, err)
		return
	}

	if s.Hub != nil {
		s.Hub.Broadcast(WSMessage{
			Type:    "DASHBOARD_TASKS_UPDATED",
			Payload: map[string]string{"id": idStr},
		})
		s.Hub.Broadcast(WSMessage{
			Type:    "DAILY_BRIEF_INVALIDATE",
			Payload: map[string]string{},
		})
	}

	w.WriteHeader(http.StatusNoContent)
}







