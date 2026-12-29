BEGIN;

ALTER TABLE endpoints
    ADD COLUMN IF NOT EXISTS os_version VARCHAR(64),
    ADD COLUMN IF NOT EXISTS os_version_key VARCHAR(87);

CREATE INDEX IF NOT EXISTS ix_endpoints_tenant_platform_class_os_version
    ON endpoints (tenant_id, platform, device_class, os_version_key);

ALTER TABLE remote_script_tasks
    ALTER COLUMN endpoint_id DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS smart_group_id VARCHAR(36)
        REFERENCES smart_groups(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS schedule_error VARCHAR(255);

ALTER TABLE remote_script_tasks
    ADD CONSTRAINT ck_remote_script_task_target
    CHECK (
        (endpoint_id IS NOT NULL AND smart_group_id IS NULL)
        OR (endpoint_id IS NULL AND smart_group_id IS NOT NULL)
    );

CREATE INDEX IF NOT EXISTS ix_remote_script_tasks_group_due
    ON remote_script_tasks (smart_group_id, enabled, next_run_at);

DROP INDEX IF EXISTS uq_remote_script_runs_active_task;
CREATE UNIQUE INDEX IF NOT EXISTS uq_remote_script_runs_active_task_endpoint
    ON remote_script_runs (task_id, endpoint_id)
    WHERE status IN ('queued', 'claimed', 'running');

CREATE TABLE IF NOT EXISTS migration_backup_20261230_sensor_assignment_state (
    assignment_id VARCHAR(36) PRIMARY KEY,
    enabled BOOLEAN NOT NULL
);

INSERT INTO migration_backup_20261230_sensor_assignment_state (
    assignment_id,
    enabled
)
SELECT id, enabled
FROM sensor_assignments
ON CONFLICT (assignment_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS migration_backup_20261230_sensor_execution_state (
    execution_id VARCHAR(36) PRIMARY KEY,
    status VARCHAR(16) NOT NULL,
    completed_at TIMESTAMPTZ,
    lease_expires_at TIMESTAMPTZ,
    lease_token_hash VARCHAR(64)
);

INSERT INTO migration_backup_20261230_sensor_execution_state (
    execution_id,
    status,
    completed_at,
    lease_expires_at,
    lease_token_hash
)
SELECT id, status, completed_at, lease_expires_at, lease_token_hash
FROM sensor_executions
WHERE status IN ('queued', 'claimed')
ON CONFLICT (execution_id) DO NOTHING;

UPDATE sensor_assignments
SET enabled = FALSE
WHERE enabled IS TRUE;

UPDATE sensor_executions
SET status = 'cancelled',
    completed_at = COALESCE(completed_at, NOW()),
    lease_expires_at = NULL,
    lease_token_hash = NULL
WHERE status IN ('queued', 'claimed');

COMMIT;
