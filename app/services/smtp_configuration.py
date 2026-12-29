from dataclasses import dataclass
from typing import Literal

from pydantic import SecretStr
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.smtp_configuration import SmtpConfiguration
from app.services.local_key_service import decrypt_sensitive_text


SmtpSource = Literal["tenant", "global", "environment"]


@dataclass(frozen=True, slots=True)
class SmtpTransport:
    host: str
    port: int
    username: str
    password: SecretStr
    from_email: str
    from_name: str
    use_starttls: bool
    use_ssl: bool
    source: SmtpSource


def smtp_scope_key(tenant_id: str | None) -> str:
    return f"tenant:{tenant_id}" if tenant_id is not None else "global"


def smtp_configuration_from_row(
    row: SmtpConfiguration,
    *,
    source: Literal["tenant", "global"],
) -> SmtpTransport:
    return SmtpTransport(
        host=row.smtp_host,
        port=row.smtp_port,
        username=row.smtp_username,
        password=SecretStr(decrypt_sensitive_text(row.smtp_password_encrypted)),
        from_email=row.smtp_from_email,
        from_name=row.smtp_from_name,
        use_starttls=row.smtp_use_starttls,
        use_ssl=row.smtp_use_ssl,
        source=source,
    )


def smtp_configuration_from_environment() -> SmtpTransport | None:
    if not settings.smtp_configured:
        return None
    return SmtpTransport(
        host=settings.smtp_host,
        port=settings.smtp_port,
        username=settings.smtp_username,
        password=settings.smtp_password,
        from_email=settings.smtp_from_email,
        from_name=settings.smtp_from_name,
        use_starttls=settings.smtp_use_starttls,
        use_ssl=settings.smtp_use_ssl,
        source="environment",
    )


def resolve_smtp_configuration(
    db: Session,
    tenant_id: str | None,
) -> SmtpTransport | None:
    if tenant_id is not None:
        tenant_row = db.get(SmtpConfiguration, smtp_scope_key(tenant_id))
        if tenant_row is not None:
            return smtp_configuration_from_row(tenant_row, source="tenant")

    global_row = db.get(SmtpConfiguration, "global")
    if global_row is not None:
        return smtp_configuration_from_row(global_row, source="global")

    return smtp_configuration_from_environment()
