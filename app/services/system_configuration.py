from dataclasses import dataclass
import re
from typing import Literal

from pydantic import SecretStr
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.system_setting import SystemSetting
from app.services.local_key_service import decrypt_sensitive_text


TURNSTILE_SITE_KEY = "turnstile_site_key"
TURNSTILE_SECRET_KEY_ENCRYPTED = "turnstile_secret_key_encrypted"
SUPPORT_RECIPIENT = "support_recipient"
EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


@dataclass(frozen=True, slots=True)
class TurnstileConfiguration:
    site_key: str
    secret_key: SecretStr | None
    source: Literal["database", "environment", "none"]

    @property
    def secret_configured(self) -> bool:
        return bool(self.secret_key and self.secret_key.get_secret_value())

    @property
    def configured(self) -> bool:
        return bool(self.site_key and self.secret_configured)


def resolve_turnstile_configuration(db: Session) -> TurnstileConfiguration:
    site_setting = db.get(SystemSetting, TURNSTILE_SITE_KEY)
    secret_setting = db.get(SystemSetting, TURNSTILE_SECRET_KEY_ENCRYPTED)
    if site_setting is not None or secret_setting is not None:
        secret = (
            SecretStr(decrypt_sensitive_text(secret_setting.value))
            if secret_setting is not None
            else None
        )
        return TurnstileConfiguration(
            site_key=site_setting.value if site_setting is not None else "",
            secret_key=secret,
            source="database",
        )

    site_key = settings.turnstile_site_key
    secret = settings.turnstile_secret_key
    if site_key or secret.get_secret_value():
        return TurnstileConfiguration(
            site_key=site_key,
            secret_key=secret if secret.get_secret_value() else None,
            source="environment",
        )

    return TurnstileConfiguration(site_key="", secret_key=None, source="none")


def resolve_support_recipient(db: Session) -> tuple[str, Literal["database", "environment"]]:
    saved = db.get(SystemSetting, SUPPORT_RECIPIENT)
    recipient = saved.value if saved is not None else settings.support_recipient
    source: Literal["database", "environment"] = "database" if saved is not None else "environment"
    if not EMAIL_PATTERN.fullmatch(recipient):
        raise RuntimeError("The configured support recipient is not a valid email address.")
    return recipient, source


def set_system_setting(db: Session, key: str, value: str) -> None:
    setting = db.get(SystemSetting, key)
    if setting is None:
        db.add(SystemSetting(key=key, value=value))
    else:
        setting.value = value
