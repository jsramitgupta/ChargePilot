BEGIN;

ALTER TABLE remote_script_tasks
    ADD COLUMN IF NOT EXISTS task_type VARCHAR(16) NOT NULL DEFAULT 'script',
    ADD COLUMN IF NOT EXISTS sensor_key VARCHAR(64),
    ADD COLUMN IF NOT EXISTS sensor_description VARCHAR(255),
    ADD COLUMN IF NOT EXISTS sensor_value_type VARCHAR(16);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.remote_script_tasks'::regclass
          AND conname = 'ck_remote_script_task_type'
    ) THEN
        ALTER TABLE remote_script_tasks
            ADD CONSTRAINT ck_remote_script_task_type
            CHECK (task_type IN ('script', 'sensor'));
    END IF;
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.remote_script_tasks'::regclass
          AND conname = 'ck_remote_script_task_sensor_metadata'
    ) THEN
        ALTER TABLE remote_script_tasks
            ADD CONSTRAINT ck_remote_script_task_sensor_metadata
            CHECK (
                (task_type = 'script'
                    AND sensor_key IS NULL
                    AND sensor_value_type IS NULL)
                OR
                (task_type = 'sensor'
                    AND sensor_key IS NOT NULL
                    AND sensor_value_type IN ('string', 'integer', 'boolean', 'datetime'))
            );
    END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_remote_script_tasks_tenant_sensor_key
    ON remote_script_tasks (tenant_id, sensor_key)
    WHERE task_type = 'sensor';

-- create_all() may have created this table without upgrading remote_script_tasks.
CREATE TABLE IF NOT EXISTS endpoint_sensor_values (
    id VARCHAR(36) PRIMARY KEY,
    tenant_id VARCHAR(36) NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    task_id VARCHAR(36) NOT NULL REFERENCES remote_script_tasks(id) ON DELETE CASCADE,
    endpoint_id VARCHAR(36) NOT NULL REFERENCES endpoints(id) ON DELETE CASCADE,
    sensor_key VARCHAR(64) NOT NULL,
    value_type VARCHAR(16) NOT NULL,
    string_value TEXT,
    integer_value BIGINT,
    boolean_value BOOLEAN,
    datetime_value TIMESTAMPTZ,
    last_attempt_at TIMESTAMPTZ,
    last_success_at TIMESTAMPTZ,
    last_run_id VARCHAR(36) REFERENCES remote_script_runs(id) ON DELETE SET NULL,
    last_run_status VARCHAR(16) NOT NULL,
    last_error VARCHAR(255),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT ck_endpoint_sensor_value_type
        CHECK (value_type IN ('string', 'integer', 'boolean', 'datetime')),
    CONSTRAINT ck_endpoint_sensor_value_run_status
        CHECK (
            last_run_status IN ('succeeded', 'failed', 'cancelled', 'timed_out', 'expired')
        ),
    CONSTRAINT uq_endpoint_sensor_value_task_endpoint
        UNIQUE (task_id, endpoint_id),
    CONSTRAINT uq_endpoint_sensor_value_tenant_key_endpoint
        UNIQUE (tenant_id, sensor_key, endpoint_id)
);

ALTER TABLE endpoint_sensor_values
    ALTER COLUMN updated_at SET DEFAULT NOW();

CREATE INDEX IF NOT EXISTS ix_endpoint_sensor_values_tenant_key_success
    ON endpoint_sensor_values (tenant_id, sensor_key, last_success_at);

COMMIT;
