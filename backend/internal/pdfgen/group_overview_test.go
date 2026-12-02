package pdfgen

import (
	"bytes"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"testing"
	"time"

	"github.com/go-pdf/fpdf"
	"golang.org/x/image/font/gofont/gobold"
)

func countPDFPages(data []byte) int {
	// fpdf emits "/Type /Page" (distinct from "/Type /Pages") once per page.
	return bytes.Count(data, []byte("/Type /Page\n")) + bytes.Count(data, []byte("/Type /Page ")) + bytes.Count(data, []byte("/Type /Page/"))
}

func TestGenerateGroupOverviewPDF_MultiGroupAndEmptyGroup(t *testing.T) {
	pages := []GroupOverviewPage{
		{
			GroupID: 1,
			Title:   "Kleine Gruppe",
			Rows: []GroupOverviewChildRow{
				{
					FirstName:       "Mäggie",
					LastName:        "Müller-Schröder",
					Parent1FullName: "Homer Müller",
					Parent1Phones:   []string{"0171 333333", "089 444444"},
					Parent2FullName: "Marge Schröder",
					Parent2Phones:   []string{"0171 111111"},
				},
			},
		},
		{
			GroupID: 2,
			Title:   "Grosse Gruppe",
			Rows:    nil, // empty group
		},
		{
			GroupID: 3,
			Title:   "Hort",
			Rows: []GroupOverviewChildRow{
				{
					FirstName:       "Lukas",
					LastName:        "Weiß",
					Parent1FullName: "Jürgen Weiß",
					Parent1Phones:   []string{"0172 999888"},
				},
			},
		},
	}

	data, err := GenerateGroupOverviewPDF(pages, time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatalf("GenerateGroupOverviewPDF returned error: %v", err)
	}
	if !bytes.HasPrefix(data, []byte("%PDF-")) {
		t.Fatalf("expected %%PDF- prefix, got %q", string(data[:min(16, len(data))]))
	}
	if got := countPDFPages(data); got != 3 {
		t.Fatalf("expected 3 PDF pages, got %d", got)
	}
}

func TestGenerateGroupOverviewPDF_LargeGroupFitsSinglePage(t *testing.T) {
	rows := make([]GroupOverviewChildRow, 0, 35)
	for i := 0; i < 35; i++ {
		rows = append(rows, GroupOverviewChildRow{
			FirstName:       fmt.Sprintf("Maximilian-%02d", i+1),
			LastName:        "Mustermann-Langname",
			Parent1FullName: "Anna-Lena Mustermann-Langname",
			Parent1Phones:   []string{"0171 12345678", "089 87654321"},
			Parent2FullName: "Christoph Mustermann-Langname",
			Parent2Phones:   []string{"0172 55556666"},
		})
	}

	data, err := GenerateGroupOverviewPDF([]GroupOverviewPage{
		{GroupID: 1, Title: "Kleine Gruppe", Rows: rows},
	}, time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatalf("GenerateGroupOverviewPDF failed for large group: %v", err)
	}
	if got := countPDFPages(data); got != 1 {
		t.Fatalf("expected large group to fit on 1 page, got %d pages", got)
	}
}

func TestGenerateGroupOverviewPDF_EmptyPagesReturnsError(t *testing.T) {
	if _, err := GenerateGroupOverviewPDF(nil, time.Now()); err == nil {
		t.Fatalf("expected error when no pages are provided")
	}
}

func TestWrapCellText_PrefersHyphenBreak(t *testing.T) {
	pdf := fpdf.New("L", "mm", "A4", "")
	pdf.AddUTF8FontFromBytes(groupOverviewFontFamily, "B", bytes.Clone(gobold.TTF))
	pdf.SetFont(groupOverviewFontFamily, "B", 12.5)

	lines := wrapCellText(pdf, "Müller-Schröder", 30.0)
	if len(lines) != 2 || lines[0] != "Müller-" || lines[1] != "Schröder" {
		t.Fatalf("expected hyphen break [Müller- Schröder], got %v", lines)
	}
}

func TestGenerateGroupOverviewPDF_WithLogoAndInvalidLogoFallback(t *testing.T) {
	img := image.NewRGBA(image.Rect(0, 0, 120, 20))
	for y := 0; y < 20; y++ {
		for x := 0; x < 120; x++ {
			img.Set(x, y, color.RGBA{R: 37, G: 99, B: 235, A: 255})
		}
	}
	var pngBuf bytes.Buffer
	if err := png.Encode(&pngBuf, img); err != nil {
		t.Fatalf("failed to encode test PNG: %v", err)
	}

	pages := []GroupOverviewPage{{GroupID: 1, Title: "Kleine Gruppe"}}
	withLogo, err := GenerateGroupOverviewPDF(pages, time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC), GroupOverviewOptions{
		LogoData: pngBuf.Bytes(),
	})
	if err != nil {
		t.Fatalf("GenerateGroupOverviewPDF with PNG logo returned error: %v", err)
	}
	if !bytes.Contains(withLogo, []byte("/Subtype /Image")) {
		t.Fatalf("expected embedded image XObject in PDF when LogoData is provided")
	}

	// Unsupported/corrupt logo bytes (e.g. SVG or garbage) should gracefully omit the logo without failing
	withoutLogo, err := GenerateGroupOverviewPDF(pages, time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC), GroupOverviewOptions{
		LogoData: []byte("<svg></svg>"),
	})
	if err != nil {
		t.Fatalf("expected graceful fallback on unsupported logo bytes, got error: %v", err)
	}
	if bytes.Contains(withoutLogo, []byte("/Subtype /Image")) {
		t.Fatalf("did not expect embedded image when logo bytes are unsupported")
	}
}
