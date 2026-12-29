from datetime import UTC, datetime

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class SmtpConfiguration(Base):
    __tablename__ = "smtp_configurations"
    __table_args__ = (
        UniqueConstraint("tenant_id", name="uq_smtp_configurations_tenant_id"),
        CheckConstraint(
            "(scope_key = 'global' AND tenant_id IS NULL) OR "
            "(scope_key = 'tenant:' || tenant_id AND tenant_id IS NOT NULL)",
            name="ck_smtp_configurations_scope",
        ),
        CheckConstraint(
            "smtp_port >= 1 AND smtp_port <= 65535",
            name="ck_smtp_configurations_port",
        ),
        CheckConstraint(
            "NOT (smtp_use_starttls AND smtp_use_ssl)",
            name="ck_smtp_configurations_tls",
        ),
    )

    scope_key: Mapped[str] = mapped_column(String(80), primary_key=True)
    tenant_id: Mapped[str | None] = mapped_column(
        String(36),
        ForeignKey("tenants.id", ondelete="CASCADE"),
        nullable=True,
    )
    smtp_host: Mapped[str] = mapped_column(String(253), nullable=False)
    smtp_port: Mapped[int] = mapped_column(Integer, nullable=False)
    smtp_username: Mapped[str] = mapped_column(String(254), nullable=False)
    smtp_password_encrypted: Mapped[str] = mapped_column(Text, nullable=False)
    smtp_from_email: Mapped[str] = mapped_column(String(254), nullable=False)
    smtp_from_name: Mapped[str] = mapped_column(String(160), nullable=False, default="ChargePilot")
    smtp_use_starttls: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    smtp_use_ssl: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(UTC),
        onupdate=lambda: datetime.now(UTC),
    )
