package store

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"os"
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

func syncTokenHMACKey() []byte {
	if s := strings.TrimSpace(os.Getenv("SYNC_TOKEN_HMAC_SECRET")); s != "" {
		return []byte(s)
	}
	if s := strings.TrimSpace(os.Getenv("PROXY_SHARED_SECRET")); s != "" {
		return []byte(s)
	}
	return []byte("thweb-local-dev-sync-hmac-secret-key")
}

// IsValidSyncTokenFormat checks if the given string is a 43-char base64url token (256 bits).
func IsValidSyncTokenFormat(token string) bool {
	return len(token) == 43 && syncTokenFormatRegex.MatchString(token)
}

// HashSyncToken returns the 32-byte SHA-256 hash of a plaintext sync token.
func HashSyncToken(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

// DeriveSyncToken deterministically derives a 256-bit (43-char base64url) capability token
// from the server HMAC secret, the canonical user email, and the per-token 256-bit random nonce.
func DeriveSyncToken(userEmail string, nonce []byte) string {
	norm := models.CanonicalEmail(userEmail)
	mac := hmac.New(sha256.New, syncTokenHMACKey())
	mac.Write([]byte("thweb-sync-token-v1:"))
	mac.Write([]byte(norm))
	mac.Write([]byte(":"))
	mac.Write(nonce)
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

// GenerateSyncTokenForUser generates a fresh 256-bit random nonce, derives the deterministic
// HMAC-SHA256 token for the user, and computes its SHA-256 hash for sync_server lookup.
func GenerateSyncTokenForUser(userEmail string) (plaintext string, hash []byte, nonce []byte, err error) {
	var buf [32]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return "", nil, nil, fmt.Errorf("failed to generate random sync token nonce: %w", err)
	}
	nonce = buf[:]
	plaintext = DeriveSyncToken(userEmail, nonce)
	hash = HashSyncToken(plaintext)
	return plaintext, hash, nonce, nil
}

// GetUserSyncTokenInfo returns metadata and the reconstructed active sync token for the user.
func (s *Store) GetUserSyncTokenInfo(ctx context.Context, userEmail string) (models.UserSyncTokenInfo, error) {
	if s == nil || s.db == nil {
		return models.UserSyncTokenInfo{HasToken: false}, nil
	}
	norm := models.CanonicalEmail(userEmail)
	if norm == "" {
		return models.UserSyncTokenInfo{HasToken: false}, nil
	}

	var label string
	var tokenNonce []byte
	var createdAt, updatedAt time.Time
	err := s.db.QueryRow(ctx, `
		SELECT label, token_nonce, created_at, updated_at
		FROM user_sync_tokens
		WHERE user_email = $1
	`, norm).Scan(&label, &tokenNonce, &createdAt, &updatedAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return models.UserSyncTokenInfo{HasToken: false}, nil
		}
		return models.UserSyncTokenInfo{}, err
	}
	var token string
	if len(tokenNonce) > 0 {
		token = DeriveSyncToken(norm, tokenNonce)
	}
	return models.UserSyncTokenInfo{
		HasToken:  true,
		Token:     token,
		Label:     label,
		CreatedAt: &createdAt,
		UpdatedAt: &updatedAt,
	}, nil
}

// UpsertUserSyncToken generates a new 256-bit sync token nonce for the user, derives the HMAC token,
// and stores both token_hash and token_nonce in user_sync_tokens, replacing any previous sync token.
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

	plaintext, hash, nonce, err := GenerateSyncTokenForUser(norm)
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
