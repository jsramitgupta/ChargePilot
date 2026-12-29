from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class RemoteScriptTask(Base):
    __tablename__ = "remote_script_tasks"
    __table_args__ = (
        CheckConstraint(
            "language IN ('powershell', 'python')",
            name="ck_remote_script_task_language",
        ),
        CheckConstraint(
            "(schedule_mode = 'once' AND interval_minutes IS NULL) OR "
            "(schedule_mode = 'interval' AND interval_minutes BETWEEN 15 AND 10080)",
            name="ck_remote_script_task_schedule",
        ),
        CheckConstraint(
            "schedule_mode IN ('once', 'interval')",
            name="ck_remote_script_task_schedule_mode",
        ),
        CheckConstraint(
            "timeout_seconds BETWEEN 10 AND 600",
            name="ck_remote_script_task_timeout",
        ),
        CheckConstraint(
            "(endpoint_id IS NOT NULL AND smart_group_id IS NULL) OR "
            "(endpoint_id IS NULL AND smart_group_id IS NOT NULL)",
            name="ck_remote_script_task_target",
        ),
        CheckConstraint(
            "task_type IN ('script', 'sensor')",
            name="ck_remote_script_task_type",
        ),
        CheckConstraint(
            "(task_type = 'script' AND sensor_key IS NULL AND sensor_value_type IS NULL) OR "
            "(task_type = 'sensor' AND sensor_key IS NOT NULL AND "
            "sensor_value_type IN ('string', 'integer', 'boolean', 'datetime'))",
            name="ck_remote_script_task_sensor_metadata",
        ),
        Index(
            "ix_remote_script_tasks_endpoint_due",
            "endpoint_id",
            "enabled",
            "next_run_at",
        ),
        Index(
            "ix_remote_script_tasks_group_due",
            "smart_group_id",
            "enabled",
            "next_run_at",
        ),
        Index("ix_remote_script_tasks_tenant_updated", "tenant_id", "updated_at"),
        Index(
            "uq_remote_script_tasks_tenant_sensor_key",
            "tenant_id",
            "sensor_key",
            unique=True,
            postgresql_where=text("task_type = 'sensor'"),
            sqlite_where=text("task_type = 'sensor'"),
        ),
    )

    id: Mapped[str] = mapped_column(
        String(36), primary_key=True, default=lambda: str(uuid4())
    )
    tenant_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False
    )
    endpoint_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("endpoints.id", ondelete="CASCADE"), nullable=True
    )
    smart_group_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("smart_groups.id", ondelete="RESTRICT"), nullable=True
    )
    created_by: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    task_type: Mapped[str] = mapped_column(
        String(16), nullable=False, default="script", server_default="script"
    )
    sensor_key: Mapped[str | None] = mapped_column(String(64), nullable=True)
    sensor_description: Mapped[str | None] = mapped_column(String(255), nullable=True)
    sensor_value_type: Mapped[str | None] = mapped_column(String(16), nullable=True)
    language: Mapped[str] = mapped_column(String(16), nullable=False)
    script_ciphertext: Mapped[str] = mapped_column(Text, nullable=False)
    schedule_mode: Mapped[str] = mapped_column(String(16), nullable=False)
    interval_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    timeout_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=300)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    execution_acknowledged_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    next_run_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    next_run_number: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    schedule_error: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC)
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(UTC),
        onupdate=lambda: datetime.now(UTC),
    )


class RemoteScriptRun(Base):
    __tablename__ = "remote_script_runs"
    __table_args__ = (
        CheckConstraint(
            "status IN ('queued', 'claimed', 'running', 'succeeded', 'failed', "
            "'cancelled', 'timed_out', 'expired')",
            name="ck_remote_script_run_status",
        ),
        UniqueConstraint(
            "task_id", "run_number", name="uq_remote_script_run_task_number"
        ),
        Index(
            "ix_remote_script_runs_endpoint_status",
            "endpoint_id",
            "status",
            "created_at",
        ),
        Index(
            "uq_remote_script_runs_active_task_endpoint",
            "task_id",
            "endpoint_id",
            unique=True,
            postgresql_where=text("status IN ('queued', 'claimed', 'running')"),
            sqlite_where=text("status IN ('queued', 'claimed', 'running')"),
        ),
        Index("ix_remote_script_runs_task_created", "task_id", "created_at"),
        Index("ix_remote_script_runs_tenant_created", "tenant_id", "created_at"),
    )

    id: Mapped[str] = mapped_column(
        String(36), primary_key=True, default=lambda: str(uuid4())
    )
    tenant_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False
    )
    task_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("remote_script_tasks.id", ondelete="CASCADE"), nullable=False
    )
    endpoint_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("endpoints.id", ondelete="CASCADE"), nullable=False
    )
    run_number: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="queued")
    exit_code: Mapped[int | None] = mapped_column(Integer, nullable=True)
    error: Mapped[str | None] = mapped_column(String(255), nullable=True)
    output_bytes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_output_sequence: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    claim_token_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    lease_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    cancel_requested_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC)
    )
    started_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


class RemoteScriptOutput(Base):
    __tablename__ = "remote_script_outputs"
    __table_args__ = (
        CheckConstraint(
            "stream IN ('stdout', 'stderr', 'system')",
            name="ck_remote_script_output_stream",
        ),
    )

    run_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("remote_script_runs.id", ondelete="CASCADE"),
        primary_key=True,
    )
    sequence: Mapped[int] = mapped_column(Integer, primary_key=True)
    stream: Mapped[str] = mapped_column(String(8), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    byte_count: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC)
    )
