-- +goose Up
ALTER TABLE family_photos ADD COLUMN IF NOT EXISTS slot SMALLINT NOT NULL DEFAULT 1;
ALTER TABLE family_photos DROP CONSTRAINT IF EXISTS family_photos_slot_check;
ALTER TABLE family_photos ADD CONSTRAINT family_photos_slot_check CHECK (slot IN (1, 2));
ALTER TABLE family_photos DROP CONSTRAINT IF EXISTS family_photos_pkey;
ALTER TABLE family_photos ADD CONSTRAINT family_photos_pkey PRIMARY KEY (family_id, slot);

-- +goose Down
DELETE FROM family_photos WHERE slot <> 1;
ALTER TABLE family_photos DROP CONSTRAINT IF EXISTS family_photos_pkey;
ALTER TABLE family_photos ADD CONSTRAINT family_photos_pkey PRIMARY KEY (family_id);
ALTER TABLE family_photos DROP CONSTRAINT IF EXISTS family_photos_slot_check;
ALTER TABLE family_photos DROP COLUMN IF EXISTS slot;
