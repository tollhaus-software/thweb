package store

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/pavolmarko/thweb-backend/internal/models"
)

var (
	syncTokenFormatRegex = regexp.MustCompile(`^[A-Za-z0-9_-]{43}$`)
	ErrInvalidSyncToken  = errors.New("invalid sync token")
)

// IsValidSyncTokenFormat checks if the given string is a 43-char base64url token (256 bits).
func IsValidSyncTokenFormat(token string) bool {
	return len(token) == 43 && syncTokenFormatRegex.MatchString(token)
}

// HashSyncToken returns the 32-byte SHA-256 hash of a plaintext sync token.
func HashSyncToken(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

// EncodeSyncTokenNonce encodes a 32-byte (256-bit) token_nonce into its 43-char base64url token string.
func EncodeSyncTokenNonce(nonce []byte) string {
	if len(nonce) != 32 {
		return ""
	}
	return base64.RawURLEncoding.EncodeToString(nonce)
}

// GenerateSyncToken generates a fresh 256-bit (32-byte) cryptographically random token_nonce,
// its 43-char base64url plaintext token, and its 32-byte SHA-256 token_hash.
func GenerateSyncToken() (plaintext string, hash []byte, nonce []byte, err error) {
	var buf [32]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return "", nil, nil, fmt.Errorf("failed to generate random sync token: %w", err)
	}
	nonce = buf[:]
	plaintext = EncodeSyncTokenNonce(nonce)
	hash = HashSyncToken(plaintext)
	return plaintext, hash, nonce, nil
}

// GetUserSyncTokenInfo returns metadata and the active sync token for the user.
func (s *Store) GetUserSyncTokenInfo(ctx context.Context, userEmail string) (models.UserSyncTokenInfo, error) {
	if s == nil || s.db == nil {
		return models.UserSyncTokenInfo{HasToken: false}, nil
	}
	norm := models.CanonicalEmail(userEmail)
	if norm == "" {
		return models.UserSyncTokenInfo{HasToken: false}, nil
	}

	var label string
	var tokenHash, tokenNonce []byte
	var createdAt, updatedAt time.Time
	err := s.db.QueryRow(ctx, `
		SELECT label, token_hash, token_nonce, created_at, updated_at
		FROM user_sync_tokens
		WHERE user_email = $1
	`, norm).Scan(&label, &tokenHash, &tokenNonce, &createdAt, &updatedAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return models.UserSyncTokenInfo{HasToken: false}, nil
		}
		return models.UserSyncTokenInfo{}, err
	}
	var token string
	if len(tokenNonce) == 32 {
		candidate := EncodeSyncTokenNonce(tokenNonce)
		if bytes.Equal(HashSyncToken(candidate), tokenHash) {
			token = candidate
		}
	}
	return models.UserSyncTokenInfo{
		HasToken:  true,
		Token:     token,
		Label:     label,
		CreatedAt: &createdAt,
		UpdatedAt: &updatedAt,
	}, nil
}

// UpsertUserSyncToken generates a new 256-bit sync token for the user and stores both
// token_hash (for sync_server lookup) and token_nonce (accessible only to the main server,
// restricted from thweb_sync_ro via column-level SELECT privileges).
func (s *Store) UpsertUserSyncToken(ctx context.Context, userEmail string, userID *uuid.UUID, label string) (plaintext string, createdAt time.Time, updatedAt time.Time, err error) {
	if s == nil || s.db == nil {
		return "", time.Time{}, time.Time{}, errors.New("store not initialized")
	}
	norm := models.CanonicalEmail(userEmail)
	if norm == "" {
		return "", time.Time{}, time.Time{}, errors.New("user email is required")
	}
	label = strings.TrimSpace(label)
	if label == "" {
		label = "Mobile Sync"
	}

	var uidPtr *uuid.UUID
	if userID != nil && *userID != uuid.Nil {
		uidCopy := *userID
		uidPtr = &uidCopy
	}

	plaintext, hash, nonce, err := GenerateSyncToken()
	if err != nil {
		return "", time.Time{}, time.Time{}, err
	}

	err = s.db.QueryRow(ctx, `
		INSERT INTO user_sync_tokens (user_email, user_id, token_hash, token_nonce, label)
		VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (user_email) DO UPDATE SET
			user_id = COALESCE(EXCLUDED.user_id, user_sync_tokens.user_id),
			token_hash = EXCLUDED.token_hash,
			token_nonce = EXCLUDED.token_nonce,
			label = EXCLUDED.label,
			updated_at = NOW()
		RETURNING created_at, updated_at
	`, norm, uidPtr, hash, nonce, label).Scan(&createdAt, &updatedAt)
	if err != nil {
		return "", time.Time{}, time.Time{}, err
	}
	return plaintext, createdAt, updatedAt, nil
}

// DeleteUserSyncToken revokes (deletes) the active sync token for the given user.
func (s *Store) DeleteUserSyncToken(ctx context.Context, userEmail string) error {
	if s == nil || s.db == nil {
		return nil
	}
	norm := models.CanonicalEmail(userEmail)
	if norm == "" {
		return nil
	}
	_, err := s.db.Exec(ctx, `DELETE FROM user_sync_tokens WHERE user_email = $1`, norm)
	return err
}

// LookupUserEmailBySyncToken validates the token format, hashes it with SHA-256,
// and looks up the owning user's canonical email in user_sync_tokens.
func (s *Store) LookupUserEmailBySyncToken(ctx context.Context, plaintextToken string) (userEmail string, err error) {
	if !IsValidSyncTokenFormat(plaintextToken) {
		return "", ErrInvalidSyncToken
	}
	if s == nil || s.db == nil {
		return "", ErrInvalidSyncToken
	}
	hash := HashSyncToken(plaintextToken)
	err = s.db.QueryRow(ctx, `
		SELECT user_email
		FROM user_sync_tokens
		WHERE token_hash = $1
	`, hash).Scan(&userEmail)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return "", ErrInvalidSyncToken
		}
		return "", err
	}
	return models.CanonicalEmail(userEmail), nil
}
