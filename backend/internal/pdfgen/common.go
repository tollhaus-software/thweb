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
	pdfFontFamily       = "GoSans"
	a4LandscapeWidthMm  = 297.0
	a4LandscapeHeightMm = 210.0
	defaultMarginX      = 10.0
	defaultMarginTop    = 8.0
	defaultMarginBot    = 8.0
	defaultContentW     = a4LandscapeWidthMm - 2*defaultMarginX
	ptToMm              = 25.4 / 72.0
)

type preparedLogo struct {
	name     string
	widthMm  float64
	heightMm float64
}

func berlinLocation() *time.Location {
	loc, err := time.LoadLocation("Europe/Berlin")
	if err != nil {
		return time.UTC
	}
	return loc
}

func registerHeaderLogo(pdf *fpdf.Fpdf, imgName string, logoData []byte, maxH, maxW float64) *preparedLogo {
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

	aspect := float64(cfg.Width) / float64(cfg.Height)
	drawH := maxH
	drawW := drawH * aspect
	if drawW > maxW {
		drawW = maxW
		drawH = drawW / aspect
	}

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

func newA4LandscapePDF(title string, logoData []byte) (*fpdf.Fpdf, *preparedLogo, error) {
	pdf := fpdf.New("L", "mm", "A4", "")
	// Clone TTF slices because fpdf mutates font buffers during subsetting.
	pdf.AddUTF8FontFromBytes(pdfFontFamily, "", bytes.Clone(goregular.TTF))
	pdf.AddUTF8FontFromBytes(pdfFontFamily, "B", bytes.Clone(gobold.TTF))
	pdf.AddUTF8FontFromBytes(pdfFontFamily, "I", bytes.Clone(goitalic.TTF))
	if err := pdf.Error(); err != nil {
		return nil, nil, fmt.Errorf("failed to initialize PDF fonts: %w", err)
	}

	logo := registerHeaderLogo(pdf, "thweb-header-logo", logoData, 5.8, 46.0)
	if err := pdf.Error(); err != nil {
		return nil, nil, fmt.Errorf("failed to register PDF header logo: %w", err)
	}

	pdf.SetMargins(defaultMarginX, defaultMarginTop, defaultMarginX)
	pdf.SetAutoPageBreak(false, 0)
	pdf.SetTitle(title, true)
	pdf.SetAuthor("Tollhaus e.V.", true)

	return pdf, logo, nil
}

type headerStyle struct {
	headerH         float64
	titleFontPt     float64
	titleColor      [3]int
	rightFontStyle  string
	rightFontPt     float64
	rightColor      [3]int
	rightBoxW       float64
	rightTopOffset  float64
}

// drawThreeColumnHeader draws the shared 3-column PDF page header:
// optional logo top-left, bold title top-centered, metadata (date or KW) top-right.
func drawThreeColumnHeader(pdf *fpdf.Fpdf, logo *preparedLogo, centerTitle, rightText string, style headerStyle) {
	if logo != nil {
		logoX := defaultMarginX
		logoY := defaultMarginTop + (style.headerH-logo.heightMm)/2.0
		pdf.ImageOptions(logo.name, logoX, logoY, logo.widthMm, logo.heightMm, false, fpdf.ImageOptions{}, 0, "")
	}

	pdf.SetTextColor(style.titleColor[0], style.titleColor[1], style.titleColor[2])
	pdf.SetFont(pdfFontFamily, "B", style.titleFontPt)
	pdf.SetXY(defaultMarginX, defaultMarginTop)
	pdf.CellFormat(defaultContentW, style.headerH, centerTitle, "", 0, "C", false, 0, "")

	if strings.TrimSpace(rightText) != "" {
		pdf.SetTextColor(style.rightColor[0], style.rightColor[1], style.rightColor[2])
		pdf.SetFont(pdfFontFamily, style.rightFontStyle, style.rightFontPt)
		pdf.SetXY(defaultMarginX+defaultContentW-style.rightBoxW, defaultMarginTop+style.rightTopOffset)
		pdf.CellFormat(style.rightBoxW, style.headerH-style.rightTopOffset, rightText, "", 0, "R", false, 0, "")
	}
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
