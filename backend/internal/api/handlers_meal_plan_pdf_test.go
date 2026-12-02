package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/pavolmarko/thweb-backend/internal/auth"
	"github.com/pavolmarko/thweb-backend/internal/models"
)

func TestHandleMealPlanWeeklyPDF_PermissionsAndValidation(t *testing.T) {
	s := &Server{}

	t.Run("forbidden without user", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/mealplan/weekly.pdf", nil)
		rec := httptest.NewRecorder()
		s.HandleMealPlanWeeklyPDF(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("got status %d, want %d", rec.Code, http.StatusForbidden)
		}
	})

	t.Run("forbidden without mealplan.view or dashboard.use", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/mealplan/weekly.pdf", nil)
		user := &models.UserWithPermissions{
			Email:                "viewer@example.com",
			EffectivePermissions: []string{"contacts.all.read"},
		}
		req = req.WithContext(context.WithValue(req.Context(), auth.UserContextKey, user))
		rec := httptest.NewRecorder()
		s.HandleMealPlanWeeklyPDF(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("got status %d, want %d", rec.Code, http.StatusForbidden)
		}
	})

	allowedUser := &models.UserWithPermissions{
		Email:                "cook@example.com",
		EffectivePermissions: []string{"mealplan.view"},
	}

	t.Run("invalid week query returns 400", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/mealplan/weekly.pdf?week=not-a-date", nil)
		req = req.WithContext(context.WithValue(req.Context(), auth.UserContextKey, allowedUser))
		rec := httptest.NewRecorder()
		s.HandleMealPlanWeeklyPDF(rec, req)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("got status %d, want %d", rec.Code, http.StatusBadRequest)
		}
	})

	t.Run("invalid json body returns 400", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodPost, "/api/mealplan/weekly.pdf", strings.NewReader("{bad json"))
		req = req.WithContext(context.WithValue(req.Context(), auth.UserContextKey, allowedUser))
		rec := httptest.NewRecorder()
		s.HandleMealPlanWeeklyPDF(rec, req)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("got status %d, want %d", rec.Code, http.StatusBadRequest)
		}
	})
}

func TestBuildMealPlanWeekPDFData_AndOverrides(t *testing.T) {
	// Wednesday 2026-10-21 normalizes to Monday 2026-10-19 (KW 43)
	mon := mondayOfISOWeek(time.Date(2026, 10, 21, 0, 0, 0, 0, time.UTC))
	if mon.Format("2006-01-02") != "2026-10-19" {
		t.Fatalf("expected Monday 2026-10-19, got %s", mon.Format("2006-01-02"))
	}

	components := map[string][]string{
		"2026-10-19": {"Linsensuppe", "Bauernbrot"},
		"2026-10-20": nil,
	}
	overrides := map[string]map[string]string{
		"2026-10-19": {"0": "Feine Linsensuppe mit Würstchen"},
		"2026-10-20": {"0": "Kartoffelpuffer mit Apfelmus"},
	}

	data := buildMealPlanWeekPDFData(mon, components, overrides, "de")
	if data.Title != "Speiseplan" {
		t.Fatalf("expected title Speiseplan, got %q", data.Title)
	}
	if data.WeekLabel != "KW 43 · 19.10. – 23.10.2026" {
		t.Fatalf("unexpected WeekLabel %q", data.WeekLabel)
	}
	if len(data.Days) != 5 {
		t.Fatalf("expected 5 days, got %d", len(data.Days))
	}
	if data.Days[0].DayName != "Montag" || data.Days[0].DateLabel != "19.10." {
		t.Fatalf("unexpected day 0 header: %+v", data.Days[0])
	}
	if !reflect.DeepEqual(data.Days[0].MealComponents, []string{"Feine Linsensuppe mit Würstchen", "Bauernbrot"}) {
		t.Fatalf("unexpected day 0 meals: %v", data.Days[0].MealComponents)
	}
	if !reflect.DeepEqual(data.Days[1].MealComponents, []string{"Kartoffelpuffer mit Apfelmus"}) {
		t.Fatalf("unexpected day 1 override meals: %v", data.Days[1].MealComponents)
	}
	if len(data.Days[2].MealComponents) != 0 {
		t.Fatalf("expected day 2 to have no meals, got %v", data.Days[2].MealComponents)
	}
}
