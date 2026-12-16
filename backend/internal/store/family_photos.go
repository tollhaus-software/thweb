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
	Slot     int       `json:"slot"`
	HasPhoto bool      `json:"has_photo"`
	MimeType string    `json:"mime_type,omitempty"`
	Width    int       `json:"width,omitempty"`
	Height   int       `json:"height,omitempty"`
	FileSize int64     `json:"file_size,omitempty"`
}

// GetFamilyPhotoUpdatedAts returns the updated_at timestamps for slots 1 and 2 of a family's photos.
func (s *Store) GetFamilyPhotoUpdatedAts(ctx context.Context, familyID uuid.UUID) (*time.Time, *time.Time, error) {
	rows, err := s.db.Query(ctx, `SELECT slot, updated_at FROM family_photos WHERE family_id = $1`, familyID)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()

	var p1, p2 *time.Time
	for rows.Next() {
		var slot int
		var updatedAt time.Time
		if err := rows.Scan(&slot, &updatedAt); err != nil {
			return nil, nil, err
		}
		ts := updatedAt
		if slot == 1 {
			p1 = &ts
		} else if slot == 2 {
			p2 = &ts
		}
	}
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	return p1, p2, nil
}

// GetFamilyPhoto fetches either the thumbnail or full-size image bytes and metadata for a family photo slot (1 or 2).
// Returns (nil, nil) if no photo exists for the family and slot.
func (s *Store) GetFamilyPhoto(ctx context.Context, familyID uuid.UUID, slot int, thumbnail bool) (*models.FamilyPhoto, error) {
	if slot != 1 && slot != 2 {
		return nil, nil
	}
	var photo models.FamilyPhoto
	var err error
	if thumbnail {
		err = s.db.QueryRow(ctx, `
			SELECT family_id, slot, mime_type, thumb_data, width, height, file_size, updated_by, created_at, updated_at
			FROM family_photos
			WHERE family_id = $1 AND slot = $2
		`, familyID, slot).Scan(
			&photo.FamilyID,
			&photo.Slot,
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
			SELECT family_id, slot, mime_type, full_data, width, height, file_size, updated_by, created_at, updated_at
			FROM family_photos
			WHERE family_id = $1 AND slot = $2
		`, familyID, slot).Scan(
			&photo.FamilyID,
			&photo.Slot,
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

// FamilyPhotoMutationResult summarizes the canonical slot timestamps after an upload or delete.
type FamilyPhotoMutationResult struct {
	EffectiveSlot   int
	UpdatedAt       *time.Time
	Photo1UpdatedAt *time.Time
	Photo2UpdatedAt *time.Time
	PromotedSlot2   bool
}

func fetchSlotTimestampsTx(ctx context.Context, tx pgx.Tx, familyID uuid.UUID) (*time.Time, *time.Time, error) {
	rows, err := tx.Query(ctx, `SELECT slot, updated_at FROM family_photos WHERE family_id = $1`, familyID)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()

	var p1, p2 *time.Time
	for rows.Next() {
		var slot int
		var ts time.Time
		if err := rows.Scan(&slot, &ts); err != nil {
			return nil, nil, err
		}
		copyTs := ts
		if slot == 1 {
			p1 = &copyTs
		} else if slot == 2 {
			p2 = &copyTs
		}
	}
	return p1, p2, rows.Err()
}

// UpsertFamilyPhoto saves or replaces a family's photo in the given slot (1 or 2) and records an audit entry with metadata only.
// If slot 2 is requested while slot 1 is empty, it normalizes into slot 1 to preserve canonical ordering.
func (s *Store) UpsertFamilyPhoto(ctx context.Context, userID uuid.UUID, familyID uuid.UUID, photo models.FamilyPhoto, userEmail ...string) (*FamilyPhotoMutationResult, error) {
	slot := photo.Slot
	if slot == 0 {
		slot = 1
	}
	if slot != 1 && slot != 2 {
		return nil, fmt.Errorf("invalid photo slot: %d", slot)
	}

	result := &FamilyPhotoMutationResult{EffectiveSlot: slot}
	err := s.WithTx(ctx, func(tx pgx.Tx) error {
		var exists bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM families WHERE id = $1)`, familyID).Scan(&exists); err != nil {
			return err
		}
		if !exists {
			return fmt.Errorf("family not found")
		}

		effectiveSlot := slot
		if effectiveSlot == 2 {
			var hasSlot1 bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM family_photos WHERE family_id = $1 AND slot = 1)`, familyID).Scan(&hasSlot1); err != nil {
				return err
			}
			if !hasSlot1 {
				effectiveSlot = 1
			}
		}
		result.EffectiveSlot = effectiveSlot

		var oldSnap *familyPhotoAuditSnapshot
		var prevMime string
		var prevW, prevH int
		var prevSize int64
		err := tx.QueryRow(ctx, `
			SELECT mime_type, width, height, file_size
			FROM family_photos
			WHERE family_id = $1 AND slot = $2
		`, familyID, effectiveSlot).Scan(&prevMime, &prevW, &prevH, &prevSize)
		if err == nil {
			oldSnap = &familyPhotoAuditSnapshot{
				FamilyID: familyID,
				Slot:     effectiveSlot,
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

		var updatedAt time.Time
		err = tx.QueryRow(ctx, `
			INSERT INTO family_photos (family_id, slot, mime_type, full_data, thumb_data, width, height, file_size, updated_by, updated_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
			ON CONFLICT (family_id, slot) DO UPDATE SET
				mime_type = EXCLUDED.mime_type,
				full_data = EXCLUDED.full_data,
				thumb_data = EXCLUDED.thumb_data,
				width = EXCLUDED.width,
				height = EXCLUDED.height,
				file_size = EXCLUDED.file_size,
				updated_by = EXCLUDED.updated_by,
				updated_at = NOW()
			RETURNING updated_at
		`, familyID, effectiveSlot, photo.MimeType, photo.FullData, photo.ThumbData, photo.Width, photo.Height, photo.FileSize, actorEmail).Scan(&updatedAt)
		if err != nil {
			return err
		}
		result.UpdatedAt = &updatedAt

		p1, p2, err := fetchSlotTimestampsTx(ctx, tx, familyID)
		if err != nil {
			return err
		}
		result.Photo1UpdatedAt = p1
		result.Photo2UpdatedAt = p2

		newSnap := familyPhotoAuditSnapshot{
			FamilyID: familyID,
			Slot:     effectiveSlot,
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
	return result, err
}

// DeleteFamilyPhoto deletes a family's photo in the given slot (1 or 2) if present and records an audit entry.
// If slot 1 is deleted while slot 2 exists, slot 2 is promoted into slot 1 to preserve canonical ordering.
func (s *Store) DeleteFamilyPhoto(ctx context.Context, userID uuid.UUID, familyID uuid.UUID, slot int, userEmail ...string) (*FamilyPhotoMutationResult, error) {
	if slot == 0 {
		slot = 1
	}
	if slot != 1 && slot != 2 {
		return nil, fmt.Errorf("invalid photo slot: %d", slot)
	}

	result := &FamilyPhotoMutationResult{EffectiveSlot: slot}
	err := s.WithTx(ctx, func(tx pgx.Tx) error {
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
			WHERE family_id = $1 AND slot = $2
			RETURNING mime_type, width, height, file_size
		`, familyID, slot).Scan(&prevMime, &prevW, &prevH, &prevSize)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				p1, p2, tsErr := fetchSlotTimestampsTx(ctx, tx, familyID)
				if tsErr != nil {
					return tsErr
				}
				result.Photo1UpdatedAt = p1
				result.Photo2UpdatedAt = p2
				return nil
			}
			return err
		}

		if slot == 1 {
			tag, err := tx.Exec(ctx, `
				UPDATE family_photos
				SET slot = 1, updated_at = NOW()
				WHERE family_id = $1 AND slot = 2
			`, familyID)
			if err != nil {
				return err
			}
			if tag.RowsAffected() > 0 {
				result.PromotedSlot2 = true
			}
		}

		p1, p2, err := fetchSlotTimestampsTx(ctx, tx, familyID)
		if err != nil {
			return err
		}
		result.Photo1UpdatedAt = p1
		result.Photo2UpdatedAt = p2

		oldSnap := familyPhotoAuditSnapshot{
			FamilyID: familyID,
			Slot:     slot,
			HasPhoto: true,
			MimeType: prevMime,
			Width:    prevW,
			Height:   prevH,
			FileSize: prevSize,
		}
		transactionID := uuid.New()
		return s.recordAudit(ctx, tx, transactionID, &familyID, "family_photo", familyID, "DELETE", oldSnap, nil, userID, userEmail...)
	})
	return result, err
}
