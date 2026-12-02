package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/pavolmarko/thweb-backend/internal/auth"
	"github.com/pavolmarko/thweb-backend/internal/models"
)

func TestHandleGroupOverviewPDF_PermissionsAndValidation(t *testing.T) {
	s := &Server{}

	t.Run("forbidden without user", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/contacts/group-overview.pdf", nil)
		rec := httptest.NewRecorder()
		s.HandleGroupOverviewPDF(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("got status %d, want %d", rec.Code, http.StatusForbidden)
		}
	})

	t.Run("forbidden without contacts.print.group_overview", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/contacts/group-overview.pdf", nil)
		user := &models.UserWithPermissions{
			Email:                "parent@example.com",
			EffectivePermissions: []string{"contacts.all.read"},
		}
		req = req.WithContext(context.WithValue(req.Context(), auth.UserContextKey, user))
		rec := httptest.NewRecorder()
		s.HandleGroupOverviewPDF(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("got status %d, want %d", rec.Code, http.StatusForbidden)
		}
	})

	allowedUser := &models.UserWithPermissions{
		Email:                "caregiver@example.com",
		EffectivePermissions: []string{"contacts.print.group_overview"},
	}

	invalidCases := []string{
		"/api/contacts/group-overview.pdf?groups=",
		"/api/contacts/group-overview.pdf?groups=99",
		"/api/contacts/group-overview.pdf?groups=abc",
		"/api/contacts/group-overview.pdf?phone_types=",
		"/api/contacts/group-overview.pdf?phone_types=fax",
	}
	for _, target := range invalidCases {
		t.Run("bad_request_"+target, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, target, nil)
			req = req.WithContext(context.WithValue(req.Context(), auth.UserContextKey, allowedUser))
			rec := httptest.NewRecorder()
			s.HandleGroupOverviewPDF(rec, req)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("GET %s got status %d, want %d", target, rec.Code, http.StatusBadRequest)
			}
		})
	}
}

func TestBuildGroupOverviewPages_SortingAndFiltering(t *testing.T) {
	now := time.Date(2026, 6, 15, 12, 0, 0, 0, time.UTC)
	past := time.Date(2024, 1, 1, 0, 0, 0, 0, time.UTC)
	exited := time.Date(2025, 1, 1, 0, 0, 0, 0, time.UTC)

	families := []models.Family{
		{
			ID:         uuid.New(),
			FamilyType: "active",
			Parents: []models.Parent{
				{
					ID:                      uuid.New(),
					FirstName:               "Marge",
					FirstNameForAddressList: "Marge",
					LastName:                "Simpson",
					Phones: models.MultiValueList{
						{Value: "0171 111111", Type: "mobile", AddressList: true},
						{Value: "089 222222", Type: "landline", AddressList: true},
						{Value: "089 777777", Type: "landline", AddressList: false},
					},
				},
				{
					ID:        uuid.New(),
					FirstName: "Homer",
					LastName:  "Simpson",
					Phones: models.MultiValueList{
						{Value: "0171 333333", Type: "mobile", AddressList: true},
						{Value: "089 444444", Type: "work", AddressList: true},
						{Value: "089 999999", Type: "work", AddressList: false},
					},
				},
			},
			Children: []models.Child{
				{
					ID:                      uuid.New(),
					FirstName:               "Margaret",
					FirstNameForAddressList: "Maggie",
					LastName:                "Simpson",
					GroupChanges: []models.ChildGroupChange{
						{ID: uuid.New(), ChangeDate: past, TargetGroup: 1},
					},
				},
				{
					ID:        uuid.New(),
					FirstName: "Bart",
					LastName:  "Simpson",
					GroupChanges: []models.ChildGroupChange{
						{ID: uuid.New(), ChangeDate: past, TargetGroup: 1},
						{ID: uuid.New(), ChangeDate: exited, TargetGroup: 0},
					},
				},
			},
		},
		{
			ID:         uuid.New(),
			FamilyType: "active",
			Parents: []models.Parent{
				{
					ID:        uuid.New(),
					FirstName: "Lois",
					LastName:  "Griffin",
					Phones: models.MultiValueList{
						{Value: "0172 555555", Type: "mobile", AddressList: true},
					},
				},
			},
			Children: []models.Child{
				{
					ID:        uuid.New(),
					FirstName: "Stewie",
					LastName:  "Griffin",
					GroupChanges: []models.ChildGroupChange{
						{ID: uuid.New(), ChangeDate: past, TargetGroup: 2},
					},
				},
			},
		},
	}

	// All groups and all phone types
	pages := buildGroupOverviewPages(
		families,
		[]int{1, 2, 3},
		map[string]bool{"mobile": true, "landline": true, "work": true},
		now,
	)
	if len(pages) != 3 {
		t.Fatalf("expected 3 pages, got %d", len(pages))
	}
	if pages[0].Title != "Kleine Gruppe" || len(pages[0].Rows) != 1 {
		t.Fatalf("unexpected page 0: %+v", pages[0])
	}
	row := pages[0].Rows[0]
	if row.FirstName != "Maggie" || row.LastName != "Simpson" {
		t.Fatalf("unexpected child name: %+v", row)
	}
	// Parents sorted alphabetically: Homer before Marge
	if row.Parent1FullName != "Homer Simpson" || row.Parent2FullName != "Marge Simpson" {
		t.Fatalf("unexpected parent ordering: p1=%q p2=%q", row.Parent1FullName, row.Parent2FullName)
	}
	if !reflect.DeepEqual(row.Parent1Phones, []string{"0171 333333", "089 444444"}) {
		t.Fatalf("unexpected parent 1 phones: %v", row.Parent1Phones)
	}
	if !reflect.DeepEqual(row.Parent2Phones, []string{"0171 111111", "089 222222"}) {
		t.Fatalf("unexpected parent 2 phones: %v", row.Parent2Phones)
	}
	if pages[1].Title != "Grosse Gruppe" || len(pages[1].Rows) != 1 || pages[1].Rows[0].FirstName != "Stewie" {
		t.Fatalf("unexpected page 1: %+v", pages[1])
	}
	if pages[2].Title != "Hort" || len(pages[2].Rows) != 0 {
		t.Fatalf("unexpected page 2: %+v", pages[2])
	}

	// Filter to Kleine Gruppe + mobile only
	filtered := buildGroupOverviewPages(
		families,
		[]int{1},
		map[string]bool{"mobile": true},
		now,
	)
	if len(filtered) != 1 {
		t.Fatalf("expected 1 page, got %d", len(filtered))
	}
	if !reflect.DeepEqual(filtered[0].Rows[0].Parent1Phones, []string{"0171 333333"}) {
		t.Fatalf("unexpected filtered parent 1 phones: %v", filtered[0].Rows[0].Parent1Phones)
	}
	if !reflect.DeepEqual(filtered[0].Rows[0].Parent2Phones, []string{"0171 111111"}) {
		t.Fatalf("unexpected filtered parent 2 phones: %v", filtered[0].Rows[0].Parent2Phones)
	}
}
