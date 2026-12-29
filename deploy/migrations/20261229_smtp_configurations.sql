BEGIN;

CREATE TABLE IF NOT EXISTS smtp_configurations (
    scope_key VARCHAR(80) PRIMARY KEY,
    tenant_id VARCHAR(36) REFERENCES tenants(id) ON DELETE CASCADE,
    smtp_host VARCHAR(253) NOT NULL,
    smtp_port INTEGER NOT NULL,
    smtp_username VARCHAR(254) NOT NULL,
    smtp_password_encrypted TEXT NOT NULL,
    smtp_from_email VARCHAR(254) NOT NULL,
    smtp_from_name VARCHAR(160) NOT NULL DEFAULT 'ChargePilot',
    smtp_use_starttls BOOLEAN NOT NULL DEFAULT TRUE,
    smtp_use_ssl BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_smtp_configurations_tenant_id UNIQUE (tenant_id),
    CONSTRAINT ck_smtp_configurations_scope CHECK (
        (scope_key = 'global' AND tenant_id IS NULL)
        OR (scope_key = 'tenant:' || tenant_id AND tenant_id IS NOT NULL)
    ),
    CONSTRAINT ck_smtp_configurations_port CHECK (
        smtp_port >= 1 AND smtp_port <= 65535
    ),
    CONSTRAINT ck_smtp_configurations_tls CHECK (
        NOT (smtp_use_starttls AND smtp_use_ssl)
    )
);

COMMIT;
