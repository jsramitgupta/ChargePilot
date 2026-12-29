from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class EndpointSensorValue(Base):
    __tablename__ = "endpoint_sensor_values"
    __table_args__ = (
        CheckConstraint(
            "value_type IN ('string', 'integer', 'boolean', 'datetime')",
            name="ck_endpoint_sensor_value_type",
        ),
        CheckConstraint(
            "last_run_status IN "
            "('succeeded', 'failed', 'cancelled', 'timed_out', 'expired')",
            name="ck_endpoint_sensor_value_run_status",
        ),
        UniqueConstraint(
            "task_id",
            "endpoint_id",
            name="uq_endpoint_sensor_value_task_endpoint",
        ),
        UniqueConstraint(
            "tenant_id",
            "sensor_key",
            "endpoint_id",
            name="uq_endpoint_sensor_value_tenant_key_endpoint",
        ),
        Index(
            "ix_endpoint_sensor_values_tenant_key_success",
            "tenant_id",
            "sensor_key",
            "last_success_at",
        ),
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
    sensor_key: Mapped[str] = mapped_column(String(64), nullable=False)
    value_type: Mapped[str] = mapped_column(String(16), nullable=False)
    string_value: Mapped[str | None] = mapped_column(Text, nullable=True)
    integer_value: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    boolean_value: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    datetime_value: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_attempt_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_success_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_run_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("remote_script_runs.id", ondelete="SET NULL"), nullable=True
    )
    last_run_status: Mapped[str] = mapped_column(String(16), nullable=False)
    last_error: Mapped[str | None] = mapped_column(String(255), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC)
    )
