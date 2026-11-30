package ical

import (
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/pavolmarko/thweb-backend/internal/models"
)

func strPtr(s string) *string {
	return &s
}

func TestEscapeText(t *testing.T) {
	in := "Line 1, with comma; semicolon\\backslash\r\nLine 2\nLine 3"
	got := EscapeText(in)
	want := `Line 1\, with comma\; semicolon\\backslash\nLine 2\nLine 3`
	if got != want {
		t.Fatalf("EscapeText(%q) = %q, want %q", in, got, want)
	}
}

func TestFoldLine_OctetLimitAndUTF8Safety(t *testing.T) {
	longLine := "DESCRIPTION:" + strings.Repeat("ÄÖÜß-Tollhaus-", 10)
	folded := FoldLine(longLine)

	if !strings.HasSuffix(folded, "\r\n") {
		t.Fatalf("expected folded line to end with CRLF")
	}

	rawLines := strings.Split(strings.TrimSuffix(folded, "\r\n"), "\r\n")
	if len(rawLines) < 2 {
		t.Fatalf("expected line to be folded into multiple lines, got %d", len(rawLines))
	}

	var unfolded strings.Builder
	for i, l := range rawLines {
		if len(l) > 75 {
			t.Errorf("line %d exceeds 75 octets: len=%d (%q)", i, len(l), l)
		}
		if !utf8.ValidString(l) {
			t.Errorf("line %d contains invalid UTF-8 after folding: %q", i, l)
		}
		if i > 0 {
			if !strings.HasPrefix(l, " ") {
				t.Errorf("continuation line %d missing leading space: %q", i, l)
			}
			unfolded.WriteString(l[1:])
		} else {
			unfolded.WriteString(l)
		}
	}
	if unfolded.String() != longLine {
		t.Errorf("unfolded line mismatch:\ngot:  %q\nwant: %q", unfolded.String(), longLine)
	}
}

func TestRenderCalendar_AllDayTimedAndCookingEvents(t *testing.T) {
	now := time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC)
	ev1ID := uuid.MustParse("11111111-2222-3333-4444-555555555555")
	ev2ID := uuid.MustParse("66666666-7777-8888-9999-aaaaaaaaaaaa")
	parentID := uuid.MustParse("bbbbbbbb-cccc-dddd-eeee-ffffffffffff")

	events := []models.CalendarEvent{
		{
			ID:               ev1ID,
			EventType:        "schliesszeit",
			StartDate:        "2026-12-24",
			EndDate:          "2026-12-31",
			IsFacilityClosed: true,
			UpdatedAt:        now,
		},
		{
			ID:          ev2ID,
			EventType:   "ea_kleine_gruppe",
			StartDate:   "2026-12-01",
			EndDate:     "2026-12-01",
			StartTime:   strPtr("19:30"),
			Description: "Gruppenraum unten, Bitte Hausschuhe mitbringen",
			Location:    "Tollhaus Stuttgart",
			UpdatedAt:   now,
		},
		{
			ID:          uuid.New(),
			EventType:   "cooking_duty",
			Title:       "Kochdienst",
			Description: "Spätzle, Linsen",
			StartDate:   "2026-12-05",
			EndDate:     "2026-12-05",
		},
	}

	ics := RenderCalendar(events, now, &parentID, nil, "Clara")

	mustContain := []string{
		"BEGIN:VCALENDAR\r\n",
		"PRODID:-//Tollhaus Stuttgart//thweb//DE\r\n",
		"NAME:Tollhaus (Clara)\r\n",
		"X-WR-CALNAME:Tollhaus (Clara)\r\n",
		"BEGIN:VTIMEZONE\r\n",
		"TZID:Europe/Berlin\r\n",
		// Event 1: multi-day schliesszeit (exclusive DTEND = 20270101)
		"UID:11111111-2222-3333-4444-555555555555@tollhaus.app\r\n",
		"DTSTART;VALUE=DATE:20261224\r\n",
		"DTEND;VALUE=DATE:20270101\r\n",
		"SUMMARY:[TH Geschlossen] Schließzeit Tollhaus\r\n",
		// Event 2: timed event with default +2h end time
		"UID:66666666-7777-8888-9999-aaaaaaaaaaaa@tollhaus.app\r\n",
		"DTSTART;TZID=Europe/Berlin:20261201T193000\r\n",
		"DTEND;TZID=Europe/Berlin:20261201T213000\r\n",
		"SUMMARY:Elternabend Kleine Gruppe\r\n",
		"LOCATION:Tollhaus Stuttgart\r\n",
		// Event 3: personal cooking duty with stable cooking-<date>-<parentID> UID
		"UID:cooking-2026-12-05-bbbbbbbb-cccc-dddd-eeee-ffffffffffff@tollhaus.app\r\n",
		"DTSTART;VALUE=DATE:20261205\r\n",
		"DTEND;VALUE=DATE:20261206\r\n",
		"SUMMARY:Kochdienst (Tollhaus)\r\n",
		"DESCRIPTION:Spätzle\\, Linsen\r\n",
		"END:VCALENDAR\r\n",
	}

	for _, needle := range mustContain {
		if !strings.Contains(ics, needle) {
			t.Errorf("expected rendered ICS to contain %q, got:\n%s", needle, ics)
		}
	}
}
