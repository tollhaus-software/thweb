package pdfgen

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"testing"
)

func TestGenerateMealPlanWeeklyPDF_BasicAndLogo(t *testing.T) {
	img := image.NewRGBA(image.Rect(0, 0, 120, 20))
	for y := 0; y < 20; y++ {
		for x := 0; x < 120; x++ {
			img.Set(x, y, color.RGBA{R: 15, G: 23, B: 42, A: 255})
		}
	}
	var pngBuf bytes.Buffer
	if err := png.Encode(&pngBuf, img); err != nil {
		t.Fatalf("failed to encode test PNG: %v", err)
	}

	pdfBytes, err := GenerateMealPlanWeeklyPDF(MealPlanWeekPDFData{
		Title:     "Speiseplan",
		WeekLabel: "KW 43 · 19.10. – 23.10.2026",
		Days: []MealPlanDayColumn{
			{DayName: "Montag", DateLabel: "19.10.", MealComponents: []string{"Linsensuppe", "Bauernbrot"}},
			{DayName: "Dienstag", DateLabel: "20.10.", MealComponents: nil},
			{DayName: "Mittwoch", DateLabel: "21.10.", MealComponents: []string{"Kartoffelpuffer mit Apfelmus", "Rohkostteller"}},
			{DayName: "Donnerstag", DateLabel: "22.10.", MealComponents: []string{"Spaghetti Bolognese", "Grüner Salat", "Obstsalat"}},
			{DayName: "Freitag", DateLabel: "23.10.", MealComponents: []string{"Gemüse-Reispfanne"}},
		},
	}, MealPlanPDFOptions{LogoData: pngBuf.Bytes()})
	if err != nil {
		t.Fatalf("GenerateMealPlanWeeklyPDF returned error: %v", err)
	}
	if !bytes.HasPrefix(pdfBytes, []byte("%PDF-")) {
		t.Fatalf("expected %%PDF- prefix")
	}
	if got := countPDFPages(pdfBytes); got != 1 {
		t.Fatalf("expected 1 PDF page, got %d", got)
	}
	if !bytes.Contains(pdfBytes, []byte("/Subtype /Image")) {
		t.Fatalf("expected embedded logo image in weekly meal plan PDF")
	}
}

func TestGenerateMealPlanWeeklyPDF_EmptyDaysReturnsError(t *testing.T) {
	if _, err := GenerateMealPlanWeeklyPDF(MealPlanWeekPDFData{}); err == nil {
		t.Fatalf("expected error when no days provided")
	}
}
