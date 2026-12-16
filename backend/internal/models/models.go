package models

import (
	"database/sql/driver"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
)

// User represents the database table entity for users.
type User struct {
	ID             uuid.UUID  `json:"id"`
	Email          string     `json:"email"`
	CanonicalEmail string     `json:"canonical_email"`
	Permissions    []string   `json:"permissions"` // direct custom permission overrides
	LastLogin      *time.Time `json:"last_login,omitempty"`
	CreatedAt      time.Time  `json:"created_at"`
	UpdatedAt      time.Time  `json:"updated_at"`
}

// UserWithPermissions represents a user with computed roles and effective permissions.
type UserWithPermissions struct {
	ID                   uuid.UUID             `json:"id"`
	Email                string                `json:"email"`
	FirstName            string                `json:"first_name,omitempty"`
	CanonicalEmail       string                `json:"canonical_email"`
	Roles                []string              `json:"roles"`
	Permissions          []string              `json:"permissions"`
	EffectivePermissions []string              `json:"effective_permissions"`
	FamilyID             *uuid.UUID            `json:"family_id,omitempty"`
	ParentID             *uuid.UUID            `json:"parent_id,omitempty"`
	EmployeeID           *uuid.UUID            `json:"employee_id,omitempty"`
	LastLogin            *time.Time            `json:"last_login,omitempty"`
	CreatedAt            time.Time             `json:"created_at"`
	UpdatedAt            time.Time             `json:"updated_at"`
	Simulation           *SimulationInfo       `json:"simulation,omitempty"`
	ActualUser           *UserWithPermissions  `json:"-"`
	IsKiosk              bool                  `json:"is_kiosk,omitempty"`
	KioskName            string                `json:"kiosk_name,omitempty"`
}

func (s *UserWithPermissions) HasPermission(perm string) bool {
	for _, p := range s.EffectivePermissions {
		if p == "*" || p == perm {
			return true
		}
		if (perm == "contacts.all.read" || perm == "families.all.restrictedread") && (p == "contacts.all.read" || p == "families.all.restrictedread" || p == "families.all.read" || p == "*") {
			return true
		}
		if perm == "fees.self.read" && (p == "fees.all.read" || p == "*") {
			return true
		}
		if perm == "memberships.self.read" && (p == "memberships.all.read" || p == "memberships.all.write" || p == "*") {
			return true
		}
		if perm == "memberships.all.read" && (p == "memberships.all.write" || p == "*") {
			return true
		}
		if perm == "employees.all.read" && (p == "employees.all.write" || p == "*") {
			return true
		}
		if perm == "allergies.children.read" && (p == "allergies.children.write" || p == "*") {
			return true
		}
		if perm == "allergies.employees.read" && (p == "allergies.employees.write" || p == "*") {
			return true
		}
		if perm == "meal_allergens.read" && (p == "meal_allergens.write" || p == "*") {
			return true
		}
		if perm == "jobs.all.read" && (p == "jobs.all.write" || p == "*") {
			return true
		}
		if perm == "job.role_assignment.read" && (p == "job.role_assignment.write" || p == "*") {
			return true
		}
		if perm == "volunteers.absences.read" && (p == "volunteers.absences.write" || p == "*") {
			return true
		}
		if perm == "events.all.read" && (p == "events.all.write" || p == "events.all.import" || p == "*") {
			return true
		}
		if (perm == "hygiene.all.read" || perm == "hygiene.all.write") && (p == "hygiene.infektionsschutz.management" || p == "*") {
			return true
		}
	}
	return false
}

func (s *UserWithPermissions) IsSelfFamily(familyID uuid.UUID) bool {
	return s.FamilyID != nil && *s.FamilyID == familyID
}

func (s *UserWithPermissions) EnsureImpliedPermissions() {
	hasFamiliesAll := false
	hasFeesAll := false
	hasMembershipsWrite := false
	hasMembershipsAll := false
	hasEmployeesWrite := false
	hasAllergiesChildrenWrite := false
	hasAllergiesEmployeesWrite := false
	hasMealAllergensWrite := false
	hasJobRoleAssignmentWrite := false
	hasVolunteerAbsencesWrite := false
	hasEventsWrite := false
	permSet := make(map[string]bool)
	for _, p := range s.EffectivePermissions {
		permSet[p] = true
		if p == "*" || p == "families.all.read" || p == "contacts.all.read" || p == "families.all.restrictedread" {
			hasFamiliesAll = true
		}
		if p == "*" || p == "fees.all.read" {
			hasFeesAll = true
		}
		if p == "*" || p == "memberships.all.write" {
			hasMembershipsWrite = true
		}
		if p == "*" || p == "memberships.all.read" {
			hasMembershipsAll = true
		}
		if p == "*" || p == "employees.all.write" {
			hasEmployeesWrite = true
		}
		if p == "*" || p == "allergies.children.write" {
			hasAllergiesChildrenWrite = true
		}
		if p == "*" || p == "allergies.employees.write" {
			hasAllergiesEmployeesWrite = true
		}
		if p == "*" || p == "meal_allergens.write" {
			hasMealAllergensWrite = true
		}
		if p == "*" || p == "job.role_assignment.write" {
			hasJobRoleAssignmentWrite = true
		}
		if p == "*" || p == "volunteers.absences.write" {
			hasVolunteerAbsencesWrite = true
		}
		if p == "*" || p == "events.all.write" || p == "events.all.import" {
			hasEventsWrite = true
		}
	}
	if hasFamiliesAll {
		permSet["contacts.all.read"] = true
		permSet["families.all.restrictedread"] = true
	}
	if hasFeesAll {
		permSet["fees.self.read"] = true
	}
	if hasMembershipsWrite {
		permSet["memberships.all.read"] = true
		hasMembershipsAll = true
	}
	if hasMembershipsAll {
		permSet["memberships.self.read"] = true
	}
	if hasEmployeesWrite {
		permSet["employees.all.read"] = true
	}
	if hasAllergiesChildrenWrite {
		permSet["allergies.children.read"] = true
	}
	if hasAllergiesEmployeesWrite {
		permSet["allergies.employees.read"] = true
	}
	if hasMealAllergensWrite {
		permSet["meal_allergens.read"] = true
	}
	if hasJobRoleAssignmentWrite {
		permSet["job.role_assignment.read"] = true
	}
	if hasVolunteerAbsencesWrite {
		permSet["volunteers.absences.read"] = true
	}
	if hasEventsWrite {
		permSet["events.all.read"] = true
	}
	s.EffectivePermissions = make([]string, 0, len(permSet))
	for p := range permSet {
		s.EffectivePermissions = append(s.EffectivePermissions, p)
	}
}

// RemovePermissions removes the specified permissions from EffectivePermissions.
func (s *UserWithPermissions) RemovePermissions(denied []string) {
	if len(denied) == 0 || len(s.EffectivePermissions) == 0 {
		return
	}
	denyMap := make(map[string]bool, len(denied))
	for _, d := range denied {
		denyMap[d] = true
	}
	filtered := make([]string, 0, len(s.EffectivePermissions))
	for _, p := range s.EffectivePermissions {
		if !denyMap[p] {
			filtered = append(filtered, p)
		}
	}
	s.EffectivePermissions = filtered
}

// CanonicalEmail trims surrounding whitespace, converts to lowercase, and canonicalizes
// Gmail/Googlemail addresses by stripping dots from the username/local-part and normalizing
// the domain to "gmail.com". For all other domains (such as Google Workspace or third-party
// providers), dots in the username are preserved.
func CanonicalEmail(email string) string {
	norm := strings.ToLower(strings.TrimSpace(email))
	atIdx := strings.LastIndex(norm, "@")
	if atIdx == -1 {
		return norm
	}
	local := norm[:atIdx]
	domain := norm[atIdx+1:]
	if domain == "gmail.com" || domain == "googlemail.com" {
		return strings.ReplaceAll(local, ".", "") + "@gmail.com"
	}
	return norm
}

const (
	SimulationIdentityTarget = "target"
	SimulationIdentitySelf   = "self"
	SimulationIdentityNone   = "none"
)

// NormalizeSimulationIdentityMode validates and normalizes the requested simulation identity mode.
func NormalizeSimulationIdentityMode(mode, identityMode string) (string, error) {
	norm := strings.ToLower(strings.TrimSpace(identityMode))
	if norm == "" {
		if mode == "user" {
			return SimulationIdentityTarget, nil
		}
		return SimulationIdentitySelf, nil
	}
	switch norm {
	case SimulationIdentityTarget:
		if mode != "user" {
			return "", fmt.Errorf("identity_mode 'target' is only valid when mode is 'user'")
		}
		return SimulationIdentityTarget, nil
	case SimulationIdentitySelf, SimulationIdentityNone:
		return norm, nil
	default:
		return "", fmt.Errorf("invalid identity_mode %q (must be 'target', 'self', or 'none')", identityMode)
	}
}

// EffectiveSimulationIdentityMode returns the active simulation's identity mode,
// or "" if simulation is not active.
func (u *UserWithPermissions) EffectiveSimulationIdentityMode() string {
	if u == nil || u.Simulation == nil || !u.Simulation.Active {
		return ""
	}
	if u.Simulation.IdentityMode != "" {
		return u.Simulation.IdentityMode
	}
	if u.Simulation.Mode == "user" {
		return SimulationIdentityTarget
	}
	return SimulationIdentitySelf
}

// IsSimulatingTargetIdentity returns true when simulating another user's identity.
func (u *UserWithPermissions) IsSimulatingTargetIdentity() bool {
	return u.EffectiveSimulationIdentityMode() == SimulationIdentityTarget
}

// IsSimulatingAnonymousIdentity returns true when simulating without any linked person/family/employee identity.
func (u *UserWithPermissions) IsSimulatingAnonymousIdentity() bool {
	return u.EffectiveSimulationIdentityMode() == SimulationIdentityNone
}

// IsReadOnlySimulation returns true when the active simulation enforces read-only access.
func (u *UserWithPermissions) IsReadOnlySimulation() bool {
	return u != nil && u.Simulation != nil && u.Simulation.Active &&
		(u.Simulation.ReadOnly || u.IsSimulatingTargetIdentity())
}

// SimulationInfo holds state and metadata about an active permissions simulation.
type SimulationInfo struct {
	Active                       bool     `json:"active"`
	Mode                         string   `json:"mode"`                    // "user" or "custom"
	IdentityMode                 string   `json:"identity_mode,omitempty"` // "target", "self", or "none"
	ReadOnly                     bool     `json:"read_only"`
	SimulatedUser                string   `json:"simulated_user,omitempty"`
	SimulatedRoles               []string `json:"simulated_roles,omitempty"`
	SimulatedPermissions         []string `json:"simulated_permissions,omitempty"`
	OriginalEmail                string   `json:"original_email"`
	OriginalRoles                []string `json:"original_roles"`
	OriginalEffectivePermissions []string `json:"original_effective_permissions"`
}

// SimulationConfig represents the request/cookie payload configuring a simulation session.
type SimulationConfig struct {
	Active       bool     `json:"active"`
	Mode         string   `json:"mode"`                    // "user" or "custom"
	IdentityMode string   `json:"identity_mode,omitempty"` // "target", "self", or "none"
	UserEmail    string   `json:"user_email,omitempty"`
	Roles        []string `json:"roles,omitempty"`
	Permissions  []string `json:"permissions,omitempty"`
}

// SimulationCandidate represents an option in the user simulation dropdown.
type SimulationCandidate struct {
	Email                string     `json:"email"`
	Source               string     `json:"source"` // "user", "identifier_email", or "both"
	Roles                []string   `json:"roles"`
	Permissions          []string   `json:"permissions"`
	EffectivePermissions []string   `json:"effective_permissions"`
	FamilyID             *uuid.UUID `json:"family_id,omitempty"`
}

// AllKnownPermissions lists all granular permissions defined in the application.
var AllKnownPermissions = []string{
	"*",
	"contacts.all.read",
	"contacts.print.group_overview",
	"contacts.vcfsave",
	"families.all.read",
	"families.all.restrictedread",
	"families.all.write",
	"families.self.selfservice",
	"children.all.read",
	"children.all.write",
	"occupancy.visual.read",
	"fees.all.read",
	"fees.self.read",
	"hygiene.all.read",
	"hygiene.all.write",
	"hygiene.infektionsschutz.management",
	"hygiene.infektionsschutz.self",
	"memberships.all.write",
	"memberships.all.read",
	"memberships.self.read",
	"employees.all.write",
	"employees.all.read",
	"allergies.children.read",
	"allergies.children.write",
	"allergies.employees.read",
	"allergies.employees.write",
	"allergies.summary.read",
	"mealplan.view",
	"meal_allergens.read",
	"meal_allergens.write",
	"audit.view",
	"activity.view",
	"users.all.manage",
	"vaccination.status.manage",
	"provision.kiosk.cert",
	"dashboard.use",
	"dashboard.todos.manage",
	"permissions.simulate",
	"jobs.all.read",
	"jobs.all.write",
	"job.role_assignment.read",
	"job.role_assignment.write",
	"volunteers.absences.read",
	"volunteers.absences.write",
	"events.all.read",
	"events.all.write",
	"events.all.import",
	"events.ics",
}

// IntersectPermissions returns the intersection of effective permissions between actual and simulated.
func IntersectPermissions(actual, simulated []string) []string {
	actualHasWildcard := false
	actualMap := make(map[string]bool, len(actual))
	for _, p := range actual {
		if p == "*" {
			actualHasWildcard = true
		}
		actualMap[p] = true
	}

	simulatedHasWildcard := false
	simulatedMap := make(map[string]bool, len(simulated))
	for _, p := range simulated {
		if p == "*" {
			simulatedHasWildcard = true
		}
		simulatedMap[p] = true
	}

	if actualHasWildcard && simulatedHasWildcard {
		return []string{"*"}
	}
	if actualHasWildcard {
		res := make([]string, 0, len(simulatedMap))
		for p := range simulatedMap {
			res = append(res, p)
		}
		sort.Strings(res)
		return res
	}
	if simulatedHasWildcard {
		res := make([]string, 0, len(actualMap))
		for p := range actualMap {
			res = append(res, p)
		}
		sort.Strings(res)
		return res
	}

	var res []string
	for p := range simulatedMap {
		if actualMap[p] {
			res = append(res, p)
		}
	}
	sort.Strings(res)
	return res
}

type Role struct {
	ID              string    `json:"id"`
	Name            string    `json:"name"`
	Description     string    `json:"description"`
	Permissions     []string  `json:"permissions"`
	DenyPermissions []string  `json:"deny_permissions,omitempty"`
	AutoGrantOn     []string  `json:"auto_grant_on,omitempty"`
	IsSystem        bool      `json:"is_system"`
	CreatedAt       time.Time `json:"created_at"`
	UpdatedAt       time.Time `json:"updated_at"`
}

type Family struct {
	ID              uuid.UUID   `json:"id"`
	CreatedAt       time.Time   `json:"created_at"`
	FamilyName      string      `json:"family_name,omitempty"`
	Parents         []Parent    `json:"parents,omitempty"`
	Children        []Child     `json:"children,omitempty"`
	MentorFamilyID  *uuid.UUID  `json:"mentor_family_id,omitempty"`
	MentorParentIDs []uuid.UUID `json:"mentor_parent_ids,omitempty"`
	Notes           string      `json:"notes"`
	FamilyType      string      `json:"family_type"`
	PhotoUpdatedAt  *time.Time  `json:"photo_updated_at,omitempty"`
	Photo2UpdatedAt *time.Time  `json:"photo2_updated_at,omitempty"`
}

// FamilyPhoto represents a stored family photo and its thumbnail.
type FamilyPhoto struct {
	FamilyID  uuid.UUID `json:"family_id"`
	Slot      int       `json:"slot"`
	MimeType  string    `json:"mime_type"`
	FullData  []byte    `json:"-"`
	ThumbData []byte    `json:"-"`
	Width     int       `json:"width"`
	Height    int       `json:"height"`
	FileSize  int64     `json:"file_size"`
	UpdatedBy string    `json:"updated_by"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

// FormatFamilyName formats parents' surnames into a standardized family name:
// unique non-empty surnames are sorted alphabetically and joined with " / ".
// If no surnames exist, fallback is returned (defaulting to "Familie").
func FormatFamilyName(parents []Parent, fallback ...string) string {
	defaultFallback := "Familie"
	if len(fallback) > 0 && fallback[0] != "" {
		defaultFallback = fallback[0]
	}

	surnamesMap := make(map[string]struct{})
	for _, p := range parents {
		trimmed := strings.TrimSpace(p.LastName)
		if trimmed != "" {
			surnamesMap[trimmed] = struct{}{}
		}
	}
	if len(surnamesMap) == 0 {
		return defaultFallback
	}

	surnames := make([]string, 0, len(surnamesMap))
	for s := range surnamesMap {
		surnames = append(surnames, s)
	}

	sort.Slice(surnames, func(i, j int) bool {
		lowI, lowJ := strings.ToLower(surnames[i]), strings.ToLower(surnames[j])
		if lowI != lowJ {
			return lowI < lowJ
		}
		return surnames[i] < surnames[j]
	})

	return strings.Join(surnames, " / ")
}

func (f Family) GetFamilyName() string {
	if f.FamilyName != "" {
		return f.FamilyName
	}
	return FormatFamilyName(f.Parents)
}

func (f Family) DisplayName() string {
	return f.GetFamilyName()
}

type MultiValueEntry struct {
	Value           string `json:"value"`
	CanonicalValue  string `json:"canonical_value,omitempty"`
	AddressList     bool   `json:"address_list"`
	IdentifierEmail bool   `json:"identifier_email"`
	Type            string `json:"type,omitempty"`
}

func (m *MultiValueEntry) UnmarshalJSON(data []byte) error {
	var str string
	if err := json.Unmarshal(data, &str); err == nil {
		m.Value = str
		m.CanonicalValue = CanonicalEmail(str)
		m.AddressList = true
		m.IdentifierEmail = false
		m.Type = ""
		return nil
	}
	type Alias MultiValueEntry
	var alias struct {
		Alias
		CanonicalValueCamel  *string `json:"canonicalValue"`
		AddressListCamel     *bool   `json:"addressList"`
		IdentifierEmailCamel *bool   `json:"identifierEmail"`
		TypeCamel            *string `json:"type"`
	}
	if err := json.Unmarshal(data, &alias); err != nil {
		return err
	}
	*m = MultiValueEntry(alias.Alias)
	if alias.CanonicalValueCamel != nil && *alias.CanonicalValueCamel != "" {
		m.CanonicalValue = *alias.CanonicalValueCamel
	}
	if alias.AddressListCamel != nil {
		m.AddressList = *alias.AddressListCamel
	}
	if alias.IdentifierEmailCamel != nil {
		m.IdentifierEmail = *alias.IdentifierEmailCamel
	}
	if alias.TypeCamel != nil {
		m.Type = *alias.TypeCamel
	}
	if m.CanonicalValue == "" && m.Value != "" {
		m.CanonicalValue = CanonicalEmail(m.Value)
	}
	return nil
}

type MultiValueList []MultiValueEntry

func (l MultiValueList) Value() (driver.Value, error) {
	if l == nil {
		return "[]", nil
	}
	b, err := json.Marshal(l)
	if err != nil {
		return nil, err
	}
	return string(b), nil
}

func (l *MultiValueList) Scan(src interface{}) error {
	if src == nil {
		*l = MultiValueList{}
		return nil
	}
	switch s := src.(type) {
	case []byte:
		if len(s) == 0 {
			*l = MultiValueList{}
			return nil
		}
		return json.Unmarshal(s, l)
	case string:
		if len(s) == 0 {
			*l = MultiValueList{}
			return nil
		}
		return json.Unmarshal([]byte(s), l)
	default:
		return fmt.Errorf("cannot scan %T into MultiValueList", src)
	}
}

type NicknameList []string

func (l NicknameList) Value() (driver.Value, error) {
	if l == nil {
		return "[]", nil
	}
	b, err := json.Marshal(l)
	if err != nil {
		return nil, err
	}
	return string(b), nil
}

func (l *NicknameList) Scan(src interface{}) error {
	if src == nil {
		*l = NicknameList{}
		return nil
	}
	var raw []byte
	switch s := src.(type) {
	case []byte:
		raw = s
	case string:
		raw = []byte(s)
	default:
		return fmt.Errorf("cannot scan %T into NicknameList", src)
	}
	if len(raw) == 0 {
		*l = NicknameList{}
		return nil
	}
	return json.Unmarshal(raw, l)
}

// SanitizeNicknames trims whitespace, discards empty values, and deduplicates case-insensitively.
func SanitizeNicknames(items []string) NicknameList {
	out := make(NicknameList, 0, len(items))
	seen := make(map[string]bool, len(items))
	for _, item := range items {
		trimmed := strings.TrimSpace(item)
		if trimmed == "" {
			continue
		}
		key := strings.ToLower(trimmed)
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, trimmed)
	}
	return out
}

// NicknamesEqual returns true if two NicknameList slices contain identical elements in order.
func NicknamesEqual(a, b NicknameList) bool {
	return StringSlicesEqual([]string(a), []string(b))
}

type Parent struct {
	ID                         uuid.UUID               `json:"id"`
	FamilyID                   uuid.UUID               `json:"family_id"`
	FirstName                  string                  `json:"first_name"`
	FirstNameForAddressList    string                  `json:"first_name_for_address_list"`
	Nicknames                  NicknameList            `json:"nicknames,omitempty"`
	LastName                   string                  `json:"last_name"`
	Emails                     MultiValueList          `json:"emails"`
	Phones                     MultiValueList          `json:"phones"`
	Address                    string                  `json:"address"`
	Notes                      string                  `json:"notes"`
	VaccinationStatusProtected []byte                  `json:"vaccination_status_protected,omitempty"`
	VaccinationChecks          []VaccinationCheck      `json:"vaccination_checks,omitempty"`
	Events                     []HygieneBelehrungEvent `json:"events"`
	Memberships                []THMembership          `json:"memberships"`
	ContactConsents            []ContactConsent        `json:"contact_consents"`
	Jobs                       []Job                   `json:"jobs,omitempty"`
	CreatedAt                  time.Time               `json:"created_at"`
	UpdatedAt                  time.Time               `json:"updated_at"`
}

type ContactConsent struct {
	ID          uuid.UUID  `json:"id"`
	ParentID    uuid.UUID  `json:"parent_id"`
	ConsentType string     `json:"consent_type"`
	Status      string     `json:"status"` // "granted", "revoked"
	GrantedAt   time.Time  `json:"granted_at"`
	RevokedAt   *time.Time `json:"revoked_at,omitempty"`
	Channel     string     `json:"channel"`
	Notes       string     `json:"notes"`
	RecordedBy  *uuid.UUID `json:"recorded_by,omitempty"`
	CreatedAt   time.Time  `json:"created_at"`
	UpdatedAt   time.Time  `json:"updated_at"`
}

type HygieneBelehrungEvent struct {
	ID              uuid.UUID  `json:"id"`
	ParentID        uuid.UUID  `json:"parent_id"`
	EventDate       time.Time  `json:"event_date"`
	EventType       string     `json:"event_type"` // "initial", "recertify"
	Documentation   string     `json:"documentation"`
	DocumentID      *uuid.UUID `json:"document_id,omitempty"`
	DocumentTitle   string     `json:"document_title,omitempty"`
	DocumentDeleted bool       `json:"document_deleted,omitempty"`
	CreatedAt       time.Time  `json:"created_at"`
	UpdatedAt       time.Time  `json:"updated_at"`
}

type HygieneInstructionDocument struct {
	ID                               uuid.UUID  `json:"id"`
	Filename                         string     `json:"filename"`
	MimeType                         string     `json:"mime_type"`
	FileSize                         int64      `json:"file_size"`
	FileData                         []byte     `json:"-"`
	Title                            string     `json:"title"`
	SourceType                       string     `json:"source_type"` // "upload", "google_drive"
	SourceURL                        string     `json:"source_url,omitempty"`
	UploadedBy                       string     `json:"uploaded_by"`
	EffectiveFrom                    time.Time  `json:"effective_from"`
	IsActive                         bool       `json:"is_active"`
	DeletedAt                        *time.Time `json:"deleted_at,omitempty"`
	CreatedAt                        time.Time  `json:"created_at"`
	UpdatedAt                        time.Time  `json:"updated_at"`
}

type HygieneInstructionDocumentInfo struct {
	ID                               uuid.UUID  `json:"id"`
	Filename                         string     `json:"filename"`
	MimeType                         string     `json:"mime_type"`
	FileSize                         int64      `json:"file_size"`
	Title                            string     `json:"title"`
	SourceType                       string     `json:"source_type"`
	SourceURL                        string     `json:"source_url,omitempty"`
	UploadedBy                       string     `json:"uploaded_by"`
	EffectiveFrom                    time.Time  `json:"effective_from"`
	IsActive                         bool       `json:"is_active"`
	DeletedAt                        *time.Time `json:"deleted_at,omitempty"`
	CreatedAt                        time.Time  `json:"created_at"`
}

type HygieneUserStatusResponse struct {
	IsParent                         bool                            `json:"is_parent"`
	ParentID                         *uuid.UUID                      `json:"parent_id,omitempty"`
	NeedsInstruction                 bool                            `json:"needs_instruction"`
	DisplayName                      string                          `json:"display_name,omitempty"`
	LastInstructionDate              *string                         `json:"last_instruction_date,omitempty"`
	LastInstructionType              *string                         `json:"last_instruction_type,omitempty"`
	LastDocumentID                   *uuid.UUID                      `json:"last_document_id,omitempty"`
	NextDueDate                      *string                         `json:"next_due_date,omitempty"`
	DocumentAvailable                bool                            `json:"document_available"`
	DocumentInfo                     *HygieneInstructionDocumentInfo `json:"document_info,omitempty"`
}

type VaccinationCheck struct {
	VaccinationType   string `json:"vaccination_type"`
	VaccinationStatus string `json:"vaccination_status,omitempty"`
	CheckedBy         string `json:"checked_by"`
	CheckedOn         string `json:"checked_on"`
	ProofSeen         string `json:"proof_seen"`
	EntryCreatedBy    string `json:"entry_created_by,omitempty"`
}

type VaccinationStatusProtected struct {
	VaccinationChecks []VaccinationCheck `json:"vaccination_checks"`
}

// AllergyItem represents an extensible allergy entry inside AllergiesProtectedPayload.
// It unmarshals from either a JSON object `{"name": "...", "category": "..."}` or a plain JSON string `"..."`.
type AllergyItem struct {
	Name     string `json:"name"`
	Category string `json:"category,omitempty"`
}

func (a *AllergyItem) UnmarshalJSON(data []byte) error {
	var str string
	if err := json.Unmarshal(data, &str); err == nil {
		a.Name = strings.TrimSpace(str)
		return nil
	}
	var obj struct {
		Name     string `json:"name"`
		Value    string `json:"value"`
		Type     string `json:"type"`
		Category string `json:"category"`
	}
	if err := json.Unmarshal(data, &obj); err != nil {
		return err
	}
	if obj.Name != "" {
		a.Name = strings.TrimSpace(obj.Name)
	} else if obj.Value != "" {
		a.Name = strings.TrimSpace(obj.Value)
	} else {
		a.Name = strings.TrimSpace(obj.Type)
	}
	a.Category = strings.TrimSpace(obj.Category)
	return nil
}

// AllergiesProtectedPayload is the extensible JSON envelope encrypted inside allergies_protected.
type AllergiesProtectedPayload struct {
	Allergies []AllergyItem `json:"allergies"`
}

// SanitizeAllergiesList trims entries and filters out empty strings.
func SanitizeAllergiesList(items []string) []string {
	out := make([]string, 0, len(items))
	for _, s := range items {
		trimmed := strings.TrimSpace(s)
		if trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}

// EncodeAllergiesPayload serializes a slice of allergy strings into the extensible JSON payload.
func EncodeAllergiesPayload(allergies []string) ([]byte, error) {
	cleaned := SanitizeAllergiesList(allergies)
	items := make([]AllergyItem, 0, len(cleaned))
	for _, name := range cleaned {
		items = append(items, AllergyItem{Name: name})
	}
	payload := AllergiesProtectedPayload{
		Allergies: items,
	}
	return json.Marshal(payload)
}

// EncodeAllergiesPayloadItems serializes AllergyItem entries into the extensible JSON payload.
func EncodeAllergiesPayloadItems(items []AllergyItem) ([]byte, error) {
	out := make([]AllergyItem, 0, len(items))
	for _, it := range items {
		name := strings.TrimSpace(it.Name)
		if name != "" {
			out = append(out, AllergyItem{
				Name:     name,
				Category: strings.TrimSpace(it.Category),
			})
		}
	}
	payload := AllergiesProtectedPayload{
		Allergies: out,
	}
	return json.Marshal(payload)
}

// DecodeAllergiesPayloadItems deserializes an AllergiesProtectedPayload into a slice of AllergyItem.
func DecodeAllergiesPayloadItems(rawJSON []byte) ([]AllergyItem, error) {
	if len(rawJSON) == 0 {
		return []AllergyItem{}, nil
	}
	var payload AllergiesProtectedPayload
	if err := json.Unmarshal(rawJSON, &payload); err == nil && payload.Allergies != nil {
		out := make([]AllergyItem, 0, len(payload.Allergies))
		for _, item := range payload.Allergies {
			trimmed := strings.TrimSpace(item.Name)
			if trimmed != "" {
				out = append(out, AllergyItem{
					Name:     trimmed,
					Category: strings.TrimSpace(item.Category),
				})
			}
		}
		return out, nil
	}
	var plainSlice []AllergyItem
	if err := json.Unmarshal(rawJSON, &plainSlice); err == nil {
		out := make([]AllergyItem, 0, len(plainSlice))
		for _, item := range plainSlice {
			trimmed := strings.TrimSpace(item.Name)
			if trimmed != "" {
				out = append(out, AllergyItem{
					Name:     trimmed,
					Category: strings.TrimSpace(item.Category),
				})
			}
		}
		return out, nil
	}
	return nil, fmt.Errorf("invalid allergies payload JSON")
}

// DecodeAllergiesPayload deserializes an AllergiesProtectedPayload (or plain JSON string array) into a slice of strings.
func DecodeAllergiesPayload(rawJSON []byte) ([]string, error) {
	items, err := DecodeAllergiesPayloadItems(rawJSON)
	if err != nil {
		return nil, err
	}
	out := make([]string, 0, len(items))
	for _, it := range items {
		out = append(out, it.Name)
	}
	return out, nil
}

// IsDietaryPreference checks if a name corresponds to a dietary preference such as vegetarian or vegan.
func IsDietaryPreference(name string) bool {
	norm := strings.ToLower(strings.TrimSpace(name))
	return norm == "vegetarisch" || norm == "vegetarian" || norm == "vegan"
}

// IsKnownFoodAllergen checks if an allergen name corresponds to a known food allergen keyword or subtype.
func IsKnownFoodAllergen(name string) bool {
	norm := strings.ToLower(strings.TrimSpace(name))
	if norm == "" || IsDietaryPreference(norm) {
		return false
	}
	foodKeywords := []string{
		"gluten", "weizen", "dinkel", "roggen", "gerste", "hafer", "khorasan",
		"eier", "ei", "hühnerei",
		"laktose", "lactose", "milch", "kuhmilch",
		"sellerie",
		"sesam",
		"lupin",
		"krebstier", "krabbe", "garnele", "shrimp", "hummer",
		"fisch",
		"soja",
		"schalenfr", "nuss", "nüss", "mandel", "cashew", "pistazie", "walnuss", "haselnuss", "pecan", "paranu", "macadamia",
		"senf",
		"sulfit", "sulphit", "schwefeldioxid",
		"weichtier", "muschel", "schnecke", "auster", "tintenfisch",
		"erdnuss", "erdnüss",
		"kiwi",
		"apfel", "äpfel", "erdbeer", "tomate", "zitrus", "orange", "banane", "kakao", "schokolade", "honig", "karotte",
	}
	for _, kw := range foodKeywords {
		if strings.Contains(norm, kw) {
			return true
		}
	}
	return false
}

// AllergyItemsEqual returns true if two AllergyItem slices have identical Name and Category in order.
func AllergyItemsEqual(a, b []AllergyItem) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if strings.TrimSpace(a[i].Name) != strings.TrimSpace(b[i].Name) ||
			strings.TrimSpace(a[i].Category) != strings.TrimSpace(b[i].Category) {
			return false
		}
	}
	return true
}

// StringSlicesEqual returns true if two string slices have identical elements in order.
func StringSlicesEqual(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

type ChildGroupChange struct {
	ID          uuid.UUID `json:"id"`
	Child       uuid.UUID `json:"child"`
	ChangeDate  time.Time `json:"change_date"`
	TargetGroup int       `json:"target_group"` // 0: exit, 1: Kleine Gruppe, 2: Grosse Gruppe, 3: Hort
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

type FamiliencardList []int

func (l FamiliencardList) Value() (driver.Value, error) {
	if l == nil {
		return "[]", nil
	}
	b, err := json.Marshal(l)
	if err != nil {
		return nil, err
	}
	return string(b), nil
}

func (l *FamiliencardList) Scan(src interface{}) error {
	if src == nil {
		*l = FamiliencardList{}
		return nil
	}
	var raw []byte
	switch s := src.(type) {
	case []byte:
		raw = s
	case string:
		raw = []byte(s)
	default:
		return fmt.Errorf("cannot scan %T into FamiliencardList", src)
	}

	if len(raw) == 0 {
		*l = FamiliencardList{}
		return nil
	}

	return json.Unmarshal(raw, l)
}

type Child struct {
	ID                         uuid.UUID          `json:"id"`
	FamilyID                   uuid.UUID          `json:"family_id"`
	FirstName                  string             `json:"first_name"`
	FirstNameForAddressList    string             `json:"first_name_for_address_list"`
	LastName                   string             `json:"last_name"`
	BirthDate                  time.Time          `json:"birth_date"`
	SchoolEnrollmentDefault    *int               `json:"school_enrollment_default,omitempty"`
	Notes                      string             `json:"notes"`
	VaccinationStatusProtected []byte             `json:"vaccination_status_protected,omitempty"`
	VaccinationChecks          []VaccinationCheck `json:"vaccination_checks,omitempty"`
	AllergiesProtected         []byte             `json:"allergies_protected,omitempty"`
	Allergies                  []string           `json:"allergies,omitempty"`
	AllergiesItems             []AllergyItem      `json:"allergies_items,omitempty"`
	AllergiesUpdated           bool               `json:"allergies_updated,omitempty"`
	ClearAllergies             bool               `json:"-"`
	GroupChanges               []ChildGroupChange `json:"group_changes"`
	Familiencards              FamiliencardList   `json:"familiencards"`
	CreatedAt                  time.Time          `json:"created_at"`
	UpdatedAt                  time.Time          `json:"updated_at"`
}

type AuditLog struct {
	ID             uuid.UUID       `json:"id"`
	TransactionID  uuid.UUID       `json:"transaction_id"`
	FamilyID       *uuid.UUID      `json:"family_id"`
	EntityType     string          `json:"entity_type"`
	EntityID       uuid.UUID       `json:"entity_id"`
	Operation      string          `json:"operation"`
	BeforeSnapshot json.RawMessage `json:"before_snapshot,omitempty"`
	AfterSnapshot  json.RawMessage `json:"after_snapshot,omitempty"`
	ChangedBy      *uuid.UUID      `json:"changed_by"`
	ChangedByEmail string          `json:"changed_by_email"`
	CreatedAt      time.Time       `json:"created_at"`
}

type AuditLogFilter struct {
	Search   string     `json:"search,omitempty"`
	Before   *time.Time `json:"before,omitempty"`
	BeforeID *uuid.UUID `json:"before_id,omitempty"`
	Limit    int        `json:"limit,omitempty"`
}

type THMembership struct {
	ID             uuid.UUID  `json:"id"`
	ParentID       uuid.UUID  `json:"parent_id"`
	StartDate      time.Time  `json:"start_date"`
	EndDate        *time.Time `json:"end_date"`
	MembershipType string     `json:"membership_type"` // "full_member", "supporting_member"
	CreatedAt      time.Time  `json:"created_at"`
	UpdatedAt      time.Time  `json:"updated_at"`
}

type CompletedTask struct {
	ID               uuid.UUID  `json:"id,omitempty"`
	TaskDate         string     `json:"task_date"`
	TaskTypeID       string     `json:"task_type_id"`
	CompletedBy      *uuid.UUID `json:"completed_by,omitempty"`
	CompletedByEmail string     `json:"completed_by_email,omitempty"`
	IsKiosk          bool       `json:"is_kiosk"`
	KioskName        string     `json:"kiosk_name,omitempty"`
	CompletedAt      time.Time  `json:"completed_at"`
}

type VolunteerAbsence struct {
	ID            uuid.UUID `json:"id"`
	Type          string    `json:"type"` // "bufdi"
	BufdiName     string    `json:"bufdi_name"`
	VolunteerName string    `json:"volunteer_name,omitempty"`
	StartDate     string    `json:"start_date"` // YYYY-MM-DD
	EndDate       string    `json:"end_date"`   // YYYY-MM-DD
	Note          string    `json:"note"`
	CreatedAt     time.Time `json:"created_at"`
	UpdatedAt     time.Time `json:"updated_at"`
}

type MealPlanDayResponse struct {
	Date           string   `json:"date"`
	WhoIsCooking   string   `json:"who_is_cooking"`
	MealComponents []string `json:"meal_components"`
}

type UpcomingEventType string

const (
	UpcomingEventCookingDuty   UpcomingEventType = "cooking_duty"
	UpcomingEventCalendarEvent UpcomingEventType = "calendar_event"
)

type UpcomingEvent struct {
	Type             string  `json:"type"`
	Date             string  `json:"date"`
	ID               string  `json:"id,omitempty"`
	EventType        string  `json:"event_type,omitempty"`
	EndDate          string  `json:"end_date,omitempty"`
	StartTime        *string `json:"start_time,omitempty"`
	EndTime          *string `json:"end_time,omitempty"`
	Title            string  `json:"title,omitempty"`
	Description      string  `json:"description,omitempty"`
	IsFacilityClosed bool    `json:"is_facility_closed"`
	Editable         bool    `json:"editable"`
}

type MyUpcomingEventsResponse struct {
	Events []UpcomingEvent `json:"events"`
}

var ValidCalendarEventTypes = map[string]bool{
	"custom":             true,
	"schliesszeit":       true,
	"ferien":             true,
	"paedagogischer_tag": true,
	"ea_kleine_gruppe":   true,
	"ea_grosse_gruppe":   true,
	"ea_hort":            true,
	"ea_gesamt":          true,
	"ea_gesamt_and_mgv":  true,
	"putz_we":            true,
	"bau_we":             true,
	"garten_we":          true,
	"laternenfest":       true,
	"weihnachtsfeier":    true,
	"sommerfest":         true,
}

var CalendarEventTypesExpectingSpecificTime = map[string]bool{
	"ea_kleine_gruppe":  true,
	"ea_grosse_gruppe":  true,
	"ea_hort":           true,
	"ea_gesamt":         true,
	"ea_gesamt_and_mgv": true,
	"putz_we":           true,
	"bau_we":            true,
	"garten_we":         true,
	"laternenfest":      true,
	"weihnachtsfeier":   true,
	"sommerfest":        true,
}

type CalendarEvent struct {
	ID               uuid.UUID `json:"id"`
	EventType        string    `json:"event_type"`
	Title            string    `json:"title"`
	Description      string    `json:"description"`
	Location         string    `json:"location"`
	StartDate        string    `json:"start_date"`
	EndDate          string    `json:"end_date"`
	StartTime        *string   `json:"start_time,omitempty"`
	EndTime          *string   `json:"end_time,omitempty"`
	IsFacilityClosed bool      `json:"is_facility_closed"`
	Editable         bool      `json:"editable"`
	CreatedByEmail   string    `json:"created_by_email,omitempty"`
	UpdatedByEmail   string    `json:"updated_by_email,omitempty"`
	CreatedAt        time.Time `json:"created_at"`
	UpdatedAt        time.Time `json:"updated_at"`
}

// IsClosingDay returns true if the facility is closed for this event
// (always true for schliesszeit, paedagogischer_tag, and feiertag; configurable via IsFacilityClosed for custom).
func (e CalendarEvent) IsClosingDay() bool {
	switch e.EventType {
	case "schliesszeit", "paedagogischer_tag", "feiertag":
		return true
	case "custom":
		return e.IsFacilityClosed
	default:
		return false
	}
}

type ImportCalendarEventsRequest struct {
	Events           []CalendarEvent `json:"events"`
	Mode             string          `json:"mode"` // "skip_duplicates" (default) or "replace_range"
	ReplaceStartDate string          `json:"replace_start_date,omitempty"`
	ReplaceEndDate   string          `json:"replace_end_date,omitempty"`
}

type ImportCalendarEventsResponse struct {
	CreatedCount int             `json:"created_count"`
	SkippedCount int             `json:"skipped_count"`
	DeletedCount int             `json:"deleted_count"`
	Events       []CalendarEvent `json:"events"`
}

type DashboardTodo struct {
	ID                      string    `json:"id"`
	Name                    string    `json:"name"`
	ShortName               string    `json:"short_name"`
	SortOrder               int       `json:"sort_order"`
	Color                   string    `json:"color"`
	Icon                    string    `json:"icon"`
	OnCookingDays           bool      `json:"on_cooking_days"`
	OnLastCookingDayOfWeek  bool      `json:"on_last_cooking_day_of_week"`
	OnVolunteerAbsence      bool      `json:"on_volunteer_absence"`
	OnVesperDays            bool      `json:"on_vesper_days"`
	OnYellowBagDay          bool      `json:"on_yellow_bag_day"`
	OnDayBeforeYellowBagDay bool      `json:"on_day_before_yellow_bag_day"`
	Weekdays                []int     `json:"weekdays"`
	Action                  string    `json:"action"`
	DescriptionMarkdown     string    `json:"description_markdown"`
	CreatedAt               time.Time `json:"created_at,omitempty"`
	UpdatedAt               time.Time `json:"updated_at,omitempty"`
}

type DailyBriefResponse struct {
	Date                   string                  `json:"date"`
	WhoIsCooking           string                  `json:"who_is_cooking"`
	MealComponents         []string                `json:"meal_components"`
	FoodComponent1         string                  `json:"food_component_1,omitempty"`
	FoodComponent2         string                  `json:"food_component_2,omitempty"`
	FoodComponent3         string                  `json:"food_component_3,omitempty"`
	IsVesperDay            bool                    `json:"is_vesper_day"`
	TasksAndInfo           []string                `json:"tasks_and_info"`
	Todos                  []DashboardTodo         `json:"todos,omitempty"`
	CompletedTasks         []CompletedTask         `json:"completed_tasks,omitempty"`
	CompletedTaskIDs       []string                `json:"completed_task_ids,omitempty"`
	HasAllergenRecord      bool                    `json:"has_allergen_record"`
	AllergenMealComponents []MealAllergenComponent `json:"allergen_meal_components,omitempty"`
	ScreensaverExitTimes   []string                `json:"screensaver_exit_times,omitempty"`
	HasVolunteerAbsence    bool                    `json:"has_volunteer_absence"`
	VolunteerName          string                  `json:"volunteer_name,omitempty"`
	IsCurrentUserCooking   bool                    `json:"is_current_user_cooking"`
	HasCookingDutyToday    bool                    `json:"has_cooking_duty_today"`
}

type VolunteerAbsenceSettings struct {
	BufdiName string `json:"bufdi_name"`
}

// MemberRow represents an active member displayed in the "Members" (Vereinsmitglieder) tab.
type MemberRow struct {
	ID                    uuid.UUID      `json:"id"`
	FamilyID              uuid.UUID      `json:"family_id"`
	FamilyName            string         `json:"family_name,omitempty"`
	FirstName             string         `json:"first_name"`
	LastName              string         `json:"last_name"`
	MembershipType        string         `json:"membership_type"`
	FirstBecameMemberDate time.Time      `json:"first_became_member_date"`
	LastTypeChangeDate    *time.Time     `json:"last_type_change_date,omitempty"`
	Memberships           []THMembership `json:"memberships"`
}

type Employee struct {
	ID                         uuid.UUID      `json:"id"`
	FirstName                  string         `json:"first_name"`
	Nicknames                  NicknameList   `json:"nicknames,omitempty"`
	LastName                   string         `json:"last_name"`
	EmployeeType               string         `json:"employee_type"` // "caregiver", "cook", "bufdi"
	Emails                     MultiValueList `json:"emails"`
	Phones                     MultiValueList `json:"phones"`
	Address                    string         `json:"address"`
	IsKinderschutzbeauftragter bool           `json:"is_kinderschutzbeauftragter"`
	AllergiesProtected         []byte         `json:"allergies_protected,omitempty"`
	Allergies                  []string       `json:"allergies,omitempty"`
	AllergiesItems             []AllergyItem  `json:"allergies_items,omitempty"`
	AllergiesUpdated           bool           `json:"allergies_updated,omitempty"`
	ClearAllergies             bool           `json:"-"`
	Jobs                       []Job          `json:"jobs,omitempty"`
	CreatedAt                  time.Time      `json:"created_at"`
	UpdatedAt                  time.Time      `json:"updated_at"`
}

func (e *Employee) UnmarshalJSON(data []byte) error {
	type Alias Employee
	var aux struct {
		Alias
		GivenName                  *string        `json:"given_name"`
		Surname                    *string        `json:"surname"`
		Type                       *string        `json:"type"`
		IsKinderschutzbeauftragter *bool          `json:"is_kinderschutzbeauftragter"`
		IsChildProtectionOfficer   *bool          `json:"is_child_protection_officer"`
		AllergiesRaw               *[]AllergyItem `json:"allergies"`
	}
	if err := json.Unmarshal(data, &aux); err != nil {
		return err
	}
	*e = Employee(aux.Alias)
	if aux.GivenName != nil && e.FirstName == "" {
		e.FirstName = *aux.GivenName
	}
	if aux.Surname != nil && e.LastName == "" {
		e.LastName = *aux.Surname
	}
	if aux.Type != nil && e.EmployeeType == "" {
		e.EmployeeType = *aux.Type
	}
	if aux.IsKinderschutzbeauftragter != nil {
		e.IsKinderschutzbeauftragter = *aux.IsKinderschutzbeauftragter
	} else if aux.IsChildProtectionOfficer != nil {
		e.IsKinderschutzbeauftragter = *aux.IsChildProtectionOfficer
	}
	if aux.AllergiesRaw != nil {
		allergies := make([]string, 0, len(*aux.AllergiesRaw))
		items := make([]AllergyItem, 0, len(*aux.AllergiesRaw))
		for _, item := range *aux.AllergiesRaw {
			trimmedName := strings.TrimSpace(item.Name)
			if trimmedName != "" {
				allergies = append(allergies, trimmedName)
				items = append(items, AllergyItem{Name: trimmedName, Category: strings.TrimSpace(item.Category)})
			}
		}
		e.Allergies = allergies
		e.AllergiesItems = items
	}
	return nil
}

func (e Employee) MarshalJSON() ([]byte, error) {
	type Alias Employee
	return json.Marshal(&struct {
		Alias
		Type                     string `json:"type"`
		IsChildProtectionOfficer bool   `json:"is_child_protection_officer"`
	}{
		Alias:                    Alias(e),
		Type:                     e.EmployeeType,
		IsChildProtectionOfficer: e.IsKinderschutzbeauftragter,
	})
}

// CalculateDefaultSchoolEnrollment computes the default/regular school enrollment year (Einschulung regulär):
// Take the child's birthday and add 6 years. This gives us the variable sixthBirthday.
// - If the calendar year of sixthBirthday is 2019 or earlier:
//     If the calendar month of sixthBirthday is September or earlier: calendarYearOf(sixthBirthday)
//     Otherwise: calendarYearOf(sixthBirthday) + 1
// - If the calendar year of sixthBirthday is 2020:
//     If the calendar month of sixthBirthday is August or earlier: calendarYearOf(sixthBirthday)
//     Otherwise: calendarYearOf(sixthBirthday) + 1
// - If the calendar year of sixthBirthday is 2021:
//     If the calendar month of sixthBirthday is July or earlier: calendarYearOf(sixthBirthday)
//     Otherwise: calendarYearOf(sixthBirthday) + 1
// - If the calendar year of sixthBirthday is 2022 or later:
//     If the calendar month of sixthBirthday is June or earlier: calendarYearOf(sixthBirthday)
//     Otherwise: calendarYearOf(sixthBirthday) + 1
func CalculateDefaultSchoolEnrollment(birthDate time.Time) *int {
	if birthDate.IsZero() {
		return nil
	}
	sixthBirthday := birthDate.AddDate(6, 0, 0)
	year := sixthBirthday.Year()
	month := sixthBirthday.Month()

	var result int
	if year <= 2019 {
		if month <= time.September {
			result = year
		} else {
			result = year + 1
		}
	} else if year == 2020 {
		if month <= time.August {
			result = year
		} else {
			result = year + 1
		}
	} else if year == 2021 {
		if month <= time.July {
			result = year
		} else {
			result = year + 1
		}
	} else {
		if month <= time.June {
			result = year
		} else {
			result = year + 1
		}
	}
	return &result
}

// CalculateRegularSchoolEnrollment is an alias for CalculateDefaultSchoolEnrollment.
func CalculateRegularSchoolEnrollment(birthDate time.Time) *int {
	return CalculateDefaultSchoolEnrollment(birthDate)
}

func (c *Child) PopulateComputedFields() {
	if !c.BirthDate.IsZero() {
		c.SchoolEnrollmentDefault = CalculateDefaultSchoolEnrollment(c.BirthDate)
	}
}

func (c Child) MarshalJSON() ([]byte, error) {
	if c.SchoolEnrollmentDefault == nil && !c.BirthDate.IsZero() {
		c.PopulateComputedFields()
	}
	type Alias Child
	return json.Marshal((Alias)(c))
}

type MealAllergenStatus string

const (
	MealAllergenStatusUnspecified  MealAllergenStatus = "unspecified"
	MealAllergenStatusNotRelevant  MealAllergenStatus = "not_relevant"
	MealAllergenStatusNotFinalized MealAllergenStatus = "not_finalized"
	MealAllergenStatusFinalized    MealAllergenStatus = "finalized"
)

func IsValidMealAllergenStatus(s MealAllergenStatus) bool {
	switch s {
	case MealAllergenStatusUnspecified, MealAllergenStatusNotRelevant, MealAllergenStatusNotFinalized, MealAllergenStatusFinalized:
		return true
	default:
		return false
	}
}

type MealAllergenComponent struct {
	Name      string   `json:"name"`
	Allergens []string `json:"allergens"`
}

type MealAllergenComponentList []MealAllergenComponent

func (l MealAllergenComponentList) Value() (driver.Value, error) {
	if l == nil {
		return "[]", nil
	}
	b, err := json.Marshal(l)
	if err != nil {
		return nil, err
	}
	return string(b), nil
}

func (l *MealAllergenComponentList) Scan(src interface{}) error {
	if src == nil {
		*l = MealAllergenComponentList{}
		return nil
	}
	var raw []byte
	switch s := src.(type) {
	case []byte:
		raw = s
	case string:
		raw = []byte(s)
	default:
		return fmt.Errorf("cannot scan %T into MealAllergenComponentList", src)
	}
	if len(raw) == 0 {
		*l = MealAllergenComponentList{}
		return nil
	}
	return json.Unmarshal(raw, l)
}

type MealAllergenDocumentation struct {
	PDFURL string `json:"pdf_url,omitempty"`
}

func (d MealAllergenDocumentation) Value() (driver.Value, error) {
	b, err := json.Marshal(d)
	if err != nil {
		return nil, err
	}
	return string(b), nil
}

func (d *MealAllergenDocumentation) Scan(src interface{}) error {
	if src == nil {
		*d = MealAllergenDocumentation{}
		return nil
	}
	var raw []byte
	switch s := src.(type) {
	case []byte:
		raw = s
	case string:
		raw = []byte(s)
	default:
		return fmt.Errorf("cannot scan %T into MealAllergenDocumentation", src)
	}
	if len(raw) == 0 {
		*d = MealAllergenDocumentation{}
		return nil
	}
	return json.Unmarshal(raw, d)
}

type MealAllergenCook struct {
	ID          uuid.UUID `json:"id"`
	Type        string    `json:"type"` // "parent" or "employee"
	FirstName   string    `json:"first_name,omitempty"`
	LastName    string    `json:"last_name,omitempty"`
	DisplayName string    `json:"display_name,omitempty"`
}

type MealAllergenCookList []MealAllergenCook

func (l MealAllergenCookList) Value() (driver.Value, error) {
	if l == nil {
		return "[]", nil
	}
	b, err := json.Marshal(l)
	if err != nil {
		return nil, err
	}
	return string(b), nil
}

func (l *MealAllergenCookList) Scan(src interface{}) error {
	if src == nil {
		*l = MealAllergenCookList{}
		return nil
	}
	var raw []byte
	switch s := src.(type) {
	case []byte:
		raw = s
	case string:
		raw = []byte(s)
	default:
		return fmt.Errorf("cannot scan %T into MealAllergenCookList", src)
	}
	if len(raw) == 0 {
		*l = MealAllergenCookList{}
		return nil
	}
	return json.Unmarshal(raw, l)
}

// FormatCooksDisplayName formats one or more cooks into a display string.
// If two (or more) people share the same non-empty surname, they are grouped as
// "GivenNameA & GivenNameB CommonSurname".
func FormatCooksDisplayName(cooks []MealAllergenCook) string {
	type cookEntry struct {
		first string
		last  string
		full  string
	}
	var entries []cookEntry
	for _, c := range cooks {
		first := strings.TrimSpace(c.FirstName)
		last := strings.TrimSpace(c.LastName)
		full := strings.TrimSpace(first + " " + last)
		if full == "" {
			full = strings.TrimSpace(c.DisplayName)
		}
		if full == "" {
			continue
		}
		entries = append(entries, cookEntry{
			first: first,
			last:  last,
			full:  full,
		})
	}
	if len(entries) == 0 {
		return ""
	}
	if len(entries) == 1 {
		return entries[0].full
	}

	type surnameGroup struct {
		lastLower string
		lastOrig  string
		firsts    []string
		fulls     []string
	}
	var groups []*surnameGroup
	groupBySurname := make(map[string]*surnameGroup)

	for _, e := range entries {
		if e.first != "" && e.last != "" {
			key := strings.ToLower(e.last)
			if g, ok := groupBySurname[key]; ok {
				g.firsts = append(g.firsts, e.first)
				g.fulls = append(g.fulls, e.full)
				continue
			}
			g := &surnameGroup{
				lastLower: key,
				lastOrig:  e.last,
				firsts:    []string{e.first},
				fulls:     []string{e.full},
			}
			groupBySurname[key] = g
			groups = append(groups, g)
		} else {
			groups = append(groups, &surnameGroup{
				fulls: []string{e.full},
			})
		}
	}

	formattedGroups := make([]string, 0, len(groups))
	for _, g := range groups {
		if len(g.firsts) == 2 && g.lastOrig != "" {
			formattedGroups = append(formattedGroups, fmt.Sprintf("%s & %s %s", g.firsts[0], g.firsts[1], g.lastOrig))
		} else if len(g.firsts) > 2 && g.lastOrig != "" {
			prefix := strings.Join(g.firsts[:len(g.firsts)-1], ", ")
			formattedGroups = append(formattedGroups, fmt.Sprintf("%s & %s %s", prefix, g.firsts[len(g.firsts)-1], g.lastOrig))
		} else if len(g.fulls) > 0 {
			formattedGroups = append(formattedGroups, g.fulls[0])
		}
	}

	if len(formattedGroups) == 0 {
		return ""
	}
	if len(formattedGroups) == 1 {
		return formattedGroups[0]
	}
	if len(formattedGroups) == 2 && len(entries) == 2 {
		return formattedGroups[0] + " & " + formattedGroups[1]
	}
	return strings.Join(formattedGroups, ", ")
}

type MealAllergenDay struct {
	Date                 string                    `json:"date"`
	HasAllergenRecord    bool                      `json:"has_allergen_record"`
	Cooks                MealAllergenCookList      `json:"cooks"`
	CookParentID         *uuid.UUID                `json:"cook_parent_id,omitempty"`
	CookEmployeeID       *uuid.UUID                `json:"cook_employee_id,omitempty"`
	CookCustomName       string                    `json:"cook_custom_name"`
	CookDisplayName      string                    `json:"cook_display_name"`
	MealComponents       MealAllergenComponentList `json:"meal_components"`
	Status               MealAllergenStatus        `json:"status"`
	Documentation        MealAllergenDocumentation `json:"documentation"`
	PlanCookName         string                    `json:"plan_cook_name"`
	PlanCooks            MealAllergenCookList      `json:"plan_cooks,omitempty"`
	PlanMealComponents   []string                  `json:"plan_meal_components"`
	HasPlanMeal          bool                      `json:"has_plan_meal"`
	IsCurrentUserCooking bool                      `json:"is_current_user_cooking,omitempty"`
	CreatedAt            *time.Time                `json:"created_at,omitempty"`
	UpdatedAt            *time.Time                `json:"updated_at,omitempty"`
}

type CookOption struct {
	ID           uuid.UUID  `json:"id"`
	Type         string     `json:"type"` // "parent" or "employee"
	EmployeeType string     `json:"employee_type,omitempty"`
	FamilyID     *uuid.UUID `json:"family_id,omitempty"`
	FamilyName   string     `json:"family_name,omitempty"`
	FirstName    string     `json:"first_name"`
	LastName     string     `json:"last_name"`
	DisplayName  string     `json:"display_name"`
}

type MealAllergenActor struct {
	UserID    *uuid.UUID
	Email     string
	IsKiosk   bool
	KioskName string
}

func ActorFromUser(u *UserWithPermissions) MealAllergenActor {
	if u == nil {
		return MealAllergenActor{}
	}
	if u.IsKiosk {
		return MealAllergenActor{
			UserID:    nil,
			Email:     u.Email,
			IsKiosk:   true,
			KioskName: u.KioskName,
		}
	}
	var uid *uuid.UUID
	if u.ID != uuid.Nil {
		idCopy := u.ID
		uid = &idCopy
	}
	return MealAllergenActor{
		UserID:    uid,
		Email:     u.Email,
		IsKiosk:   false,
		KioskName: "",
	}
}

type MealAllergenSnapshot struct {
	Cooks           MealAllergenCookList      `json:"cooks,omitempty"`
	CookParentID    *uuid.UUID                `json:"cook_parent_id,omitempty"`
	CookEmployeeID  *uuid.UUID                `json:"cook_employee_id,omitempty"`
	CookCustomName  string                    `json:"cook_custom_name"`
	CookDisplayName string                    `json:"cook_display_name"`
	MealComponents  MealAllergenComponentList `json:"meal_components"`
	Status          MealAllergenStatus        `json:"status"`
	Documentation   MealAllergenDocumentation `json:"documentation"`
}

type MealAllergensHistoryEntry struct {
	ID             uuid.UUID        `json:"id"`
	CookingDate    string           `json:"cooking_date"`
	Operation      string           `json:"operation"`
	BeforeSnapshot *json.RawMessage `json:"before_snapshot,omitempty"`
	AfterSnapshot  json.RawMessage  `json:"after_snapshot"`
	ChangedBy      *uuid.UUID       `json:"changed_by,omitempty"`
	ChangedByEmail string           `json:"changed_by_email"`
	IsKiosk        bool             `json:"is_kiosk"`
	KioskName      string           `json:"kiosk_name"`
	CreatedAt      time.Time        `json:"created_at"`
}

type Job struct {
	ID           uuid.UUID `json:"id"`
	Name         string    `json:"name"`
	Description  string    `json:"description"`
	ContactEmail string    `json:"contact_email"`
	Roles        []string  `json:"roles"`
	SollPersons  int       `json:"soll_persons"`
	CreatedAt    time.Time `json:"created_at"`
	UpdatedAt    time.Time `json:"updated_at"`
}

type JobAssigneeParent struct {
	ID         uuid.UUID  `json:"id"`
	FamilyID   *uuid.UUID `json:"family_id,omitempty"`
	FamilyName string     `json:"family_name,omitempty"`
	FirstName  string     `json:"first_name"`
	LastName   string     `json:"last_name"`
}

type JobAssigneeEmployee struct {
	ID           uuid.UUID `json:"id"`
	FirstName    string    `json:"first_name"`
	LastName     string    `json:"last_name"`
	EmployeeType string    `json:"employee_type"`
}

type JobWithAssignees struct {
	Job
	Parents   []JobAssigneeParent   `json:"parents"`
	Employees []JobAssigneeEmployee `json:"employees"`
}

type Feedback struct {
	ID               uuid.UUID  `json:"id,omitempty"`
	FeedbackType     string     `json:"feedback_type"`
	Description      string     `json:"description"`
	ContactName      string     `json:"contact_name,omitempty"`
	SubmittedBy      *uuid.UUID `json:"submitted_by,omitempty"`
	SubmittedByEmail string     `json:"submitted_by_email,omitempty"`
	IsKiosk          bool       `json:"is_kiosk"`
	KioskName        string     `json:"kiosk_name,omitempty"`
	CreatedAt        time.Time  `json:"created_at"`
}

type CreateFeedbackRequest struct {
	FeedbackType string `json:"feedback_type"`
	Description  string `json:"description"`
	ContactName  string `json:"contact_name,omitempty"`
}

type EmailOutboxItem struct {
	ID                uuid.UUID  `json:"id"`
	CreatedAt         time.Time  `json:"created_at"`
	UpdatedAt         time.Time  `json:"updated_at"`
	ToAddr            string     `json:"to_addr"`
	Subject           string     `json:"subject"`
	Body              string     `json:"body"`
	Kind              string     `json:"kind"`
	CreatedBy         string     `json:"created_by"`
	Status            string     `json:"status"`
	Attempts          int        `json:"attempts"`
	MaxAttempts       int        `json:"max_attempts"`
	NextAttemptAt     time.Time  `json:"next_attempt_at"`
	LastError         string     `json:"last_error"`
	SentAt            *time.Time `json:"sent_at,omitempty"`
	ProviderMessageID string     `json:"provider_message_id,omitempty"`
	LockedAt          *time.Time `json:"locked_at,omitempty"`
	LockedBy          string     `json:"locked_by,omitempty"`
}

type EnqueueTestEmailRequest struct {
	ToAddr  string `json:"to_addr"`
	Subject string `json:"subject,omitempty"`
	Body    string `json:"body,omitempty"`
}

type UserSyncTokenInfo struct {
	HasToken     bool       `json:"has_token"`
	Token        string     `json:"token,omitempty"`
	IcsURL       string     `json:"ics_url,omitempty"`
	WebcalURL    string     `json:"webcal_url,omitempty"`
	GoogleCalURL string     `json:"google_cal_url,omitempty"`
	Label        string     `json:"label,omitempty"`
	CreatedAt    *time.Time `json:"created_at,omitempty"`
	UpdatedAt    *time.Time `json:"updated_at,omitempty"`
}

type UserSyncTokenIssuedResponse struct {
	Token         string    `json:"token"`
	IcsURL        string    `json:"ics_url"`
	WebcalURL     string    `json:"webcal_url"`
	GoogleCalURL  string    `json:"google_cal_url"`
	Label         string    `json:"label"`
	CreatedAt     time.Time `json:"created_at"`
	UpdatedAt     time.Time `json:"updated_at"`
}








