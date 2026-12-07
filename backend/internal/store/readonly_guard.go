package store

import (
	"context"
	"errors"
	"strings"
	"unicode"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ErrReadOnlySimulation is returned when a database mutation is attempted under a read-only simulation context.
var ErrReadOnlySimulation = errors.New("read-only mode: modifying actions are disabled while simulating another user")

type readOnlyContextKeyType struct{}

var readOnlyContextKey = readOnlyContextKeyType{}

// WithReadOnlyContext marks ctx as read-only so Store refuses any DB mutation
// and opens all transactions with PostgreSQL READ ONLY access mode.
func WithReadOnlyContext(ctx context.Context) context.Context {
	return context.WithValue(ctx, readOnlyContextKey, true)
}

// IsReadOnlyContext reports whether ctx has read-only database enforcement enabled.
func IsReadOnlyContext(ctx context.Context) bool {
	if ctx == nil {
		return false
	}
	v, _ := ctx.Value(readOnlyContextKey).(bool)
	return v
}

type readOnlyPool struct {
	pool *pgxpool.Pool
}

type errRow struct {
	err error
}

func (r errRow) Scan(dest ...any) error {
	return r.err
}

func (p *readOnlyPool) Begin(ctx context.Context) (pgx.Tx, error) {
	if IsReadOnlyContext(ctx) {
		return p.pool.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly})
	}
	return p.pool.Begin(ctx)
}

func (p *readOnlyPool) BeginTx(ctx context.Context, txOptions pgx.TxOptions) (pgx.Tx, error) {
	if IsReadOnlyContext(ctx) {
		txOptions.AccessMode = pgx.ReadOnly
	}
	return p.pool.BeginTx(ctx, txOptions)
}

func (p *readOnlyPool) Exec(ctx context.Context, sql string, arguments ...any) (pgconn.CommandTag, error) {
	if IsReadOnlyContext(ctx) {
		return pgconn.CommandTag{}, ErrReadOnlySimulation
	}
	return p.pool.Exec(ctx, sql, arguments...)
}

func (p *readOnlyPool) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	if IsReadOnlyContext(ctx) && isMutatingSQL(sql) {
		return nil, ErrReadOnlySimulation
	}
	return p.pool.Query(ctx, sql, args...)
}

func (p *readOnlyPool) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	if IsReadOnlyContext(ctx) && isMutatingSQL(sql) {
		return errRow{err: ErrReadOnlySimulation}
	}
	return p.pool.QueryRow(ctx, sql, args...)
}

// isMutatingSQL conservatively detects non-read-only SQL statements (including CTEs containing
// INSERT/UPDATE/DELETE/DDL, or multi-statement queries) while ignoring string literals and comments.
func isMutatingSQL(sql string) bool {
	tokens := tokenizeSQLKeywords(sql)
	if len(tokens) == 0 {
		return false
	}
	switch tokens[0] {
	case "SELECT", "WITH", "SHOW", "EXPLAIN", "VALUES":
		// Allowed read-only leading keywords, unless any mutating keyword appears
		// (e.g. data-modifying CTE `WITH ... AS (INSERT/UPDATE/DELETE ...)` or stacked statements).
	default:
		return true
	}

	for i, tok := range tokens {
		switch tok {
		case "INSERT", "UPDATE", "DELETE", "MERGE", "TRUNCATE",
			"CREATE", "ALTER", "DROP", "GRANT", "REVOKE", "COPY", "CALL", "DO", "LOCK":
			return true
		case "FOR":
			if i+1 < len(tokens) && (tokens[i+1] == "UPDATE" || tokens[i+1] == "NO" || tokens[i+1] == "SHARE" || tokens[i+1] == "KEY") {
				return true
			}
		}
	}
	return false
}

// tokenizeSQLKeywords extracts uppercase identifier/keyword tokens from SQL,
// skipping whitespace, -- line comments, /* block comments */, single-quoted literals,
// and double-quoted identifiers.
func tokenizeSQLKeywords(sql string) []string {
	var tokens []string
	n := len(sql)
	i := 0
	for i < n {
		c := sql[i]
		// Skip whitespace
		if c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f' {
			i++
			continue
		}
		// Skip -- line comment
		if c == '-' && i+1 < n && sql[i+1] == '-' {
			i += 2
			for i < n && sql[i] != '\n' {
				i++
			}
			continue
		}
		// Skip /* block comment */
		if c == '/' && i+1 < n && sql[i+1] == '*' {
			i += 2
			for i+1 < n && !(sql[i] == '*' && sql[i+1] == '/') {
				i++
			}
			if i+1 < n {
				i += 2
			}
			continue
		}
		// Skip single-quoted string literal (handles '' escapes)
		if c == '\'' {
			i++
			for i < n {
				if sql[i] == '\'' {
					if i+1 < n && sql[i+1] == '\'' {
						i += 2
						continue
					}
					i++
					break
				}
				i++
			}
			continue
		}
		// Skip double-quoted identifier (handles "" escapes)
		if c == '"' {
			i++
			for i < n {
				if sql[i] == '"' {
					if i+1 < n && sql[i+1] == '"' {
						i += 2
						continue
					}
					i++
					break
				}
				i++
			}
			continue
		}
		// Collect identifier/keyword token
		if unicode.IsLetter(rune(c)) || c == '_' {
			start := i
			for i < n && (unicode.IsLetter(rune(sql[i])) || unicode.IsDigit(rune(sql[i])) || sql[i] == '_') {
				i++
			}
			tokens = append(tokens, strings.ToUpper(sql[start:i]))
			continue
		}
		i++
	}
	return tokens
}
