package api

import (
	"bytes"
	"errors"
	"fmt"
	"image"
	"image/color"
	stdDraw "image/draw"
	"image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	xdraw "golang.org/x/image/draw"
	_ "golang.org/x/image/webp"

	"github.com/pavolmarko/thweb-backend/internal/auth"
	"github.com/pavolmarko/thweb-backend/internal/models"
	"github.com/pavolmarko/thweb-backend/internal/store"
)

const (
	maxFamilyPhotoUploadBytes = 10 << 20 // 10 MB
	maxFamilyPhotoInputDim    = 10000
	minFamilyPhotoInputDim    = 16
	maxFamilyPhotoFullWidth   = 1200
	maxFamilyPhotoFullHeight  = 1200
	maxFamilyPhotoThumbWidth  = 240
	maxFamilyPhotoThumbHeight = 240
	familyPhotoFullQuality    = 85
	familyPhotoThumbQuality   = 82
)

type processedFamilyPhoto struct {
	FullData  []byte
	ThumbData []byte
	Width     int
	Height    int
}

// processFamilyPhoto decodes JPEG/PNG/WebP bytes, composites onto a white background,
// resizes down to max full and thumbnail bounds, and re-encodes as JPEG (stripping EXIF).
func processFamilyPhoto(raw []byte) (*processedFamilyPhoto, error) {
	if len(raw) == 0 {
		return nil, fmt.Errorf("empty image file")
	}
	if len(raw) > maxFamilyPhotoUploadBytes {
		return nil, fmt.Errorf("image exceeds maximum size of 10MB")
	}

	cfg, _, err := image.DecodeConfig(bytes.NewReader(raw))
	if err != nil {
		return nil, fmt.Errorf("unsupported or invalid image format (expected JPEG, PNG, or WebP)")
	}
	if cfg.Width < minFamilyPhotoInputDim || cfg.Height < minFamilyPhotoInputDim {
		return nil, fmt.Errorf("image dimensions too small (minimum %dx%d)", minFamilyPhotoInputDim, minFamilyPhotoInputDim)
	}
	if cfg.Width > maxFamilyPhotoInputDim || cfg.Height > maxFamilyPhotoInputDim {
		return nil, fmt.Errorf("image dimensions too large")
	}

	src, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, fmt.Errorf("failed to decode image")
	}

	bounds := src.Bounds()
	srcW, srcH := bounds.Dx(), bounds.Dy()
	if srcW < minFamilyPhotoInputDim || srcH < minFamilyPhotoInputDim {
		return nil, fmt.Errorf("image dimensions too small")
	}

	fullW, fullH := fitWithinBounds(srcW, srcH, maxFamilyPhotoFullWidth, maxFamilyPhotoFullHeight)
	fullImg := resizeAndFlattenWhite(src, fullW, fullH)

	var fullBuf bytes.Buffer
	if err := jpeg.Encode(&fullBuf, fullImg, &jpeg.Options{Quality: familyPhotoFullQuality}); err != nil {
		return nil, fmt.Errorf("failed to encode photo: %w", err)
	}

	thumbW, thumbH := fitWithinBounds(fullW, fullH, maxFamilyPhotoThumbWidth, maxFamilyPhotoThumbHeight)
	thumbImg := resizeAndFlattenWhite(fullImg, thumbW, thumbH)

	var thumbBuf bytes.Buffer
	if err := jpeg.Encode(&thumbBuf, thumbImg, &jpeg.Options{Quality: familyPhotoThumbQuality}); err != nil {
		return nil, fmt.Errorf("failed to encode thumbnail: %w", err)
	}

	return &processedFamilyPhoto{
		FullData:  fullBuf.Bytes(),
		ThumbData: thumbBuf.Bytes(),
		Width:     fullW,
		Height:    fullH,
	}, nil
}

func fitWithinBounds(srcW, srcH, maxW, maxH int) (int, int) {
	if srcW <= maxW && srcH <= maxH {
		return srcW, srcH
	}
	scaleW := float64(maxW) / float64(srcW)
	scaleH := float64(maxH) / float64(srcH)
	scale := scaleW
	if scaleH < scale {
		scale = scaleH
	}
	outW := int(float64(srcW)*scale + 0.5)
	outH := int(float64(srcH)*scale + 0.5)
	if outW < 1 {
		outW = 1
	}
	if outH < 1 {
		outH = 1
	}
	return outW, outH
}

func resizeAndFlattenWhite(src image.Image, dstW, dstH int) *image.RGBA {
	srcBounds := src.Bounds()
	// First flatten source onto white if needed so alpha pixels don't turn black during scaling or JPEG encoding.
	flattened := image.NewRGBA(image.Rect(0, 0, srcBounds.Dx(), srcBounds.Dy()))
	stdDraw.Draw(flattened, flattened.Bounds(), &image.Uniform{C: color.White}, image.Point{}, stdDraw.Src)
	stdDraw.Draw(flattened, flattened.Bounds(), src, srcBounds.Min, stdDraw.Over)

	if srcBounds.Dx() == dstW && srcBounds.Dy() == dstH {
		return flattened
	}

	dst := image.NewRGBA(image.Rect(0, 0, dstW, dstH))
	xdraw.CatmullRom.Scale(dst, dst.Bounds(), flattened, flattened.Bounds(), stdDraw.Over, nil)
	return dst
}

func readUploadedPhotoBytes(r *http.Request) ([]byte, error) {
	contentType := strings.ToLower(r.Header.Get("Content-Type"))
	if strings.HasPrefix(contentType, "multipart/form-data") {
		if err := r.ParseMultipartForm(maxFamilyPhotoUploadBytes); err != nil {
			return nil, fmt.Errorf("file exceeds maximum allowed size of 10MB")
		}
		file, _, err := r.FormFile("file")
		if err != nil {
			return nil, fmt.Errorf("missing file in multipart form")
		}
		defer file.Close()
		limited := io.LimitReader(file, maxFamilyPhotoUploadBytes+1)
		data, err := io.ReadAll(limited)
		if err != nil {
			return nil, fmt.Errorf("failed to read uploaded file")
		}
		if len(data) > maxFamilyPhotoUploadBytes {
			return nil, fmt.Errorf("file exceeds maximum allowed size of 10MB")
		}
		return data, nil
	}

	limited := io.LimitReader(r.Body, maxFamilyPhotoUploadBytes+1)
	data, err := io.ReadAll(limited)
	if err != nil {
		return nil, fmt.Errorf("failed to read request body")
	}
	if len(data) > maxFamilyPhotoUploadBytes {
		return nil, fmt.Errorf("file exceeds maximum allowed size of 10MB")
	}
	return data, nil
}

func parseFamilyPhotoSlot(r *http.Request) (int, error) {
	raw := strings.TrimSpace(r.URL.Query().Get("slot"))
	if raw == "" || raw == "1" {
		return 1, nil
	}
	if raw == "2" {
		return 2, nil
	}
	return 0, fmt.Errorf("invalid photo slot (expected 1 or 2)")
}

// HandleGetFamilyPhoto streams a family's photo (size=thumb or size=full, slot=1 or slot=2).
func (s *Server) HandleGetFamilyPhoto(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	if user == nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	idStr := chi.URLParam(r, "id")
	familyID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid family ID", http.StatusBadRequest, err)
		return
	}

	// Scoped authorization:
	// - families.all.read: any family
	// - own family with families.self.selfservice: own family always allowed
	// - contacts.all.read: only families eligible for the Contacts overview
	if !user.HasPermission("families.all.read") {
		isOwnSelfService := user.IsSelfFamily(familyID) && user.HasPermission("families.self.selfservice")
		if !isOwnSelfService {
			if !user.HasPermission("contacts.all.read") {
				http.Error(w, "Forbidden", http.StatusForbidden)
				return
			}
			fam, err := s.Store.GetFamilyForOverviewAuth(r.Context(), familyID)
			if err != nil {
				httpErrorLog(w, r, "Failed to verify family access", http.StatusInternalServerError, err)
				return
			}
			if fam == nil || fam.FamilyType == "historical_alumni" || !shouldIncludeFamilyInOverview(*fam, time.Now()) {
				http.Error(w, "Not found", http.StatusNotFound)
				return
			}
		}
	}

	slot, err := parseFamilyPhotoSlot(r)
	if err != nil {
		httpErrorLog(w, r, err.Error(), http.StatusBadRequest, err)
		return
	}

	size := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("size")))
	isThumb := size == "thumb"

	photo, err := s.Store.GetFamilyPhoto(r.Context(), familyID, slot, isThumb)
	if err != nil {
		httpErrorLog(w, r, "Failed to load family photo", http.StatusInternalServerError, err)
		return
	}
	if photo == nil {
		http.Error(w, "Family photo not found", http.StatusNotFound)
		return
	}

	data := photo.FullData
	sizeTag := "full"
	if isThumb {
		data = photo.ThumbData
		sizeTag = "thumb"
	}
	if len(data) == 0 {
		http.Error(w, "Family photo not found", http.StatusNotFound)
		return
	}

	etag := fmt.Sprintf(`"%s-s%d-%s-%d"`, familyID.String(), slot, sizeTag, photo.UpdatedAt.UnixNano())
	if match := r.Header.Get("If-None-Match"); match != "" && match == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}

	mimeType := photo.MimeType
	if mimeType == "" {
		mimeType = "image/jpeg"
	}
	cacheControl := "private, max-age=3600"
	if strings.TrimSpace(r.URL.Query().Get("v")) != "" {
		cacheControl = "private, max-age=86400"
	}

	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("Content-Length", fmt.Sprintf("%d", len(data)))
	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", cacheControl)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

func (s *Server) uploadFamilyPhotoForID(w http.ResponseWriter, r *http.Request, user *models.UserWithPermissions, familyID uuid.UUID) {
	slot, err := parseFamilyPhotoSlot(r)
	if err != nil {
		httpErrorLog(w, r, err.Error(), http.StatusBadRequest, err)
		return
	}

	rawBytes, err := readUploadedPhotoBytes(r)
	if err != nil {
		httpErrorLog(w, r, err.Error(), http.StatusBadRequest, err)
		return
	}

	processed, err := processFamilyPhoto(rawBytes)
	if err != nil {
		httpErrorLog(w, r, err.Error(), http.StatusBadRequest, err)
		return
	}

	actorEmail := getActorEmail(r)
	var userID uuid.UUID
	if user != nil {
		userID = user.ID
	}

	photoModel := models.FamilyPhoto{
		FamilyID:  familyID,
		Slot:      slot,
		MimeType:  "image/jpeg",
		FullData:  processed.FullData,
		ThumbData: processed.ThumbData,
		Width:     processed.Width,
		Height:    processed.Height,
		FileSize:  int64(len(processed.FullData)),
		UpdatedBy: actorEmail,
	}

	result, err := s.Store.UpsertFamilyPhoto(r.Context(), userID, familyID, photoModel, actorEmail)
	if err != nil {
		if errors.Is(err, store.ErrReadOnlySimulation) {
			httpErrorLog(w, r, err.Error(), http.StatusForbidden, err)
			return
		}
		if strings.Contains(err.Error(), "not found") {
			httpErrorLog(w, r, "Family not found", http.StatusNotFound, err)
			return
		}
		httpErrorLog(w, r, "Failed to save family photo", http.StatusInternalServerError, err)
		return
	}

	if s.Hub != nil {
		s.Hub.Broadcast(WSMessage{
			Type:    "FAMILY_UPDATED",
			Payload: map[string]string{"id": familyID.String()},
		})
	}

	jsonResponse(w, map[string]interface{}{
		"family_id":         familyID.String(),
		"slot":              result.EffectiveSlot,
		"updated_at":        result.UpdatedAt,
		"photo_updated_at":  result.Photo1UpdatedAt,
		"photo2_updated_at": result.Photo2UpdatedAt,
		"width":             processed.Width,
		"height":            processed.Height,
		"file_size":         len(processed.FullData),
	})
}

func (s *Server) deleteFamilyPhotoForID(w http.ResponseWriter, r *http.Request, user *models.UserWithPermissions, familyID uuid.UUID) {
	slot, err := parseFamilyPhotoSlot(r)
	if err != nil {
		httpErrorLog(w, r, err.Error(), http.StatusBadRequest, err)
		return
	}

	actorEmail := getActorEmail(r)
	var userID uuid.UUID
	if user != nil {
		userID = user.ID
	}

	result, err := s.Store.DeleteFamilyPhoto(r.Context(), userID, familyID, slot, actorEmail)
	if err != nil {
		if errors.Is(err, store.ErrReadOnlySimulation) {
			httpErrorLog(w, r, err.Error(), http.StatusForbidden, err)
			return
		}
		if strings.Contains(err.Error(), "not found") {
			httpErrorLog(w, r, "Family not found", http.StatusNotFound, err)
			return
		}
		httpErrorLog(w, r, "Failed to delete family photo", http.StatusInternalServerError, err)
		return
	}

	if s.Hub != nil {
		s.Hub.Broadcast(WSMessage{
			Type:    "FAMILY_UPDATED",
			Payload: map[string]string{"id": familyID.String()},
		})
	}

	jsonResponse(w, map[string]interface{}{
		"success":           true,
		"family_id":         familyID.String(),
		"slot":              slot,
		"photo_updated_at":  result.Photo1UpdatedAt,
		"photo2_updated_at": result.Photo2UpdatedAt,
		"promoted":          result.PromotedSlot2,
	})
}

// HandleUploadFamilyPhoto uploads or replaces a family's photo (requires families.all.write).
func (s *Server) HandleUploadFamilyPhoto(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	familyID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid family ID", http.StatusBadRequest, err)
		return
	}
	s.uploadFamilyPhotoForID(w, r, user, familyID)
}

// HandleDeleteFamilyPhoto removes a family's photo (requires families.all.write).
func (s *Server) HandleDeleteFamilyPhoto(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	idStr := chi.URLParam(r, "id")
	familyID, err := uuid.Parse(idStr)
	if err != nil {
		httpErrorLog(w, r, "Invalid family ID", http.StatusBadRequest, err)
		return
	}
	s.deleteFamilyPhotoForID(w, r, user, familyID)
}

// HandleUploadSelfServiceFamilyPhoto uploads or replaces the authenticated parent's own family photo.
func (s *Server) HandleUploadSelfServiceFamilyPhoto(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	if user == nil || user.FamilyID == nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusForbidden)
		_, _ = w.Write([]byte(`{"error":"Forbidden: no family associated with current user"}`))
		return
	}
	s.uploadFamilyPhotoForID(w, r, user, *user.FamilyID)
}

// HandleDeleteSelfServiceFamilyPhoto deletes the authenticated parent's own family photo.
func (s *Server) HandleDeleteSelfServiceFamilyPhoto(w http.ResponseWriter, r *http.Request) {
	user := auth.GetUser(r.Context())
	if user == nil || user.FamilyID == nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusForbidden)
		_, _ = w.Write([]byte(`{"error":"Forbidden: no family associated with current user"}`))
		return
	}
	s.deleteFamilyPhotoForID(w, r, user, *user.FamilyID)
}
