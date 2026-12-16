package api

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/pavolmarko/thweb-backend/internal/auth"
	"github.com/pavolmarko/thweb-backend/internal/models"
	"github.com/pavolmarko/thweb-backend/internal/store"
)

func makeTestPNG(t *testing.T, w, h int, c color.Color) []byte {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, c)
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("png.Encode failed: %v", err)
	}
	return buf.Bytes()
}

func makeTestJPEG(t *testing.T, w, h int, c color.Color) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, c)
		}
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 90}); err != nil {
		t.Fatalf("jpeg.Encode failed: %v", err)
	}
	return buf.Bytes()
}

func makeMultipartPhotoRequest(t *testing.T, method, target string, fileBytes []byte, filename string) *http.Request {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	part, err := writer.CreateFormFile("file", filename)
	if err != nil {
		t.Fatalf("CreateFormFile failed: %v", err)
	}
	if _, err := part.Write(fileBytes); err != nil {
		t.Fatalf("part.Write failed: %v", err)
	}
	if err := writer.Close(); err != nil {
		t.Fatalf("writer.Close failed: %v", err)
	}
	req := httptest.NewRequest(method, target, &body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	return req
}

func TestProcessFamilyPhoto(t *testing.T) {
	// 1. Large PNG with alpha -> downscaled to <=1200x900 full and <=240x180 thumb, encoded as JPEG
	rawLarge := makeTestPNG(t, 2400, 1800, color.NRGBA{R: 50, G: 120, B: 200, A: 128})
	processed, err := processFamilyPhoto(rawLarge)
	if err != nil {
		t.Fatalf("processFamilyPhoto failed on large PNG: %v", err)
	}
	if processed.Width != 1200 || processed.Height != 900 {
		t.Errorf("expected full size 1200x900, got %dx%d", processed.Width, processed.Height)
	}
	fullCfg, fullFmt, err := image.DecodeConfig(bytes.NewReader(processed.FullData))
	if err != nil || fullFmt != "jpeg" {
		t.Fatalf("expected valid jpeg full image, got fmt=%q err=%v", fullFmt, err)
	}
	if fullCfg.Width != 1200 || fullCfg.Height != 900 {
		t.Errorf("expected decoded full dims 1200x900, got %dx%d", fullCfg.Width, fullCfg.Height)
	}

	thumbCfg, thumbFmt, err := image.DecodeConfig(bytes.NewReader(processed.ThumbData))
	if err != nil || thumbFmt != "jpeg" {
		t.Fatalf("expected valid jpeg thumb image, got fmt=%q err=%v", thumbFmt, err)
	}
	if thumbCfg.Width != 240 || thumbCfg.Height != 180 {
		t.Errorf("expected decoded thumb dims 240x180, got %dx%d", thumbCfg.Width, thumbCfg.Height)
	}

	// 1b. Large square PNG -> downscaled to 1200x1200 full and 240x240 thumb
	rawSquare := makeTestPNG(t, 2000, 2000, color.NRGBA{R: 70, G: 160, B: 110, A: 255})
	squareProc, err := processFamilyPhoto(rawSquare)
	if err != nil {
		t.Fatalf("processFamilyPhoto failed on large square PNG: %v", err)
	}
	if squareProc.Width != 1200 || squareProc.Height != 1200 {
		t.Errorf("expected full size 1200x1200, got %dx%d", squareProc.Width, squareProc.Height)
	}
	squareThumbCfg, _, err := image.DecodeConfig(bytes.NewReader(squareProc.ThumbData))
	if err != nil {
		t.Fatalf("expected valid jpeg square thumb, got err=%v", err)
	}
	if squareThumbCfg.Width != 240 || squareThumbCfg.Height != 240 {
		t.Errorf("expected decoded square thumb dims 240x240, got %dx%d", squareThumbCfg.Width, squareThumbCfg.Height)
	}

	// 2. Small JPEG -> not upscaled
	rawSmall := makeTestJPEG(t, 400, 300, color.RGBA{R: 200, G: 100, B: 50, A: 255})
	smallProc, err := processFamilyPhoto(rawSmall)
	if err != nil {
		t.Fatalf("processFamilyPhoto failed on small JPEG: %v", err)
	}
	if smallProc.Width != 400 || smallProc.Height != 300 {
		t.Errorf("expected unscaled 400x300, got %dx%d", smallProc.Width, smallProc.Height)
	}

	// 3. Invalid inputs
	if _, err := processFamilyPhoto([]byte("not-an-image")); err == nil {
		t.Errorf("expected error for invalid image bytes")
	}
	if _, err := processFamilyPhoto(nil); err == nil {
		t.Errorf("expected error for empty bytes")
	}
	tooSmall := makeTestPNG(t, 8, 8, color.Black)
	if _, err := processFamilyPhoto(tooSmall); err == nil {
		t.Errorf("expected error for too-small image")
	}
}

func setupFamilyPhotoTestServer(t *testing.T) (*Server, *pgxpool.Pool) {
	t.Helper()
	ctx := context.Background()
	dbURL := "postgres://postgres:postgres@localhost:5432/thweb?sslmode=disable"
	pool, err := pgxpool.New(ctx, dbURL)
	if err != nil {
		t.Skipf("skipping test: unable to connect to db: %v", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		t.Skipf("skipping test: unable to ping db: %v", err)
	}

	appStore := store.NewStore(pool)
	hub := NewHub()
	go hub.Run()
	return &Server{
		Store: appStore,
		Hub:   hub,
	}, pool
}

func TestFamilyPhoto_LifecycleAndPermissions(t *testing.T) {
	s, pool := setupFamilyPhotoTestServer(t)
	defer pool.Close()
	ctx := context.Background()

	// Ensure family_photos table exists in local dev DB (skip if migration not yet applied to local db)
	var tableExists bool
	if err := pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='family_photos')`).Scan(&tableExists); err != nil || !tableExists {
		t.Skipf("skipping test: family_photos table not present in local DB")
	}

	adminUser := &models.UserWithPermissions{
		ID:                   uuid.Nil,
		Email:                "admin-photo-test@example.com",
		EffectivePermissions: []string{"*"},
	}

	// Seed an active regular family (visible in Contacts)
	activeFam, err := s.Store.CreateFamilyWithParents(ctx, adminUser.ID, []models.Parent{
		{
			FirstName: "Anna",
			LastName:  "PhotoTest",
			Emails:    models.MultiValueList{{Value: "anna.phototest@example.com", IdentifierEmail: true, AddressList: true}},
		},
	}, "regular", adminUser.Email)
	if err != nil {
		t.Fatalf("failed to create active family: %v", err)
	}
	defer func() {
		_ = s.Store.DeleteFamily(ctx, adminUser.ID, activeFam.ID, adminUser.Email)
	}()

	child := models.Child{
		ID:        uuid.New(),
		FamilyID:  activeFam.ID,
		FirstName: "Mia",
		LastName:  "PhotoTest",
		BirthDate: time.Date(2021, 5, 10, 0, 0, 0, 0, time.UTC),
	}
	if err := s.Store.UpdateChild(ctx, adminUser.ID, child.ID, child, adminUser.Email); err != nil {
		t.Fatalf("failed to create child: %v", err)
	}
	if _, err := s.Store.CreateChildGroupChange(ctx, adminUser.ID, models.ChildGroupChange{
		Child:       child.ID,
		ChangeDate:  time.Now().AddDate(0, -1, 0),
		TargetGroup: 1,
	}, adminUser.Email); err != nil {
		t.Fatalf("failed to create group change: %v", err)
	}

	// Seed a historical alumni family (hidden from Contacts)
	alumniFam, err := s.Store.CreateFamilyWithParents(ctx, adminUser.ID, []models.Parent{
		{
			FirstName: "Old",
			LastName:  "AlumniPhotoTest",
		},
	}, "historical_alumni", adminUser.Email)
	if err != nil {
		t.Fatalf("failed to create alumni family: %v", err)
	}
	defer func() {
		_ = s.Store.DeleteFamily(ctx, adminUser.ID, alumniFam.ID, adminUser.Email)
	}()

	parentUser := &models.UserWithPermissions{
		ID:                   uuid.Nil,
		Email:                "anna.phototest@example.com",
		FamilyID:             &activeFam.ID,
		EffectivePermissions: []string{"contacts.all.read", "families.self.selfservice"},
	}
	otherFamilyID := uuid.New()
	selfServiceOnlyUser := &models.UserWithPermissions{
		ID:                   uuid.Nil,
		Email:                "other.selfservice@example.com",
		FamilyID:             &otherFamilyID,
		EffectivePermissions: []string{"families.self.selfservice"},
	}

	// 1. Self-service parent uploads photo for their own family
	photoBytes := makeTestJPEG(t, 800, 600, color.RGBA{R: 40, G: 140, B: 220, A: 255})
	uploadReq := makeMultipartPhotoRequest(t, http.MethodPut, "/api/self-service/family-photo", photoBytes, "family.jpg")
	uploadReq = uploadReq.WithContext(context.WithValue(uploadReq.Context(), auth.UserContextKey, parentUser))
	uploadRec := httptest.NewRecorder()
	s.HandleUploadSelfServiceFamilyPhoto(uploadRec, uploadReq)
	if uploadRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on self-service upload, got %d (%s)", uploadRec.Code, uploadRec.Body.String())
	}

	// 2. GET /api/self-service/parents returns non-null photo_updated_at
	ssReq := httptest.NewRequest(http.MethodGet, "/api/self-service/parents", nil)
	ssReq = ssReq.WithContext(context.WithValue(ssReq.Context(), auth.UserContextKey, parentUser))
	ssRec := httptest.NewRecorder()
	s.HandleGetSelfServiceParents(ssRec, ssReq)
	if ssRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on HandleGetSelfServiceParents, got %d", ssRec.Code)
	}
	var ssResp struct {
		PhotoUpdatedAt *time.Time `json:"photo_updated_at"`
	}
	if err := json.Unmarshal(ssRec.Body.Bytes(), &ssResp); err != nil {
		t.Fatalf("failed to unmarshal self-service response: %v", err)
	}
	if ssResp.PhotoUpdatedAt == nil {
		t.Fatalf("expected non-null photo_updated_at in self-service response")
	}

	// 3. GET /api/contacts returns photo_updated_at for activeFam
	contactsReq := httptest.NewRequest(http.MethodGet, "/api/contacts", nil)
	contactsReq = contactsReq.WithContext(context.WithValue(contactsReq.Context(), auth.UserContextKey, parentUser))
	contactsRec := httptest.NewRecorder()
	s.HandleListContacts(contactsRec, contactsReq)
	if contactsRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on HandleListContacts, got %d", contactsRec.Code)
	}
	var contacts []OverviewFamily
	if err := json.Unmarshal(contactsRec.Body.Bytes(), &contacts); err != nil {
		t.Fatalf("failed to decode contacts: %v", err)
	}
	foundInContacts := false
	for _, cf := range contacts {
		if cf.ID == activeFam.ID {
			foundInContacts = true
			if cf.PhotoUpdatedAt == nil {
				t.Errorf("expected photo_updated_at in Contacts for active family")
			}
		}
	}
	if !foundInContacts {
		t.Errorf("expected active family to appear in Contacts")
	}

	// 4. GET photo (thumb + full + ETag 304)
	getPhoto := func(u *models.UserWithPermissions, famID uuid.UUID, query, ifNoneMatch string) *httptest.ResponseRecorder {
		rctx := chi.NewRouteContext()
		rctx.URLParams.Add("id", famID.String())
		req := httptest.NewRequest(http.MethodGet, "/api/families/"+famID.String()+"/photo"+query, nil)
		if ifNoneMatch != "" {
			req.Header.Set("If-None-Match", ifNoneMatch)
		}
		ctxWithChi := context.WithValue(req.Context(), chi.RouteCtxKey, rctx)
		req = req.WithContext(context.WithValue(ctxWithChi, auth.UserContextKey, u))
		rec := httptest.NewRecorder()
		s.HandleGetFamilyPhoto(rec, req)
		return rec
	}

	thumbRec := getPhoto(parentUser, activeFam.ID, "?size=thumb", "")
	if thumbRec.Code != http.StatusOK {
		t.Fatalf("expected 200 for thumb, got %d", thumbRec.Code)
	}
	if thumbRec.Header().Get("Content-Type") != "image/jpeg" {
		t.Errorf("expected image/jpeg, got %q", thumbRec.Header().Get("Content-Type"))
	}
	etag := thumbRec.Header().Get("ETag")
	if etag == "" {
		t.Errorf("expected ETag header on photo response")
	}
	notModRec := getPhoto(parentUser, activeFam.ID, "?size=thumb", etag)
	if notModRec.Code != http.StatusNotModified {
		t.Errorf("expected 304 Not Modified on matching ETag, got %d", notModRec.Code)
	}

	// Self-service-only user cannot view another family's photo
	forbidRec := getPhoto(selfServiceOnlyUser, activeFam.ID, "?size=thumb", "")
	if forbidRec.Code != http.StatusForbidden {
		t.Errorf("expected 403 for unrelated self-service-only user, got %d", forbidRec.Code)
	}

	// 5. Admin uploads photo for historical_alumni family
	rctxAlumni := chi.NewRouteContext()
	rctxAlumni.URLParams.Add("id", alumniFam.ID.String())
	alumniUpReq := makeMultipartPhotoRequest(t, http.MethodPut, "/api/families/"+alumniFam.ID.String()+"/photo", photoBytes, "alumni.jpg")
	alumniUpReq = alumniUpReq.WithContext(context.WithValue(context.WithValue(alumniUpReq.Context(), chi.RouteCtxKey, rctxAlumni), auth.UserContextKey, adminUser))
	alumniUpRec := httptest.NewRecorder()
	s.HandleUploadFamilyPhoto(alumniUpRec, alumniUpReq)
	if alumniUpRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on admin upload for alumni, got %d (%s)", alumniUpRec.Code, alumniUpRec.Body.String())
	}

	// Contacts-only user cannot view historical_alumni photo (404)
	alumniAsParentRec := getPhoto(parentUser, alumniFam.ID, "?size=full", "")
	if alumniAsParentRec.Code != http.StatusNotFound {
		t.Errorf("expected 404 for historical_alumni photo viewed by contacts-only user, got %d", alumniAsParentRec.Code)
	}
	// Admin with families.all.read CAN view historical_alumni photo
	alumniAsAdminRec := getPhoto(adminUser, alumniFam.ID, "?size=full", "")
	if alumniAsAdminRec.Code != http.StatusOK {
		t.Errorf("expected 200 for historical_alumni photo viewed by admin, got %d", alumniAsAdminRec.Code)
	}

	// 6. Multi-slot: upload slot 2, verify both slots, delete slot 1 promotes slot 2 -> slot 1, invalid slot -> 400
	photoBytes2 := makeTestPNG(t, 480, 480, color.RGBA{R: 30, G: 180, B: 80, A: 255})
	upSlot2Req := makeMultipartPhotoRequest(t, http.MethodPut, "/api/self-service/family-photo?slot=2", photoBytes2, "second.png")
	upSlot2Req = upSlot2Req.WithContext(context.WithValue(upSlot2Req.Context(), auth.UserContextKey, parentUser))
	upSlot2Rec := httptest.NewRecorder()
	s.HandleUploadSelfServiceFamilyPhoto(upSlot2Rec, upSlot2Req)
	if upSlot2Rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on slot=2 upload, got %d (%s)", upSlot2Rec.Code, upSlot2Rec.Body.String())
	}

	// Self-service GET returns both photo_updated_at and photo2_updated_at
	ss2Req := httptest.NewRequest(http.MethodGet, "/api/self-service/parents", nil)
	ss2Req = ss2Req.WithContext(context.WithValue(ss2Req.Context(), auth.UserContextKey, parentUser))
	ss2Rec := httptest.NewRecorder()
	s.HandleGetSelfServiceParents(ss2Rec, ss2Req)
	var ss2Resp struct {
		PhotoUpdatedAt  *time.Time `json:"photo_updated_at"`
		Photo2UpdatedAt *time.Time `json:"photo2_updated_at"`
	}
	if err := json.Unmarshal(ss2Rec.Body.Bytes(), &ss2Resp); err != nil {
		t.Fatalf("failed to decode self-service response: %v", err)
	}
	if ss2Resp.PhotoUpdatedAt == nil || ss2Resp.Photo2UpdatedAt == nil {
		t.Fatalf("expected both photo_updated_at and photo2_updated_at to be non-nil")
	}

	// Slot 2 image is fetchable and has distinct ETag from slot 1
	slot2Rec := getPhoto(parentUser, activeFam.ID, "?size=thumb&slot=2", "")
	if slot2Rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for slot=2 thumb, got %d", slot2Rec.Code)
	}
	if slot2Rec.Header().Get("ETag") == etag {
		t.Errorf("expected distinct ETag for slot 2 vs slot 1")
	}

	// Invalid slot returns 400
	badSlotRec := getPhoto(parentUser, activeFam.ID, "?size=thumb&slot=3", "")
	if badSlotRec.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for slot=3, got %d", badSlotRec.Code)
	}

	// Deleting slot 1 promotes slot 2 to slot 1
	delSlot1Req := httptest.NewRequest(http.MethodDelete, "/api/self-service/family-photo?slot=1", nil)
	delSlot1Req = delSlot1Req.WithContext(context.WithValue(delSlot1Req.Context(), auth.UserContextKey, parentUser))
	delSlot1Rec := httptest.NewRecorder()
	s.HandleDeleteSelfServiceFamilyPhoto(delSlot1Rec, delSlot1Req)
	if delSlot1Rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on delete slot=1, got %d (%s)", delSlot1Rec.Code, delSlot1Rec.Body.String())
	}
	var delSlot1Resp struct {
		PhotoUpdatedAt  *time.Time `json:"photo_updated_at"`
		Photo2UpdatedAt *time.Time `json:"photo2_updated_at"`
		Promoted        bool       `json:"promoted"`
	}
	if err := json.Unmarshal(delSlot1Rec.Body.Bytes(), &delSlot1Resp); err != nil {
		t.Fatalf("failed to decode delete slot 1 response: %v", err)
	}
	if !delSlot1Resp.Promoted || delSlot1Resp.PhotoUpdatedAt == nil || delSlot1Resp.Photo2UpdatedAt != nil {
		t.Fatalf("expected slot 2 to be promoted to slot 1 (promoted=%v, p1=%v, p2=%v)", delSlot1Resp.Promoted, delSlot1Resp.PhotoUpdatedAt, delSlot1Resp.Photo2UpdatedAt)
	}
	if getPhoto(parentUser, activeFam.ID, "?size=full&slot=1", "").Code != http.StatusOK {
		t.Errorf("expected promoted photo to be available at slot=1")
	}
	if getPhoto(parentUser, activeFam.ID, "?size=full&slot=2", "").Code != http.StatusNotFound {
		t.Errorf("expected slot=2 to be 404 after promotion")
	}

	// 7. Self-service delete remaining photo (slot 1)
	delReq := httptest.NewRequest(http.MethodDelete, "/api/self-service/family-photo", nil)
	delReq = delReq.WithContext(context.WithValue(delReq.Context(), auth.UserContextKey, parentUser))
	delRec := httptest.NewRecorder()
	s.HandleDeleteSelfServiceFamilyPhoto(delRec, delReq)
	if delRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on self-service delete, got %d", delRec.Code)
	}

	afterDelRec := getPhoto(parentUser, activeFam.ID, "?size=full", "")
	if afterDelRec.Code != http.StatusNotFound {
		t.Errorf("expected 404 after delete, got %d", afterDelRec.Code)
	}
}
