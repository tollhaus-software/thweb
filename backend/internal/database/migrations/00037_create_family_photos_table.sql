-- +goose Up
CREATE TABLE IF NOT EXISTS family_photos (
    family_id UUID PRIMARY KEY REFERENCES families(id) ON DELETE CASCADE,
    mime_type TEXT NOT NULL DEFAULT 'image/jpeg',
    full_data BYTEA NOT NULL,
    thumb_data BYTEA NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    file_size BIGINT NOT NULL,
    updated_by TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS update_family_photos_updated_at ON family_photos;
CREATE TRIGGER update_family_photos_updated_at
BEFORE UPDATE ON family_photos
FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

-- +goose Down
DROP TRIGGER IF EXISTS update_family_photos_updated_at ON family_photos;
DROP TABLE IF EXISTS family_photos CASCADE;
