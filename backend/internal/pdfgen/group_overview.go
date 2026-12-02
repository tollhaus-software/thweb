package pdfgen

import (
	"bytes"
	"fmt"
	"time"

	"github.com/go-pdf/fpdf"
)

const (
	groupOverviewFontFamily = pdfFontFamily
	groupOverviewMarginX    = defaultMarginX
	groupOverviewMarginTop  = defaultMarginTop
	groupOverviewMarginBot  = defaultMarginBot
	groupOverviewContentW   = defaultContentW
	groupOverviewHeaderH    = 8.0
	groupOverviewHeaderGap  = 3.0
	groupOverviewTableTopY  = groupOverviewMarginTop + groupOverviewHeaderH + groupOverviewHeaderGap
	groupOverviewAvailH     = a4LandscapeHeightMm - groupOverviewMarginBot - groupOverviewTableTopY
)

var groupOverviewColFractions = [6]float64{0.14, 0.15, 0.20, 0.16, 0.19, 0.16}

// GroupOverviewChildRow holds one formatted child row for a group overview PDF table.
type GroupOverviewChildRow struct {
	FirstName       string
	LastName        string
	Parent1FullName string
	Parent1Phones   []string
	Parent2FullName string
	Parent2Phones   []string
}

// GroupOverviewPage represents one A4 landscape page (one childcare group).
type GroupOverviewPage struct {
	GroupID int
	Title   string
	Rows    []GroupOverviewChildRow
}

// GroupOverviewOptions configures optional rendering details such as a header logo.
type GroupOverviewOptions struct {
	// LogoData holds raw PNG or JPEG bytes to draw in the top-left corner of each page.
	LogoData []byte
}

type laidOutRow struct {
	cells  [6][]string
	height float64
}

type laidOutTable struct {
	fontSizePt   float64
	lineHeightMm float64
	padX         float64
	rows         []laidOutRow
}

func wrapPhoneLines(pdf *fpdf.Fpdf, phones []string, maxWidth float64) []string {
	var lines []string
	for _, ph := range phones {
		lines = append(lines, wrapCellText(pdf, ph, maxWidth)...)
	}
	return lines
}

func computeTableLayout(pdf *fpdf.Fpdf, rows []GroupOverviewChildRow, colWidths [6]float64, availH float64) laidOutTable {
	candidateFonts := []float64{12.5, 12.0, 11.5, 11.0, 10.5, 10.0, 9.5, 9.0, 8.5, 8.0, 7.5, 7.0, 6.5}

	buildForFont := func(fontPt float64) (laidOutTable, float64) {
		pdf.SetFont(groupOverviewFontFamily, "B", fontPt)
		lineH := fontPt * ptToMm * 1.32
		padX := 1.8
		if fontPt < 10.0 {
			padX = 1.4
		}
		padY := 1.4
		if fontPt < 11.0 {
			padY = 1.0
		}
		if fontPt < 9.0 {
			padY = 0.7
		}

		laidRows := make([]laidOutRow, len(rows))
		totalH := 0.0
		totalComfortableH := 0.0
		comfortablePerLine := 9.0

		for i, r := range rows {
			var cells [6][]string
			cells[0] = wrapCellText(pdf, r.FirstName, colWidths[0]-2*padX)
			cells[1] = wrapCellText(pdf, r.LastName, colWidths[1]-2*padX)
			cells[2] = wrapCellText(pdf, r.Parent1FullName, colWidths[2]-2*padX)
			cells[3] = wrapPhoneLines(pdf, r.Parent1Phones, colWidths[3]-2*padX)
			cells[4] = wrapCellText(pdf, r.Parent2FullName, colWidths[4]-2*padX)
			cells[5] = wrapPhoneLines(pdf, r.Parent2Phones, colWidths[5]-2*padX)

			maxLines := 1
			for c := 0; c < 6; c++ {
				if len(cells[c]) > maxLines {
					maxLines = len(cells[c])
				}
			}

			minRowH := float64(maxLines)*lineH + 2*padY
			laidRows[i] = laidOutRow{
				cells:  cells,
				height: minRowH,
			}
			totalH += minRowH

			comfortH := float64(maxLines) * comfortablePerLine
			if comfortH < minRowH {
				comfortH = minRowH
			}
			totalComfortableH += comfortH
		}

		// When at full font size and the comfortable 9mm/line spacing fits on one page,
		// give rows the extra vertical breathing room (matches original print layout).
		if fontPt >= 12.5 && totalComfortableH <= availH {
			for i := range laidRows {
				maxLines := 1
				for c := 0; c < 6; c++ {
					if len(laidRows[i].cells[c]) > maxLines {
						maxLines = len(laidRows[i].cells[c])
					}
				}
				comfortH := float64(maxLines) * comfortablePerLine
				if comfortH > laidRows[i].height {
					laidRows[i].height = comfortH
				}
			}
			totalH = totalComfortableH
		}

		return laidOutTable{
			fontSizePt:   fontPt,
			lineHeightMm: lineH,
			padX:         padX,
			rows:         laidRows,
		}, totalH
	}

	var best laidOutTable
	var bestTotalH float64
	for _, fontPt := range candidateFonts {
		layout, totalH := buildForFont(fontPt)
		best = layout
		bestTotalH = totalH
		if totalH <= availH {
			return layout
		}
	}

	// Extreme fallback: scale heights proportionally so even very large groups stay on 1 page.
	if bestTotalH > availH && bestTotalH > 0 {
		ratio := availH / bestTotalH
		best.lineHeightMm *= ratio
		for i := range best.rows {
			best.rows[i].height *= ratio
		}
	}
	return best
}

// GenerateGroupOverviewPDF renders one A4 landscape page per provided group.
func GenerateGroupOverviewPDF(pages []GroupOverviewPage, generatedAt time.Time, opts ...GroupOverviewOptions) ([]byte, error) {
	if len(pages) == 0 {
		return nil, fmt.Errorf("at least one group page is required")
	}
	if generatedAt.IsZero() {
		generatedAt = time.Now()
	}

	var logoData []byte
	if len(opts) > 0 {
		logoData = opts[0].LogoData
	}

	pdf, logo, err := newA4LandscapePDF("Gruppenübersicht", logoData)
	if err != nil {
		return nil, err
	}

	dateStr := generatedAt.In(berlinLocation()).Format("02.01.2006")

	var colWidths [6]float64
	for i, frac := range groupOverviewColFractions {
		colWidths[i] = groupOverviewContentW * frac
	}

	for _, page := range pages {
		pdf.AddPage()

		drawThreeColumnHeader(pdf, logo, page.Title, dateStr, headerStyle{
			headerH:        groupOverviewHeaderH,
			titleFontPt:    16.0,
			titleColor:     [3]int{15, 23, 42},
			rightFontStyle: "",
			rightFontPt:    8.5,
			rightColor:     [3]int{100, 116, 139},
			rightBoxW:      40.0,
			rightTopOffset: 2.0,
		})

		if len(page.Rows) == 0 {
			pdf.SetFont(groupOverviewFontFamily, "I", 10.5)
			pdf.SetTextColor(100, 116, 139)
			pdf.SetXY(groupOverviewMarginX, groupOverviewTableTopY+10.0)
			pdf.CellFormat(groupOverviewContentW, 8.0, "Keine Kinder in dieser Gruppe", "", 0, "C", false, 0, "")
			continue
		}

		layout := computeTableLayout(pdf, page.Rows, colWidths, groupOverviewAvailH)

		y := groupOverviewTableTopY
		pdf.SetFont(groupOverviewFontFamily, "B", layout.fontSizePt)
		pdf.SetTextColor(0, 0, 0)
		pdf.SetDrawColor(0, 0, 0)
		pdf.SetLineWidth(0.42)

		for _, row := range layout.rows {
			x := groupOverviewMarginX
			for c := 0; c < 6; c++ {
				w := colWidths[c]
				pdf.Rect(x, y, w, row.height, "D")

				lines := row.cells[c]
				if len(lines) > 0 {
					textBlockH := float64(len(lines)) * layout.lineHeightMm
					startY := y + (row.height-textBlockH)/2.0
					if startY < y+0.2 {
						startY = y + 0.2
					}
					for li, line := range lines {
						pdf.SetXY(x+layout.padX, startY+float64(li)*layout.lineHeightMm)
						pdf.CellFormat(w-2*layout.padX, layout.lineHeightMm, line, "", 0, "L", false, 0, "")
					}
				}
				x += w
			}
			y += row.height
		}

		// Crisp thicker outer frame around the entire table
		pdf.SetLineWidth(0.75)
		pdf.Rect(groupOverviewMarginX, groupOverviewTableTopY, groupOverviewContentW, y-groupOverviewTableTopY, "D")
	}

	var buf bytes.Buffer
	if err := pdf.Output(&buf); err != nil {
		return nil, fmt.Errorf("failed to render group overview PDF: %w", err)
	}
	return buf.Bytes(), nil
}
