package pdfgen

import (
	"bytes"
	"fmt"
	"strings"

	"github.com/go-pdf/fpdf"
)

// MealPlanDayColumn holds the display values for one day column (Mon-Fri) of the weekly meal plan PDF.
type MealPlanDayColumn struct {
	DayName        string
	DateLabel      string
	MealComponents []string
}

// MealPlanWeekPDFData holds all content for rendering the single-page A4 landscape weekly meal plan.
type MealPlanWeekPDFData struct {
	Title         string // defaults to "Speiseplan"
	WeekLabel     string // e.g. "KW 43 · 19.10. – 23.10.2026"
	EmptyDayLabel string // defaults to "Kein Speiseplan eingetragen"
	Days          []MealPlanDayColumn
}

// MealPlanPDFOptions configures optional rendering details such as a header logo.
type MealPlanPDFOptions struct {
	LogoData []byte
}

type laidOutMealBlock struct {
	fontSizePt   float64
	lineHeightMm float64
	itemGapMm    float64
	items        [][]string
	totalH       float64
}

func layoutDayMealItems(pdf *fpdf.Fpdf, components []string, textW, availH float64) laidOutMealBlock {
	candidateFonts := []float64{12.0, 11.5, 11.0, 10.5, 10.0, 9.5, 9.0, 8.5, 8.0, 7.5}

	var best laidOutMealBlock
	for _, fontPt := range candidateFonts {
		pdf.SetFont(pdfFontFamily, "B", fontPt)
		lineH := fontPt * ptToMm * 1.42
		itemGap := 5.5
		if fontPt < 10.0 {
			itemGap = 3.5
		}

		wrapped := make([][]string, 0, len(components))
		totalH := 0.0
		for _, comp := range components {
			lines := wrapCellText(pdf, comp, textW)
			if len(lines) == 0 {
				continue
			}
			if len(wrapped) > 0 {
				totalH += itemGap
			}
			wrapped = append(wrapped, lines)
			totalH += float64(len(lines)) * lineH
		}

		best = laidOutMealBlock{
			fontSizePt:   fontPt,
			lineHeightMm: lineH,
			itemGapMm:    itemGap,
			items:        wrapped,
			totalH:       totalH,
		}
		if totalH <= availH {
			return best
		}
	}

	if best.totalH > availH && best.totalH > 0 {
		ratio := availH / best.totalH
		best.lineHeightMm *= ratio
		best.itemGapMm *= ratio
		best.totalH = availH
	}
	return best
}

// GenerateMealPlanWeeklyPDF renders the single-page A4 landscape weekly meal plan ("Speiseplan").
func GenerateMealPlanWeeklyPDF(data MealPlanWeekPDFData, opts ...MealPlanPDFOptions) ([]byte, error) {
	if len(data.Days) == 0 {
		return nil, fmt.Errorf("at least one meal plan day is required")
	}

	title := strings.TrimSpace(data.Title)
	if title == "" {
		title = "Speiseplan"
	}
	emptyLabel := strings.TrimSpace(data.EmptyDayLabel)
	if emptyLabel == "" {
		emptyLabel = "Kein Speiseplan eingetragen"
	}

	var logoData []byte
	if len(opts) > 0 {
		logoData = opts[0].LogoData
	}

	pdf, logo, err := newA4LandscapePDF(title, logoData)
	if err != nil {
		return nil, err
	}

	pdf.AddPage()

	const (
		headerH      = 9.0
		dividerY     = defaultMarginTop + headerH + 1.5
		gridTopY     = dividerY + 3.5
		gridH        = a4LandscapeHeightMm - defaultMarginBot - gridTopY
		colGap       = 3.5
		dayHeaderH   = 15.5
		cornerRadius = 1.8
		bodyPadX     = 3.5
		bodyPadY     = 4.0
	)

	// 3-column header: logo top-left, "Speiseplan" top-centered, KW info top-right
	drawThreeColumnHeader(pdf, logo, title, data.WeekLabel, headerStyle{
		headerH:        headerH,
		titleFontPt:    18.0,
		titleColor:     [3]int{0, 0, 0},
		rightFontStyle: "B",
		rightFontPt:    11.0,
		rightColor:     [3]int{15, 23, 42},
		rightBoxW:      92.0,
		rightTopOffset: 1.5,
	})

	// Crisp dark divider under the header
	pdf.SetDrawColor(15, 23, 42)
	pdf.SetLineWidth(0.55)
	pdf.Line(defaultMarginX, dividerY, defaultMarginX+defaultContentW, dividerY)

	numCols := len(data.Days)
	colW := (defaultContentW - float64(numCols-1)*colGap) / float64(numCols)
	bodyTopY := gridTopY + dayHeaderH
	bodyH := gridH - dayHeaderH
	availTextW := colW - 2*bodyPadX
	availTextH := bodyH - 2*bodyPadY

	for i, day := range data.Days {
		colX := defaultMarginX + float64(i)*(colW+colGap)

		// Shaded day header strip (rounded top corners)
		pdf.SetFillColor(226, 232, 240) // #e2e8f0
		pdf.RoundedRect(colX, gridTopY, colW, dayHeaderH, cornerRadius, "12", "F")

		// Outer card border
		pdf.SetDrawColor(148, 163, 184) // #94a3b8
		pdf.SetLineWidth(0.35)
		pdf.RoundedRect(colX, gridTopY, colW, gridH, cornerRadius, "1234", "D")

		// Separator line below day header
		pdf.Line(colX, bodyTopY, colX+colW, bodyTopY)

		// Day name & date centered inside day header
		pdf.SetTextColor(0, 0, 0)
		pdf.SetFont(pdfFontFamily, "B", 12.5)
		pdf.SetXY(colX+1.5, gridTopY+2.4)
		pdf.CellFormat(colW-3.0, 5.8, day.DayName, "", 0, "C", false, 0, "")

		pdf.SetTextColor(51, 65, 85) // #334155
		pdf.SetFont(pdfFontFamily, "", 9.5)
		pdf.SetXY(colX+1.5, gridTopY+8.8)
		pdf.CellFormat(colW-3.0, 4.8, day.DateLabel, "", 0, "C", false, 0, "")

		// Filter non-empty meal components
		var cleaned []string
		for _, c := range day.MealComponents {
			if s := strings.TrimSpace(c); s != "" {
				cleaned = append(cleaned, s)
			}
		}

		if len(cleaned) == 0 {
			pdf.SetFont(pdfFontFamily, "I", 9.5)
			pdf.SetTextColor(100, 116, 139)
			emptyLines := wrapCellText(pdf, emptyLabel, availTextW)
			lineH := 4.8
			blockH := float64(len(emptyLines)) * lineH
			startY := bodyTopY + (bodyH-blockH)/2.0
			for li, line := range emptyLines {
				pdf.SetXY(colX+bodyPadX, startY+float64(li)*lineH)
				pdf.CellFormat(availTextW, lineH, line, "", 0, "C", false, 0, "")
			}
			continue
		}

		block := layoutDayMealItems(pdf, cleaned, availTextW, availTextH)
		curY := bodyTopY + (bodyH-block.totalH)/2.0
		if curY < bodyTopY+bodyPadY {
			curY = bodyTopY + bodyPadY
		}

		pdf.SetFont(pdfFontFamily, "B", block.fontSizePt)
		pdf.SetTextColor(0, 0, 0)

		for idx, lines := range block.items {
			if idx > 0 {
				// Subtle dashed separator between meal components
				sepY := curY + block.itemGapMm/2.0
				pdf.SetDrawColor(203, 213, 225) // #cbd5e1
				pdf.SetLineWidth(0.28)
				pdf.SetDashPattern([]float64{1.4, 1.4}, 0)
				pdf.Line(colX+bodyPadX+2.0, sepY, colX+colW-bodyPadX-2.0, sepY)
				pdf.SetDashPattern(nil, 0)
				curY += block.itemGapMm
			}
			for _, line := range lines {
				pdf.SetXY(colX+bodyPadX, curY)
				pdf.CellFormat(availTextW, block.lineHeightMm, line, "", 0, "C", false, 0, "")
				curY += block.lineHeightMm
			}
		}
	}

	var buf bytes.Buffer
	if err := pdf.Output(&buf); err != nil {
		return nil, fmt.Errorf("failed to render weekly meal plan PDF: %w", err)
	}
	return buf.Bytes(), nil
}
