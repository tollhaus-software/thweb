package api

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/pavolmarko/thweb-backend/internal/auth"
	"github.com/pavolmarko/thweb-backend/internal/pdfgen"
)

type mealPlanWeeklyPDFRequest struct {
	Week      string                       `json:"week"`
	Overrides map[string]map[string]string `json:"overrides,omitempty"`
	Locale    string                       `json:"locale,omitempty"`
}

func mondayOfISOWeek(d time.Time) time.Time {
	day := time.Date(d.Year(), d.Month(), d.Day(), 0, 0, 0, 0, time.UTC)
	diff := (int(day.Weekday()) + 6) % 7
	return day.AddDate(0, 0, -diff)
}

func defaultMealPlanMonday(now time.Time) time.Time {
	loc, err := time.LoadLocation("Europe/Berlin")
	if err == nil {
		now = now.In(loc)
	}
	mon := mondayOfISOWeek(now)
	if now.Weekday() == time.Thursday || now.Weekday() == time.Friday {
		return mon.AddDate(0, 0, 7)
	}
	return mon
}

func applyMealPlanOverrides(baseComponents []string, dayOverrides map[string]string) []string {
	var cleanedBase []string
	for _, c := range baseComponents {
		if strings.TrimSpace(c) != "" {
			cleanedBase = append(cleanedBase, c)
		}
	}

	if len(cleanedBase) > 0 {
		out := make([]string, 0, len(cleanedBase))
		for idx, orig := range cleanedBase {
			val := orig
			if dayOverrides != nil {
				if ov, ok := dayOverrides[strconv.Itoa(idx)]; ok {
					val = ov
				}
			}
			if strings.TrimSpace(val) != "" {
				out = append(out, val)
			}
		}
		return out
	}

	if len(dayOverrides) == 0 {
		return nil
	}

	type indexedVal struct {
		idx int
		val string
	}
	var extras []indexedVal
	for k, v := range dayOverrides {
		n, err := strconv.Atoi(strings.TrimSpace(k))
		if err != nil {
			continue
		}
		if strings.TrimSpace(v) != "" {
			extras = append(extras, indexedVal{idx: n, val: v})
		}
	}
	sort.Slice(extras, func(i, j int) bool { return extras[i].idx < extras[j].idx })

	out := make([]string, 0, len(extras))
	for _, e := range extras {
		out = append(out, e.val)
	}
	return out
}

func buildMealPlanWeekPDFData(
	monday time.Time,
	componentsByDate map[string][]string,
	overrides map[string]map[string]string,
	locale string,
) pdfgen.MealPlanWeekPDFData {
	isEn := strings.EqualFold(strings.TrimSpace(locale), "en")
	dayNamesDe := [5]string{"Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag"}
	dayNamesEn := [5]string{"Monday", "Tuesday", "Wednesday", "Thursday", "Friday"}

	_, isoWeek := monday.ISOWeek()
	friday := monday.AddDate(0, 0, 4)

	var title, weekLabel, emptyLabel string
	if isEn {
		title = "Meal Plan"
		weekLabel = fmt.Sprintf(
			"CW %d · %02d/%02d – %02d/%02d/%04d",
			isoWeek,
			monday.Month(), monday.Day(),
			friday.Month(), friday.Day(), friday.Year(),
		)
		emptyLabel = "No meals planned"
	} else {
		title = "Speiseplan"
		weekLabel = fmt.Sprintf(
			"KW %d · %02d.%02d. – %02d.%02d.%04d",
			isoWeek,
			monday.Day(), monday.Month(),
			friday.Day(), friday.Month(), friday.Year(),
		)
		emptyLabel = "Kein Speiseplan eingetragen"
	}

	days := make([]pdfgen.MealPlanDayColumn, 5)
	for offset := 0; offset < 5; offset++ {
		d := monday.AddDate(0, 0, offset)
		dateKey := d.Format("2006-01-02")

		var dayName, dateLabel string
		if isEn {
			dayName = dayNamesEn[offset]
			dateLabel = fmt.Sprintf("%02d/%02d", d.Month(), d.Day())
		} else {
			dayName = dayNamesDe[offset]
			dateLabel = fmt.Sprintf("%02d.%02d.", d.Day(), d.Month())
		}

		effective := applyMealPlanOverrides(componentsByDate[dateKey], overrides[dateKey])
		days[offset] = pdfgen.MealPlanDayColumn{
			DayName:        dayName,
			DateLabel:      dateLabel,
			MealComponents: effective,
		}
	}

	return pdfgen.MealPlanWeekPDFData{
		Title:         title,
		WeekLabel:     weekLabel,
		EmptyDayLabel: emptyLabel,
		Days:          days,
	}
}

// HandleMealPlanWeeklyPDF generates the printable A4 landscape PDF for a weekly meal plan (Mon-Fri).
// Supports both GET (?week=YYYY-MM-DD) and POST (JSON body with optional session overrides).
func (s *Server) HandleMealPlanWeeklyPDF(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	if user == nil || (!user.HasPermission("mealplan.view") && !user.HasPermission("dashboard.use")) {
		http.Error(w, "Forbidden", http.StatusForbidden)
		return
	}

	reqData := mealPlanWeeklyPDFRequest{
		Week:   strings.TrimSpace(r.URL.Query().Get("week")),
		Locale: strings.TrimSpace(r.URL.Query().Get("locale")),
	}

	if r.Method == http.MethodPost && r.Body != nil {
		body, err := io.ReadAll(io.LimitReader(r.Body, 256*1024))
		if err != nil {
			httpErrorLog(w, r, "Failed to read request body", http.StatusBadRequest, err)
			return
		}
		if len(strings.TrimSpace(string(body))) > 0 {
			var parsed mealPlanWeeklyPDFRequest
			if err := json.Unmarshal(body, &parsed); err != nil {
				httpErrorLog(w, r, "Invalid JSON request body", http.StatusBadRequest, err)
				return
			}
			if strings.TrimSpace(parsed.Week) != "" {
				reqData.Week = strings.TrimSpace(parsed.Week)
			}
			if strings.TrimSpace(parsed.Locale) != "" {
				reqData.Locale = strings.TrimSpace(parsed.Locale)
			}
			if parsed.Overrides != nil {
				reqData.Overrides = parsed.Overrides
			}
		}
	}

	var monday time.Time
	if reqData.Week == "" {
		monday = defaultMealPlanMonday(time.Now())
	} else {
		parsedDate, err := time.Parse("2006-01-02", reqData.Week)
		if err != nil {
			httpErrorLog(w, r, "Invalid week date format, expected YYYY-MM-DD", http.StatusBadRequest, err)
			return
		}
		monday = mondayOfISOWeek(parsedDate)
	}

	componentsByDate := make(map[string][]string, 5)
	for offset := 0; offset < 5; offset++ {
		d := monday.AddDate(0, 0, offset)
		dateKey := d.Format("2006-01-02")
		plan, err := s.Store.GetMealPlanDay(r.Context(), d)
		if err != nil {
			httpErrorLog(w, r, "Failed to load weekly meal plan for PDF", http.StatusInternalServerError, err)
			return
		}
		if plan != nil {
			componentsByDate[dateKey] = plan.MealComponents
		}
	}

	pdfData := buildMealPlanWeekPDFData(monday, componentsByDate, reqData.Overrides, reqData.Locale)
	pdfBytes, err := pdfgen.GenerateMealPlanWeeklyPDF(pdfData, pdfgen.MealPlanPDFOptions{
		LogoData: loadAppLogoBytes(),
	})
	if err != nil {
		httpErrorLog(w, r, "Failed to generate weekly meal plan PDF", http.StatusInternalServerError, err)
		return
	}

	_, isoWeek := monday.ISOWeek()
	filename := fmt.Sprintf("Speiseplan_KW%02d_%s.pdf", isoWeek, monday.Format("2006-01-02"))
	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`inline; filename="%s"`, filename))
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Length", strconv.Itoa(len(pdfBytes)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(pdfBytes)
}
