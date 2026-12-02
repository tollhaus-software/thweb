package pdfgen

import (
	"bytes"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"strings"
	"time"

	"github.com/go-pdf/fpdf"
	"golang.org/x/image/font/gofont/gobold"
	"golang.org/x/image/font/gofont/goitalic"
	"golang.org/x/image/font/gofont/goregular"
)

const (
	groupOverviewFontFamily = "GoSans"
	a4LandscapeWidthMm      = 297.0
	a4LandscapeHeightMm     = 210.0
	groupOverviewMarginX    = 10.0
	groupOverviewMarginTop  = 8.0
	groupOverviewMarginBot  = 8.0
	groupOverviewContentW   = a4LandscapeWidthMm - 2*groupOverviewMarginX
	groupOverviewHeaderH    = 8.0
	groupOverviewHeaderGap  = 3.0
	groupOverviewTableTopY  = groupOverviewMarginTop + groupOverviewHeaderH + groupOverviewHeaderGap
	groupOverviewAvailH     = a4LandscapeHeightMm - groupOverviewMarginBot - groupOverviewTableTopY
	ptToMm                  = 25.4 / 72.0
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

func berlinLocation() *time.Location {
	loc, err := time.LoadLocation("Europe/Berlin")
	if err != nil {
		return time.UTC
	}
	return loc
}

// wrapLineHard breaks a single line into pieces that each fit within maxWidth,
// preferring break points after hyphens or slashes before splitting mid-word.
func wrapLineHard(pdf *fpdf.Fpdf, line string, maxWidth float64) []string {
	if maxWidth <= 0 || pdf.GetStringWidth(line) <= maxWidth {
		return []string{line}
	}
	var out []string
	rem := []rune(line)
	for len(rem) > 0 {
		if pdf.GetStringWidth(string(rem)) <= maxWidth {
			out = append(out, string(rem))
			break
		}
		fitEnd := 1
		lastGoodBreak := -1
		for i := 1; i <= len(rem); i++ {
			if pdf.GetStringWidth(string(rem[:i])) > maxWidth {
				break
			}
			fitEnd = i
			r := rem[i-1]
			if (r == '-' || r == '/') && i < len(rem) {
				lastGoodBreak = i
			}
		}
		splitAt := fitEnd
		if lastGoodBreak > 0 {
			splitAt = lastGoodBreak
		}
		out = append(out, string(rem[:splitAt]))
		rem = rem[splitAt:]
	}
	return out
}

func wrapCellText(pdf *fpdf.Fpdf, text string, maxWidth float64) []string {
	trimmed := strings.TrimSpace(text)
	if trimmed == "" {
		return nil
	}
	rawSegments := strings.Split(trimmed, "\n")
	var lines []string
	for _, seg := range rawSegments {
		words := strings.Fields(seg)
		if len(words) == 0 {
			continue
		}
		current := ""
		for _, word := range words {
			if current == "" {
				if pdf.GetStringWidth(word) <= maxWidth {
					current = word
				} else {
					parts := wrapLineHard(pdf, word, maxWidth)
					lines = append(lines, parts[:len(parts)-1]...)
					current = parts[len(parts)-1]
				}
				continue
			}
			cand := current + " " + word
			if pdf.GetStringWidth(cand) <= maxWidth {
				current = cand
			} else {
				lines = append(lines, current)
				if pdf.GetStringWidth(word) <= maxWidth {
					current = word
				} else {
					parts := wrapLineHard(pdf, word, maxWidth)
					lines = append(lines, parts[:len(parts)-1]...)
					current = parts[len(parts)-1]
				}
			}
		}
		if current != "" {
			lines = append(lines, current)
		}
	}
	return lines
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

// GroupOverviewOptions configures optional rendering details such as a header logo.
type GroupOverviewOptions struct {
	// LogoData holds raw PNG or JPEG bytes to draw in the top-left corner of each page.
	LogoData []byte
}

type preparedLogo struct {
	name    string
	widthMm float64
	heightMm float64
}

func registerHeaderLogo(pdf *fpdf.Fpdf, logoData []byte) *preparedLogo {
	if len(logoData) == 0 {
		return nil
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(logoData))
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 {
		return nil
	}
	imgType := strings.ToUpper(format)
	if imgType != "PNG" && imgType != "JPEG" {
		return nil
	}

	const maxLogoH = 5.8
	const maxLogoW = 46.0
	aspect := float64(cfg.Width) / float64(cfg.Height)
	drawH := maxLogoH
	drawW := drawH * aspect
	if drawW > maxLogoW {
		drawW = maxLogoW
		drawH = drawW / aspect
	}

	const imgName = "group-overview-header-logo"
	info := pdf.RegisterImageOptionsReader(
		imgName,
		fpdf.ImageOptions{ImageType: imgType, ReadDpi: false},
		bytes.NewReader(logoData),
	)
	if info == nil || pdf.Error() != nil {
		return nil
	}
	return &preparedLogo{
		name:     imgName,
		widthMm:  drawW,
		heightMm: drawH,
	}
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

	pdf := fpdf.New("L", "mm", "A4", "")
	// Clone TTF slices because fpdf mutates font buffers during subsetting.
	pdf.AddUTF8FontFromBytes(groupOverviewFontFamily, "", bytes.Clone(goregular.TTF))
	pdf.AddUTF8FontFromBytes(groupOverviewFontFamily, "B", bytes.Clone(gobold.TTF))
	pdf.AddUTF8FontFromBytes(groupOverviewFontFamily, "I", bytes.Clone(goitalic.TTF))
	if err := pdf.Error(); err != nil {
		return nil, fmt.Errorf("failed to initialize PDF fonts: %w", err)
	}

	logo := registerHeaderLogo(pdf, logoData)
	if err := pdf.Error(); err != nil {
		return nil, fmt.Errorf("failed to register PDF header logo: %w", err)
	}

	pdf.SetMargins(groupOverviewMarginX, groupOverviewMarginTop, groupOverviewMarginX)
	pdf.SetAutoPageBreak(false, 0)
	pdf.SetTitle("Gruppenübersicht", true)
	pdf.SetAuthor("Tollhaus e.V.", true)

	dateStr := generatedAt.In(berlinLocation()).Format("02.01.2006")

	var colWidths [6]float64
	for i, frac := range groupOverviewColFractions {
		colWidths[i] = groupOverviewContentW * frac
	}

	for _, page := range pages {
		pdf.AddPage()

		// Header: optional small logo on top-left, group title top-centered, date on top-right
		if logo != nil {
			logoX := groupOverviewMarginX
			logoY := groupOverviewMarginTop + (groupOverviewHeaderH-logo.heightMm)/2.0
			pdf.ImageOptions(logo.name, logoX, logoY, logo.widthMm, logo.heightMm, false, fpdf.ImageOptions{}, 0, "")
		}

		pdf.SetTextColor(15, 23, 42)
		pdf.SetFont(groupOverviewFontFamily, "B", 16.0)
		pdf.SetXY(groupOverviewMarginX, groupOverviewMarginTop)
		pdf.CellFormat(groupOverviewContentW, groupOverviewHeaderH, page.Title, "", 0, "C", false, 0, "")

		const dateBoxW = 40.0
		pdf.SetTextColor(100, 116, 139)
		pdf.SetFont(groupOverviewFontFamily, "", 8.5)
		pdf.SetXY(groupOverviewMarginX+groupOverviewContentW-dateBoxW, groupOverviewMarginTop+2.0)
		pdf.CellFormat(dateBoxW, groupOverviewHeaderH-2.0, dateStr, "", 0, "R", false, 0, "")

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
