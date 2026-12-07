package store

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/pavolmarko/thweb-backend/internal/models"
)

func TestIsMutatingSQL(t *testing.T) {
	tests := []struct {
		name     string
		sql      string
		mutating bool
	}{
		{
			name:     "simple select",
			sql:      "SELECT id, name FROM roles WHERE id = $1",
			mutating: false,
		},
		{
			name:     "select with leading comment and string containing INSERT",
			sql:      "-- read query\n/* block comment */\nSELECT 'INSERT INTO foo' AS txt, id FROM parents",
			mutating: false,
		},
		{
			name:     "read-only CTE",
			sql:      "WITH active AS (SELECT id FROM families) SELECT * FROM active",
			mutating: false,
		},
		{
			name:     "direct insert returning",
			sql:      "INSERT INTO user_sync_tokens (user_email) VALUES ($1) RETURNING id",
			mutating: true,
		},
		{
			name:     "direct update",
			sql:      "UPDATE parents SET first_name = $1 WHERE id = $2",
			mutating: true,
		},
		{
			name:     "direct delete",
			sql:      "DELETE FROM roles WHERE id = $1",
			mutating: true,
		},
		{
			name:     "data-modifying CTE",
			sql:      "WITH ins AS (INSERT INTO roles (id) VALUES ('x') RETURNING id) SELECT id FROM ins",
			mutating: true,
		},
		{
			name:     "select for update",
			sql:      "SELECT id FROM calendar_events FOR UPDATE",
			mutating: true,
		},
		{
			name:     "truncate",
			sql:      "TRUNCATE TABLE dashboard_todos CASCADE",
			mutating: true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := isMutatingSQL(tc.sql)
			if got != tc.mutating {
				t.Errorf("isMutatingSQL(%q) = %v, want %v", tc.sql, got, tc.mutating)
			}
		})
	}
}

func TestStoreReadOnlyContextBlocksAllMutations(t *testing.T) {
	dbURL := "postgres://postgres:postgres@localhost:5432/thweb?sslmode=disable"
	pool, err := pgxpool.New(context.Background(), dbURL)
	if err != nil {
		t.Skipf("skipping test: unable to connect to db: %v", err)
	}
	defer pool.Close()
	if err := pool.Ping(context.Background()); err != nil {
		t.Skipf("skipping test: unable to ping db: %v", err)
	}

	s := NewStore(pool)
	roCtx := WithReadOnlyContext(context.Background())

	// 1. Read queries must still succeed
	if _, err := s.ListRoles(roCtx); err != nil {
		t.Fatalf("expected ListRoles to succeed in read-only context, got: %v", err)
	}

	// 2. Exec-based mutation must be rejected with ErrReadOnlySimulation
	err = s.DeleteUserSyncToken(roCtx, "readonly.guard.test@example.com")
	if !errors.Is(err, ErrReadOnlySimulation) {
		t.Fatalf("expected ErrReadOnlySimulation on Exec mutation, got: %v", err)
	}

	// 3. QueryRow-based mutation (INSERT ... RETURNING) must be rejected with ErrReadOnlySimulation
	_, _, _, err = s.UpsertUserSyncToken(roCtx, "readonly.guard.test@example.com", nil, "Test")
	if !errors.Is(err, ErrReadOnlySimulation) {
		t.Fatalf("expected ErrReadOnlySimulation on QueryRow INSERT mutation, got: %v", err)
	}

	// 4. WithTx-based mutation must be rejected by PostgreSQL READ ONLY transaction
	_, err = s.CreateCalendarEvent(roCtx, uuid.Nil, models.CalendarEvent{
		EventType: "sommerfest",
		Title:     "Should Fail ReadOnly",
		StartDate: "2099-05-01",
		EndDate:   "2099-05-01",
	}, "developer@example.com")
	if err == nil {
		t.Fatal("expected WithTx mutation to fail in read-only context, but it succeeded")
	}
	if !strings.Contains(strings.ToLower(err.Error()), "read-only") {
		t.Errorf("expected PostgreSQL read-only transaction error, got: %v", err)
	}
}
