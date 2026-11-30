package ical

import (
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/pavolmarko/thweb-backend/internal/models"
)

const maxLineOctets = 75

var eventTypeLabelDe = map[string]string{
	"schliesszeit":       "Schließzeit Tollhaus",
	"feiertag":           "Feiertag",
	"ferien":             "Ferien / unterrichtsfreie Tage",
	"paedagogischer_tag": "Pädagogischer Tag",
	"ea_kleine_gruppe":   "Elternabend Kleine Gruppe",
	"ea_grosse_gruppe":   "Elternabend Große Gruppe",
	"ea_hort":            "Elternabend Hort",
	"ea_gesamt":          "Elternabend Gesamt",
	"ea_gesamt_and_mgv":  "Elternabend Gesamt & MGV",
	"putz_we":            "Putz-Wochenende",
	"bau_we":             "Bau-Wochenende",
	"garten_we":          "Garten-Wochenende",
	"laternenfest":       "Laternenfest",
	"weihnachtsfeier":    "Weihnachtsfeier",
	"sommerfest":         "Sommerfest",
	"cooking_duty":       "Kochdienst (Tollhaus)",
}

// EventDisplaySummary returns a human-readable German display title for a CalendarEvent.
func EventDisplaySummary(ev models.CalendarEvent) string {
	trimmedTitle := strings.TrimSpace(ev.Title)
	var summary string
	if ev.EventType == "custom" || ev.EventType == "feiertag" {
		if trimmedTitle != "" {
			summary = trimmedTitle
		} else if ev.EventType == "feiertag" {
			summary = "Feiertag"
		} else {
			summary = "Termin"
		}
	} else if base, ok := eventTypeLabelDe[ev.EventType]; ok {
		if trimmedTitle != "" && !strings.EqualFold(trimmedTitle, base) && !strings.EqualFold(trimmedTitle, "Kochdienst") {
			summary = fmt.Sprintf("%s (%s)", base, trimmedTitle)
		} else {
			summary = base
		}
	} else if trimmedTitle != "" {
		summary = trimmedTitle
	} else {
		summary = "Termin"
	}

	if ev.IsClosingDay() && !strings.HasPrefix(summary, "[TH Geschlossen] ") {
		summary = "[TH Geschlossen] " + summary
	}
	return summary
}

// EscapeText escapes text values according to RFC 5545 Section 3.3.11.
func EscapeText(s string) string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	s = strings.ReplaceAll(s, "\r", "\n")
	var b strings.Builder
	b.Grow(len(s) + 8)
	for _, r := range s {
		switch r {
		case '\\':
			b.WriteString(`\\`)
		case ';':
			b.WriteString(`\;`)
		case ',':
			b.WriteString(`\,`)
		case '\n':
			b.WriteString(`\n`)
		default:
			b.WriteRune(r)
		}
	}
	return b.String()
}

// FoldLine folds a content line to at most 75 octets per line using CRLF + space
// without splitting multi-byte UTF-8 runes, per RFC 5545 Section 3.1.
func FoldLine(line string) string {
	if len(line) <= maxLineOctets {
		return line + "\r\n"
	}
	var b strings.Builder
	b.Grow(len(line) + (len(line)/maxLineOctets+2)*3)

	lineOctets := 0
	limit := maxLineOctets
	for i := 0; i < len(line); {
		_, size := utf8.DecodeRuneInString(line[i:])
		if lineOctets+size > limit && lineOctets > 0 {
			b.WriteString("\r\n ")
			lineOctets = 1 // leading space counts as 1 octet on continuation line
			limit = maxLineOctets
		}
		b.WriteString(line[i : i+size])
		lineOctets += size
		i += size
	}
	b.WriteString("\r\n")
	return b.String()
}

func formatCompactDate(isoDate string) (string, time.Time, error) {
	t, err := time.Parse("2006-01-02", strings.TrimSpace(isoDate))
	if err != nil {
		return "", time.Time{}, err
	}
	return t.Format("20060102"), t, nil
}

func parseHHMM(hhmm string) (int, int, bool) {
	parts := strings.Split(strings.TrimSpace(hhmm), ":")
	if len(parts) < 2 {
		return 0, 0, false
	}
	var h, m int
	if _, err := fmt.Sscanf(parts[0], "%d", &h); err != nil || h < 0 || h > 23 {
		return 0, 0, false
	}
	if _, err := fmt.Sscanf(parts[1], "%d", &m); err != nil || m < 0 || m > 59 {
		return 0, 0, false
	}
	return h, m, true
}

// EventUID returns a stable RFC 5545 UID for the given event.
func EventUID(ev models.CalendarEvent, parentID, employeeID *uuid.UUID) string {
	if ev.EventType == string(models.UpcomingEventCookingDuty) {
		ownerID := "user"
		if parentID != nil && *parentID != uuid.Nil {
			ownerID = parentID.String()
		} else if employeeID != nil && *employeeID != uuid.Nil {
			ownerID = employeeID.String()
		}
		return fmt.Sprintf("cooking-%s-%s@tollhaus.app", ev.StartDate, ownerID)
	}
	if ev.ID != uuid.Nil {
		return fmt.Sprintf("%s@tollhaus.app", ev.ID.String())
	}
	det := uuid.NewSHA1(uuid.NameSpaceOID, []byte(ev.EventType+":"+ev.StartDate+":"+ev.Title))
	return fmt.Sprintf("%s@tollhaus.app", det.String())
}

// RenderCalendar renders a slice of CalendarEvents into an RFC 5545 VCALENDAR payload.
func RenderCalendar(events []models.CalendarEvent, now time.Time, parentID, employeeID *uuid.UUID, givenName ...string) string {
	if now.IsZero() {
		now = time.Now().UTC()
	} else {
		now = now.UTC()
	}
	nowStamp := now.Format("20060102T150405Z")

	calName := "Tollhaus"
	if len(givenName) > 0 && strings.TrimSpace(givenName[0]) != "" {
		calName = fmt.Sprintf("Tollhaus (%s)", strings.TrimSpace(givenName[0]))
	}

	var b strings.Builder
	writeProp := func(line string) {
		b.WriteString(FoldLine(line))
	}

	writeProp("BEGIN:VCALENDAR")
	writeProp("VERSION:2.0")
	writeProp("PRODID:-//Tollhaus Stuttgart//thweb//DE")
	writeProp("CALSCALE:GREGORIAN")
	writeProp("METHOD:PUBLISH")
	writeProp("NAME:" + EscapeText(calName))
	writeProp("X-WR-CALNAME:" + EscapeText(calName))
	writeProp("X-WR-TIMEZONE:Europe/Berlin")
	writeProp("REFRESH-INTERVAL;VALUE=DURATION:PT1H")
	writeProp("X-PUBLISHED-TTL:PT1H")

	// Standard VTIMEZONE block for Europe/Berlin
	writeProp("BEGIN:VTIMEZONE")
	writeProp("TZID:Europe/Berlin")
	writeProp("X-LIC-LOCATION:Europe/Berlin")
	writeProp("BEGIN:DAYLIGHT")
	writeProp("TZOFFSETFROM:+0100")
	writeProp("TZOFFSETTO:+0200")
	writeProp("TZNAME:CEST")
	writeProp("DTSTART:19700329T020000")
	writeProp("RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU")
	writeProp("END:DAYLIGHT")
	writeProp("BEGIN:STANDARD")
	writeProp("TZOFFSETFROM:+0200")
	writeProp("TZOFFSETTO:+0100")
	writeProp("TZNAME:CET")
	writeProp("DTSTART:19701025T030000")
	writeProp("RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU")
	writeProp("END:STANDARD")
	writeProp("END:VTIMEZONE")

	locBerlin, err := time.LoadLocation("Europe/Berlin")
	if err != nil {
		locBerlin = time.UTC
	}

	for _, ev := range events {
		startCompact, startDt, err := formatCompactDate(ev.StartDate)
		if err != nil {
			continue
		}
		endDateStr := strings.TrimSpace(ev.EndDate)
		if endDateStr == "" {
			endDateStr = ev.StartDate
		}
		_, endDt, err := formatCompactDate(endDateStr)
		if err != nil || endDt.Before(startDt) {
			endDt = startDt
		}

		writeProp("BEGIN:VEVENT")
		writeProp("UID:" + EventUID(ev, parentID, employeeID))

		stamp := nowStamp
		if !ev.UpdatedAt.IsZero() {
			stamp = ev.UpdatedAt.UTC().Format("20060102T150405Z")
		} else if !ev.CreatedAt.IsZero() {
			stamp = ev.CreatedAt.UTC().Format("20060102T150405Z")
		}
		writeProp("DTSTAMP:" + stamp)
		writeProp("LAST-MODIFIED:" + stamp)

		hasTimedStart := false
		var startH, startM int
		if ev.StartTime != nil && strings.TrimSpace(*ev.StartTime) != "" {
			startH, startM, hasTimedStart = parseHHMM(*ev.StartTime)
		}

		if hasTimedStart {
			startLocal := time.Date(startDt.Year(), startDt.Month(), startDt.Day(), startH, startM, 0, 0, locBerlin)
			var endLocal time.Time
			if ev.EndTime != nil && strings.TrimSpace(*ev.EndTime) != "" {
				if endH, endM, ok := parseHHMM(*ev.EndTime); ok {
					endLocal = time.Date(endDt.Year(), endDt.Month(), endDt.Day(), endH, endM, 0, 0, locBerlin)
				}
			}
			if endLocal.IsZero() || !endLocal.After(startLocal) {
				endLocal = startLocal.Add(2 * time.Hour)
			}
			writeProp("DTSTART;TZID=Europe/Berlin:" + startLocal.Format("20060102T150405"))
			writeProp("DTEND;TZID=Europe/Berlin:" + endLocal.Format("20060102T150405"))
		} else {
			// RFC 5545 all-day event: DTEND is exclusive (end_date + 1 day)
			exclusiveEnd := endDt.AddDate(0, 0, 1).Format("20060102")
			writeProp("DTSTART;VALUE=DATE:" + startCompact)
			writeProp("DTEND;VALUE=DATE:" + exclusiveEnd)
		}

		summary := EventDisplaySummary(ev)
		writeProp("SUMMARY:" + EscapeText(summary))

		desc := strings.TrimSpace(ev.Description)
		if ev.IsClosingDay() {
			if desc != "" {
				desc = "Einrichtung geschlossen (Schließtag)\n\n" + desc
			} else {
				desc = "Einrichtung geschlossen (Schließtag)"
			}
		}
		if desc != "" {
			writeProp("DESCRIPTION:" + EscapeText(desc))
		}

		loc := strings.TrimSpace(ev.Location)
		if loc != "" {
			writeProp("LOCATION:" + EscapeText(loc))
		}

		writeProp("END:VEVENT")
	}

	writeProp("END:VCALENDAR")
	return b.String()
}
