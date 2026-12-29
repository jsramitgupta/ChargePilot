BEGIN;

ALTER TABLE tenants
    ADD COLUMN IF NOT EXISTS light_mode_primary_color VARCHAR(7),
    ADD COLUMN IF NOT EXISTS light_mode_text_color VARCHAR(7);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.tenants'::regclass
          AND conname = 'ck_tenants_light_mode_primary_color_hex'
    ) THEN
        ALTER TABLE tenants
            ADD CONSTRAINT ck_tenants_light_mode_primary_color_hex
            CHECK (
                light_mode_primary_color IS NULL
                OR light_mode_primary_color ~ '^#[0-9A-Fa-f]{6}$'
            );
    END IF;
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.tenants'::regclass
          AND conname = 'ck_tenants_light_mode_text_color_hex'
    ) THEN
        ALTER TABLE tenants
            ADD CONSTRAINT ck_tenants_light_mode_text_color_hex
            CHECK (
                light_mode_text_color IS NULL
                OR light_mode_text_color ~ '^#[0-9A-Fa-f]{6}$'
            );
    END IF;
END
$$;

COMMIT;
