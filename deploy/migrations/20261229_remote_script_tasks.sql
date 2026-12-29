BEGIN;

CREATE TABLE IF NOT EXISTS remote_script_tasks (
    id VARCHAR(36) PRIMARY KEY,
    tenant_id VARCHAR(36) NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    endpoint_id VARCHAR(36) NOT NULL REFERENCES endpoints(id) ON DELETE CASCADE,
    created_by VARCHAR(36) REFERENCES users(id) ON DELETE SET NULL,
    name VARCHAR(120) NOT NULL,
    language VARCHAR(16) NOT NULL,
    script_ciphertext TEXT NOT NULL,
    schedule_mode VARCHAR(16) NOT NULL,
    interval_minutes INTEGER,
    timeout_seconds INTEGER NOT NULL DEFAULT 300,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    execution_acknowledged_at TIMESTAMPTZ NOT NULL,
    next_run_at TIMESTAMPTZ,
    next_run_number INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT ck_remote_script_task_language
        CHECK (language IN ('powershell', 'python')),
    CONSTRAINT ck_remote_script_task_schedule_mode
        CHECK (schedule_mode IN ('once', 'interval')),
    CONSTRAINT ck_remote_script_task_schedule
        CHECK (
            (schedule_mode = 'once' AND interval_minutes IS NULL)
            OR (schedule_mode = 'interval' AND interval_minutes BETWEEN 15 AND 10080)
        ),
    CONSTRAINT ck_remote_script_task_timeout
        CHECK (timeout_seconds BETWEEN 10 AND 600)
);

CREATE INDEX IF NOT EXISTS ix_remote_script_tasks_endpoint_due
    ON remote_script_tasks (endpoint_id, enabled, next_run_at);
CREATE INDEX IF NOT EXISTS ix_remote_script_tasks_tenant_updated
    ON remote_script_tasks (tenant_id, updated_at);

CREATE TABLE IF NOT EXISTS remote_script_runs (
    id VARCHAR(36) PRIMARY KEY,
    tenant_id VARCHAR(36) NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    task_id VARCHAR(36) NOT NULL REFERENCES remote_script_tasks(id) ON DELETE CASCADE,
    endpoint_id VARCHAR(36) NOT NULL REFERENCES endpoints(id) ON DELETE CASCADE,
    run_number INTEGER NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'queued',
    exit_code INTEGER,
    error VARCHAR(255),
    output_bytes INTEGER NOT NULL DEFAULT 0,
    last_output_sequence INTEGER NOT NULL DEFAULT 0,
    claim_token_hash VARCHAR(64),
    expires_at TIMESTAMPTZ NOT NULL,
    lease_expires_at TIMESTAMPTZ,
    cancel_requested_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    CONSTRAINT ck_remote_script_run_status
        CHECK (status IN (
            'queued', 'claimed', 'running', 'succeeded', 'failed',
            'cancelled', 'timed_out', 'expired'
        )),
    CONSTRAINT uq_remote_script_run_task_number UNIQUE (task_id, run_number)
);

CREATE INDEX IF NOT EXISTS ix_remote_script_runs_endpoint_status
    ON remote_script_runs (endpoint_id, status, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_remote_script_runs_active_task
    ON remote_script_runs (task_id)
    WHERE status IN ('queued', 'claimed', 'running');
CREATE INDEX IF NOT EXISTS ix_remote_script_runs_task_created
    ON remote_script_runs (task_id, created_at);
CREATE INDEX IF NOT EXISTS ix_remote_script_runs_tenant_created
    ON remote_script_runs (tenant_id, created_at);

CREATE TABLE IF NOT EXISTS remote_script_outputs (
    run_id VARCHAR(36) NOT NULL REFERENCES remote_script_runs(id) ON DELETE CASCADE,
    sequence INTEGER NOT NULL,
    stream VARCHAR(8) NOT NULL,
    content TEXT NOT NULL,
    byte_count INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT pk_remote_script_outputs PRIMARY KEY (run_id, sequence),
    CONSTRAINT ck_remote_script_output_stream
        CHECK (stream IN ('stdout', 'stderr', 'system'))
);

COMMIT;
