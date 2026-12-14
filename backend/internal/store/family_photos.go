package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/pavolmarko/thweb-backend/internal/models"
)

type familyPhotoAuditSnapshot struct {
	FamilyID uuid.UUID `json:"family_id"`
	HasPhoto bool      `json:"has_photo"`
	MimeType string    `json:"mime_type,omitempty"`
	Width    int       `json:"width,omitempty"`
	Height   int       `json:"height,omitempty"`
	FileSize int64     `json:"file_size,omitempty"`
}

// GetFamilyPhotoUpdatedAt returns the updated_at timestamp of a family's photo, or nil if none exists.
func (s *Store) GetFamilyPhotoUpdatedAt(ctx context.Context, familyID uuid.UUID) (*time.Time, error) {
	var updatedAt time.Time
	err := s.db.QueryRow(ctx, `SELECT updated_at FROM family_photos WHERE family_id = $1`, familyID).Scan(&updatedAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil
		}
		return nil, err
	}
	return &updatedAt, nil
}

// GetFamilyPhoto fetches either the thumbnail or full-size image bytes and metadata for a family.
// Returns (nil, nil) if no photo exists for the family.
func (s *Store) GetFamilyPhoto(ctx context.Context, familyID uuid.UUID, thumbnail bool) (*models.FamilyPhoto, error) {
	var photo models.FamilyPhoto
	var err error
	if thumbnail {
		err = s.db.QueryRow(ctx, `
			SELECT family_id, mime_type, thumb_data, width, height, file_size, updated_by, created_at, updated_at
			FROM family_photos
			WHERE family_id = $1
		`, familyID).Scan(
			&photo.FamilyID,
			&photo.MimeType,
			&photo.ThumbData,
			&photo.Width,
			&photo.Height,
			&photo.FileSize,
			&photo.UpdatedBy,
			&photo.CreatedAt,
			&photo.UpdatedAt,
		)
	} else {
		err = s.db.QueryRow(ctx, `
			SELECT family_id, mime_type, full_data, width, height, file_size, updated_by, created_at, updated_at
			FROM family_photos
			WHERE family_id = $1
		`, familyID).Scan(
			&photo.FamilyID,
			&photo.MimeType,
			&photo.FullData,
			&photo.Width,
			&photo.Height,
			&photo.FileSize,
			&photo.UpdatedBy,
			&photo.CreatedAt,
			&photo.UpdatedAt,
		)
	}
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil
		}
		return nil, err
	}
	return &photo, nil
}

// GetFamilyForOverviewAuth returns a single family's family_type and children group_changes
// so handlers can check Contacts visibility without loading all families.
func (s *Store) GetFamilyForOverviewAuth(ctx context.Context, familyID uuid.UUID) (*models.Family, error) {
	var f models.Family
	var childrenJSON []byte
	err := s.db.QueryRow(ctx, `
		SELECT f.id, COALESCE(f.family_type, 'regular'),
		       COALESCE((
		           SELECT json_agg(json_build_object(
		               'id', c.id,
		               'family_id', c.family_id,
		               'first_name', c.first_name,
		               'last_name', c.last_name,
		               'birth_date', c.birth_date::timestamptz,
		               'group_changes', COALESCE((
		                   SELECT json_agg(json_build_object(
		                       'id', gc.id,
		                       'child', gc.child,
		                       'change_date', gc.change_date::timestamptz,
		                       'target_group', gc.target_group,
		                       'created_at', gc.created_at,
		                       'updated_at', gc.updated_at
		                   ) ORDER BY gc.change_date ASC)
		                   FROM children_group_changes gc WHERE gc.child = c.id
		               ), '[]')
		           )) FROM children c WHERE c.family_id = f.id
		       ), '[]')
		FROM families f
		WHERE f.id = $1
	`, familyID).Scan(&f.ID, &f.FamilyType, &childrenJSON)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil
		}
		return nil, err
	}
	if err := json.Unmarshal(childrenJSON, &f.Children); err != nil {
		return nil, err
	}
	return &f, nil
}

// UpsertFamilyPhoto saves or replaces a family's photo and records an audit entry with metadata only.
func (s *Store) UpsertFamilyPhoto(ctx context.Context, userID uuid.UUID, familyID uuid.UUID, photo models.FamilyPhoto, userEmail ...string) (time.Time, error) {
	var updatedAt time.Time
	err := s.WithTx(ctx, func(tx pgx.Tx) error {
		var exists bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM families WHERE id = $1)`, familyID).Scan(&exists); err != nil {
			return err
		}
		if !exists {
			return fmt.Errorf("family not found")
		}

		var oldSnap *familyPhotoAuditSnapshot
		var prevMime string
		var prevW, prevH int
		var prevSize int64
		err := tx.QueryRow(ctx, `
			SELECT mime_type, width, height, file_size
			FROM family_photos
			WHERE family_id = $1
		`, familyID).Scan(&prevMime, &prevW, &prevH, &prevSize)
		if err == nil {
			oldSnap = &familyPhotoAuditSnapshot{
				FamilyID: familyID,
				HasPhoto: true,
				MimeType: prevMime,
				Width:    prevW,
				Height:   prevH,
				FileSize: prevSize,
			}
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return err
		}

		actorEmail := photo.UpdatedBy
		if actorEmail == "" && len(userEmail) > 0 {
			actorEmail = userEmail[0]
		}

		err = tx.QueryRow(ctx, `
			INSERT INTO family_photos (family_id, mime_type, full_data, thumb_data, width, height, file_size, updated_by, updated_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
			ON CONFLICT (family_id) DO UPDATE SET
				mime_type = EXCLUDED.mime_type,
				full_data = EXCLUDED.full_data,
				thumb_data = EXCLUDED.thumb_data,
				width = EXCLUDED.width,
				height = EXCLUDED.height,
				file_size = EXCLUDED.file_size,
				updated_by = EXCLUDED.updated_by,
				updated_at = NOW()
			RETURNING updated_at
		`, familyID, photo.MimeType, photo.FullData, photo.ThumbData, photo.Width, photo.Height, photo.FileSize, actorEmail).Scan(&updatedAt)
		if err != nil {
			return err
		}

		newSnap := familyPhotoAuditSnapshot{
			FamilyID: familyID,
			HasPhoto: true,
			MimeType: photo.MimeType,
			Width:    photo.Width,
			Height:   photo.Height,
			FileSize: photo.FileSize,
		}
		op := "CREATE"
		var beforeVal interface{}
		if oldSnap != nil {
			op = "UPDATE"
			beforeVal = *oldSnap
		}

		transactionID := uuid.New()
		return s.recordAudit(ctx, tx, transactionID, &familyID, "family_photo", familyID, op, beforeVal, newSnap, userID, userEmail...)
	})
	return updatedAt, err
}

// DeleteFamilyPhoto deletes a family's photo if present and records an audit entry.
func (s *Store) DeleteFamilyPhoto(ctx context.Context, userID uuid.UUID, familyID uuid.UUID, userEmail ...string) error {
	return s.WithTx(ctx, func(tx pgx.Tx) error {
		var exists bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM families WHERE id = $1)`, familyID).Scan(&exists); err != nil {
			return err
		}
		if !exists {
			return fmt.Errorf("family not found")
		}

		var prevMime string
		var prevW, prevH int
		var prevSize int64
		err := tx.QueryRow(ctx, `
			DELETE FROM family_photos
			WHERE family_id = $1
			RETURNING mime_type, width, height, file_size
		`, familyID).Scan(&prevMime, &prevW, &prevH, &prevSize)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return nil
			}
			return err
		}

		oldSnap := familyPhotoAuditSnapshot{
			FamilyID: familyID,
			HasPhoto: true,
			MimeType: prevMime,
			Width:    prevW,
			Height:   prevH,
			FileSize: prevSize,
		}
		transactionID := uuid.New()
		return s.recordAudit(ctx, tx, transactionID, &familyID, "family_photo", familyID, "DELETE", oldSnap, nil, userID, userEmail...)
	})
}
