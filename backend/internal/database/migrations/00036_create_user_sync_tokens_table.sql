-- +goose Up
-- +goose StatementBegin
CREATE TABLE IF NOT EXISTS user_sync_tokens (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_email TEXT NOT NULL UNIQUE,
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    token_hash BYTEA NOT NULL UNIQUE,
    token_nonce BYTEA NOT NULL DEFAULT '\x'::bytea,
    label TEXT NOT NULL DEFAULT 'Mobile Sync',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE user_sync_tokens ADD COLUMN IF NOT EXISTS token_nonce BYTEA NOT NULL DEFAULT '\x'::bytea;

CREATE INDEX IF NOT EXISTS idx_user_sync_tokens_hash ON user_sync_tokens (token_hash);
CREATE INDEX IF NOT EXISTS idx_user_sync_tokens_user_id ON user_sync_tokens (user_id);

DROP TRIGGER IF EXISTS update_user_sync_tokens_updated_at ON user_sync_tokens;
CREATE TRIGGER update_user_sync_tokens_updated_at BEFORE UPDATE ON user_sync_tokens FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'users', 'roles', 'user_roles', 'calendar_events',
        'meal_plan_from_sheets', 'meal_allergens', 'families', 'parents',
        'children', 'children_group_changes', 'employees', 'jobs',
        'parent_jobs', 'employee_jobs'
    ] LOOP
        IF EXISTS (SELECT FROM pg_catalog.pg_tables WHERE schemaname = 'public' AND tablename = tbl) THEN
            IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'thweb_sync_ro') THEN
                EXECUTE format('GRANT SELECT ON TABLE %I TO thweb_sync_ro', tbl);
            END IF;
            IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'thweb_sync_dev_ro') THEN
                EXECUTE format('GRANT SELECT ON TABLE %I TO thweb_sync_dev_ro', tbl);
            END IF;
        END IF;
    END LOOP;

    -- Restrict thweb_sync_ro / thweb_sync_dev_ro on user_sync_tokens to non-secret columns only (never token_nonce)
    IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'thweb_sync_ro') THEN
        REVOKE SELECT ON TABLE user_sync_tokens FROM thweb_sync_ro;
        GRANT SELECT (id, user_email, user_id, token_hash, label, created_at, updated_at) ON TABLE user_sync_tokens TO thweb_sync_ro;
    END IF;
    IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'thweb_sync_dev_ro') THEN
        REVOKE SELECT ON TABLE user_sync_tokens FROM thweb_sync_dev_ro;
        GRANT SELECT (id, user_email, user_id, token_hash, label, created_at, updated_at) ON TABLE user_sync_tokens TO thweb_sync_dev_ro;
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP TRIGGER IF EXISTS update_user_sync_tokens_updated_at ON user_sync_tokens;
DROP TABLE IF EXISTS user_sync_tokens CASCADE;
-- +goose StatementEnd
