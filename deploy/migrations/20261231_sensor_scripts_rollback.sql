BEGIN;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM remote_script_tasks
        WHERE task_type = 'sensor'
    ) THEN
        RAISE EXCEPTION
            'Delete Sensor Scripts and their group criteria before rolling back Sensor Scripts.';
    END IF;
    IF EXISTS (
        SELECT 1
        FROM smart_groups
        WHERE criteria_json LIKE '%"sensor_filters"%'
    ) THEN
        RAISE EXCEPTION
            'Remove Sensor Script criteria from Smart Groups before rolling back Sensor Scripts.';
    END IF;
END
$$;

DROP TABLE IF EXISTS endpoint_sensor_values;
DROP INDEX IF EXISTS uq_remote_script_tasks_tenant_sensor_key;

ALTER TABLE remote_script_tasks
    DROP CONSTRAINT IF EXISTS ck_remote_script_task_sensor_metadata,
    DROP CONSTRAINT IF EXISTS ck_remote_script_task_type,
    DROP COLUMN IF EXISTS sensor_value_type,
    DROP COLUMN IF EXISTS sensor_description,
    DROP COLUMN IF EXISTS sensor_key,
    DROP COLUMN IF EXISTS task_type;

COMMIT;
