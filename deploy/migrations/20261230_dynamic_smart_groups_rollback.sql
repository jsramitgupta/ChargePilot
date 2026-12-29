BEGIN;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM remote_script_tasks
        WHERE smart_group_id IS NOT NULL
    ) THEN
        RAISE EXCEPTION
            'Delete or retarget group-targeted script tasks before rolling back dynamic Smart Groups.';
    END IF;
    IF EXISTS (
        SELECT 1
        FROM smart_groups AS smart_group
        WHERE NOT EXISTS (
            SELECT 1
            FROM sensor_assignments AS assignment
            WHERE assignment.group_id = smart_group.id
        )
    ) THEN
        RAISE EXCEPTION
            'Delete dynamic Smart Groups without legacy sensor assignments before rolling back.';
    END IF;
END
$$;

DROP INDEX IF EXISTS uq_remote_script_runs_active_task_endpoint;
CREATE UNIQUE INDEX IF NOT EXISTS uq_remote_script_runs_active_task
    ON remote_script_runs (task_id)
    WHERE status IN ('queued', 'claimed', 'running');

DROP INDEX IF EXISTS ix_remote_script_tasks_group_due;
ALTER TABLE remote_script_tasks
    DROP CONSTRAINT IF EXISTS ck_remote_script_task_target,
    DROP COLUMN IF EXISTS schedule_error,
    DROP COLUMN IF EXISTS smart_group_id,
    ALTER COLUMN endpoint_id SET NOT NULL;

UPDATE sensor_assignments AS assignment
SET enabled = backup.enabled
FROM migration_backup_20261230_sensor_assignment_state AS backup
WHERE assignment.id = backup.assignment_id;

UPDATE sensor_executions AS execution
SET status = backup.status,
    completed_at = backup.completed_at,
    lease_expires_at = backup.lease_expires_at,
    lease_token_hash = backup.lease_token_hash
FROM migration_backup_20261230_sensor_execution_state AS backup
WHERE execution.id = backup.execution_id;

DROP TABLE IF EXISTS migration_backup_20261230_sensor_assignment_state;
DROP TABLE IF EXISTS migration_backup_20261230_sensor_execution_state;
DROP INDEX IF EXISTS ix_endpoints_tenant_platform_class_os_version;
ALTER TABLE endpoints
    DROP COLUMN IF EXISTS os_version_key,
    DROP COLUMN IF EXISTS os_version;

COMMIT;
