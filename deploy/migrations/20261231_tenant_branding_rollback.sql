BEGIN;

ALTER TABLE tenants
    DROP CONSTRAINT IF EXISTS ck_tenants_light_mode_text_color_hex,
    DROP CONSTRAINT IF EXISTS ck_tenants_light_mode_primary_color_hex,
    DROP COLUMN IF EXISTS light_mode_text_color,
    DROP COLUMN IF EXISTS light_mode_primary_color;

COMMIT;
