package api

import (
	"fmt"
	"log"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/pavolmarko/thweb-backend/internal/auth"
	"github.com/pavolmarko/thweb-backend/internal/models"
	"github.com/pavolmarko/thweb-backend/internal/pdfgen"
	"golang.org/x/text/collate"
	"golang.org/x/text/language"
)

var groupOverviewDefinitions = []struct {
	ID    int
	Label string
}{
	{ID: 1, Label: "Kleine Gruppe"},
	{ID: 2, Label: "Grosse Gruppe"},
	{ID: 3, Label: "Hort"},
}

func normalizeGroupOverviewPhoneType(rawType string) string {
	lower := strings.ToLower(strings.TrimSpace(rawType))
	switch lower {
	case "landline", "festnetz", "home", "tel", "privat":
		return "landline"
	case "work", "job", "geschäftlich", "dienstlich", "arbeit":
		return "work"
	default:
		return "mobile"
	}
}

func parseGroupOverviewGroupsParam(raw string) ([]int, error) {
	if strings.TrimSpace(raw) == "" {
		return []int{1, 2, 3}, nil
	}
	seen := make(map[int]bool)
	for _, part := range strings.Split(raw, ",") {
		p := strings.TrimSpace(part)
		if p == "" {
			continue
		}
		id, err := strconv.Atoi(p)
		if err != nil || id < 1 || id > 3 {
			return nil, fmt.Errorf("invalid group id %q", p)
		}
		seen[id] = true
	}
	if len(seen) == 0 {
		return nil, fmt.Errorf("at least one group must be selected")
	}
	var out []int
	for _, def := range groupOverviewDefinitions {
		if seen[def.ID] {
			out = append(out, def.ID)
		}
	}
	return out, nil
}

func parseGroupOverviewPhoneTypesParam(raw string) (map[string]bool, error) {
	if strings.TrimSpace(raw) == "" {
		return map[string]bool{"mobile": true}, nil
	}
	selected := make(map[string]bool)
	for _, part := range strings.Split(raw, ",") {
		p := strings.ToLower(strings.TrimSpace(part))
		if p == "" {
			continue
		}
		switch p {
		case "mobile", "landline", "work":
			selected[p] = true
		default:
			return nil, fmt.Errorf("invalid phone type %q", p)
		}
	}
	if len(selected) == 0 {
		return nil, fmt.Errorf("at least one phone type must be selected")
	}
	return selected, nil
}

func formatGroupOverviewParentName(p models.Parent) string {
	fn := strings.TrimSpace(p.FirstNameForAddressList)
	if fn == "" {
		fn = strings.TrimSpace(p.FirstName)
	}
	ln := strings.TrimSpace(p.LastName)
	return strings.TrimSpace(fn + " " + ln)
}

func formatGroupOverviewParentPhones(p models.Parent, selectedPhoneTypes map[string]bool) []string {
	var phones []string
	for _, ph := range p.Phones {
		if !ph.AddressList {
			continue
		}
		val := strings.TrimSpace(ph.Value)
		if val == "" {
			continue
		}
		if selectedPhoneTypes[normalizeGroupOverviewPhoneType(ph.Type)] {
			phones = append(phones, val)
		}
	}
	return phones
}

func buildGroupOverviewPages(
	families []models.Family,
	selectedGroupIDs []int,
	selectedPhoneTypes map[string]bool,
	now time.Time,
) []pdfgen.GroupOverviewPage {
	deCollate := collate.New(language.German, collate.IgnoreCase)

	labelByGroup := make(map[int]string, len(groupOverviewDefinitions))
	for _, def := range groupOverviewDefinitions {
		labelByGroup[def.ID] = def.Label
	}

	rowsByGroup := make(map[int][]pdfgen.GroupOverviewChildRow, len(selectedGroupIDs))
	selectedGroupSet := make(map[int]bool, len(selectedGroupIDs))
	for _, gid := range selectedGroupIDs {
		selectedGroupSet[gid] = true
	}

	for _, fam := range families {
		if fam.FamilyType == "historical_alumni" {
			continue
		}
		if !shouldIncludeFamilyInOverview(fam, now) {
			continue
		}

		// Sort parents alphabetically by display first name, then surname (German collation)
		sortedParents := make([]models.Parent, len(fam.Parents))
		copy(sortedParents, fam.Parents)
		sort.SliceStable(sortedParents, func(i, j int) bool {
			fnA := strings.TrimSpace(sortedParents[i].FirstNameForAddressList)
			if fnA == "" {
				fnA = strings.TrimSpace(sortedParents[i].FirstName)
			}
			fnB := strings.TrimSpace(sortedParents[j].FirstNameForAddressList)
			if fnB == "" {
				fnB = strings.TrimSpace(sortedParents[j].FirstName)
			}
			if cmp := deCollate.CompareString(fnA, fnB); cmp != 0 {
				return cmp < 0
			}
			return deCollate.CompareString(strings.TrimSpace(sortedParents[i].LastName), strings.TrimSpace(sortedParents[j].LastName)) < 0
		})

		var p1Name, p2Name string
		var p1Phones, p2Phones []string
		if len(sortedParents) > 0 {
			p1Name = formatGroupOverviewParentName(sortedParents[0])
			p1Phones = formatGroupOverviewParentPhones(sortedParents[0], selectedPhoneTypes)
		}
		if len(sortedParents) > 1 {
			p2Name = formatGroupOverviewParentName(sortedParents[1])
			p2Phones = formatGroupOverviewParentPhones(sortedParents[1], selectedPhoneTypes)
		}

		for _, c := range fam.Children {
			if !shouldIncludeChildInOverview(c, now) {
				continue
			}
			currGrp, plannedGrp, _ := computeChildOverviewGroupStatus(c.GroupChanges, now)
			var targetGroup int
			if currGrp != nil {
				targetGroup = *currGrp
			} else if plannedGrp != nil {
				targetGroup = *plannedGrp
			}
			if targetGroup == 0 || !selectedGroupSet[targetGroup] {
				continue
			}

			cFirst := strings.TrimSpace(c.FirstNameForAddressList)
			if cFirst == "" {
				cFirst = strings.TrimSpace(c.FirstName)
			}
			cLast := strings.TrimSpace(c.LastName)

			rowsByGroup[targetGroup] = append(rowsByGroup[targetGroup], pdfgen.GroupOverviewChildRow{
				FirstName:       cFirst,
				LastName:        cLast,
				Parent1FullName: p1Name,
				Parent1Phones:   p1Phones,
				Parent2FullName: p2Name,
				Parent2Phones:   p2Phones,
			})
		}
	}

	pages := make([]pdfgen.GroupOverviewPage, 0, len(selectedGroupIDs))
	for _, gid := range selectedGroupIDs {
		rows := rowsByGroup[gid]
		sort.SliceStable(rows, func(i, j int) bool {
			if cmp := deCollate.CompareString(rows[i].LastName, rows[j].LastName); cmp != 0 {
				return cmp < 0
			}
			return deCollate.CompareString(rows[i].FirstName, rows[j].FirstName) < 0
		})
		pages = append(pages, pdfgen.GroupOverviewPage{
			GroupID: gid,
			Title:   labelByGroup[gid],
			Rows:    rows,
		})
	}
	return pages
}

func loadAppLogoBytes() []byte {
	candidates := make([]string, 0, 3)
	if envPath := strings.TrimSpace(os.Getenv("APP_LOGO_FILE")); envPath != "" {
		candidates = append(candidates, envPath)
	}
	candidates = append(candidates, "/etc/thweb/logo.png", "/etc/thweb/logo.jpg", "/etc/thweb/logo.jpeg")

	for _, p := range candidates {
		data, err := os.ReadFile(p)
		if err == nil && len(data) > 0 {
			return data
		}
		if envPath := strings.TrimSpace(os.Getenv("APP_LOGO_FILE")); p == envPath && err != nil && !os.IsNotExist(err) {
			log.Printf("[WARN] Failed to read APP_LOGO_FILE %q for PDF header: %v", p, err)
		}
	}
	return nil
}

// HandleGroupOverviewPDF generates the printable A4 landscape PDF for the selected contact groups.
func (s *Server) HandleGroupOverviewPDF(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	if user == nil || !user.HasPermission("contacts.print.group_overview") {
		http.Error(w, "Forbidden", http.StatusForbidden)
		return
	}

	var selectedGroupIDs []int
	var err error
	if r.URL.Query().Has("groups") {
		rawGroups := r.URL.Query().Get("groups")
		if strings.TrimSpace(rawGroups) == "" {
			httpErrorLog(w, r, "At least one group must be selected", http.StatusBadRequest, nil)
			return
		}
		selectedGroupIDs, err = parseGroupOverviewGroupsParam(rawGroups)
	} else {
		selectedGroupIDs, err = parseGroupOverviewGroupsParam("")
	}
	if err != nil {
		httpErrorLog(w, r, err.Error(), http.StatusBadRequest, err)
		return
	}

	var selectedPhoneTypes map[string]bool
	if r.URL.Query().Has("phone_types") {
		rawTypes := r.URL.Query().Get("phone_types")
		if strings.TrimSpace(rawTypes) == "" {
			httpErrorLog(w, r, "At least one phone type must be selected", http.StatusBadRequest, nil)
			return
		}
		selectedPhoneTypes, err = parseGroupOverviewPhoneTypesParam(rawTypes)
	} else {
		selectedPhoneTypes, err = parseGroupOverviewPhoneTypesParam("")
	}
	if err != nil {
		httpErrorLog(w, r, err.Error(), http.StatusBadRequest, err)
		return
	}

	families, err := s.Store.ListFamilies(r.Context())
	if err != nil {
		httpErrorLog(w, r, "Failed to list families for group overview PDF", http.StatusInternalServerError, err)
		return
	}

	now := time.Now()
	pages := buildGroupOverviewPages(families, selectedGroupIDs, selectedPhoneTypes, now)
	pdfBytes, err := pdfgen.GenerateGroupOverviewPDF(pages, now, pdfgen.GroupOverviewOptions{
		LogoData: loadAppLogoBytes(),
	})
	if err != nil {
		httpErrorLog(w, r, "Failed to generate group overview PDF", http.StatusInternalServerError, err)
		return
	}

	filename := fmt.Sprintf("Gruppenuebersicht_%s.pdf", now.Format("2006-01-02"))
	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`inline; filename="%s"`, filename))
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Length", strconv.Itoa(len(pdfBytes)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(pdfBytes)
}
