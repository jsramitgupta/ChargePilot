import logging
import re

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field, SecretStr, field_validator
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.authorization import get_authenticated_user, is_super_admin_user
from app.core.database import get_db
from app.models.system_setting import SystemSetting
from app.models.user import User
from app.services.local_key_service import encrypt_sensitive_text
from app.services.system_configuration import (
    SUPPORT_RECIPIENT,
    TURNSTILE_SECRET_KEY_ENCRYPTED,
    TURNSTILE_SITE_KEY,
    resolve_support_recipient,
    resolve_turnstile_configuration,
    set_system_setting,
)


router = APIRouter(prefix="/admin/advanced-settings", tags=["advanced settings"])
logger = logging.getLogger("chargepilot.advanced_settings")
EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class TurnstileSettingsUpdate(BaseModel):
    site_key: str = Field(min_length=1, max_length=255)
    secret_key: SecretStr | None = None

    @field_validator("site_key")
    @classmethod
    def normalize_site_key(cls, value: str) -> str:
        site_key = value.strip()
        if not site_key or any(character.isspace() for character in site_key):
            raise ValueError("Enter a valid Cloudflare Turnstile site key.")
        return site_key

    @field_validator("secret_key")
    @classmethod
    def normalize_secret_key(cls, value: SecretStr | None) -> SecretStr | None:
        if value is None:
            return None
        secret = value.get_secret_value().strip()
        if len(secret) > 255:
            raise ValueError("The Cloudflare Turnstile secret key is too long.")
        return SecretStr(secret) if secret else None


class SupportRecipientUpdate(BaseModel):
    support_recipient: str = Field(min_length=3, max_length=254)

    @field_validator("support_recipient")
    @classmethod
    def normalize_support_recipient(cls, value: str) -> str:
        address = value.strip().casefold()
        if not EMAIL_PATTERN.fullmatch(address):
            raise ValueError("Enter a valid support inbox email address.")
        return address


def _require_super_admin(user: User) -> None:
    if not is_super_admin_user(user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only a Super Admin can manage advanced system settings.",
        )


def _settings_payload(db: Session) -> dict[str, object]:
    turnstile = resolve_turnstile_configuration(db)
    recipient, recipient_source = resolve_support_recipient(db)
    return {
        "turnstile": {
            "configuration_saved": turnstile.source == "database",
            "configured": turnstile.configured,
            "secret_configured": turnstile.secret_configured,
            "site_key": turnstile.site_key,
            "source": turnstile.source,
        },
        "support_recipient": recipient,
        "support_recipient_source": recipient_source,
    }


def _get_settings_response(db: Session, response: Response) -> dict[str, object]:
    try:
        payload = _settings_payload(db)
    except RuntimeError:
        logger.exception("Stored advanced settings could not be resolved.")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Stored advanced settings are unavailable. Verify the configured encryption key.",
        ) from None
    response.headers["Cache-Control"] = "private, no-store"
    return payload


@router.get("")
def get_advanced_settings(
    response: Response,
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    _require_super_admin(user)
    return _get_settings_response(db, response)


@router.put("/turnstile")
def update_turnstile_settings(
    payload: TurnstileSettingsUpdate,
    response: Response,
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    _require_super_admin(user)
    site_setting = db.query(SystemSetting).filter_by(key=TURNSTILE_SITE_KEY).with_for_update().first()
    secret_setting = (
        db.query(SystemSetting)
        .filter_by(key=TURNSTILE_SECRET_KEY_ENCRYPTED)
        .with_for_update()
        .first()
    )
    if payload.secret_key is not None:
        encrypted_secret = encrypt_sensitive_text(payload.secret_key.get_secret_value())
    elif site_setting is not None and site_setting.value == payload.site_key and secret_setting is not None:
        encrypted_secret = secret_setting.value
    else:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Enter the Cloudflare Turnstile secret key when creating or changing the site key.",
        )

    set_system_setting(db, TURNSTILE_SITE_KEY, payload.site_key)
    set_system_setting(db, TURNSTILE_SECRET_KEY_ENCRYPTED, encrypted_secret)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Advanced settings changed concurrently. Reload the page and try again.",
        ) from exc
    return _get_settings_response(db, response)


@router.delete("/turnstile", status_code=status.HTTP_204_NO_CONTENT)
def delete_turnstile_settings(
    response: Response,
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> Response:
    _require_super_admin(user)
    for key in (TURNSTILE_SITE_KEY, TURNSTILE_SECRET_KEY_ENCRYPTED):
        setting = db.get(SystemSetting, key)
        if setting is not None:
            db.delete(setting)
    db.commit()
    response.headers["Cache-Control"] = "private, no-store"
    response.status_code = status.HTTP_204_NO_CONTENT
    return response


@router.put("/support-recipient")
def update_support_recipient(
    payload: SupportRecipientUpdate,
    response: Response,
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    _require_super_admin(user)
    set_system_setting(db, SUPPORT_RECIPIENT, payload.support_recipient)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Advanced settings changed concurrently. Reload the page and try again.",
        ) from exc
    return _get_settings_response(db, response)


@router.delete("/support-recipient", status_code=status.HTTP_204_NO_CONTENT)
def delete_support_recipient(
    response: Response,
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> Response:
    _require_super_admin(user)
    setting = db.get(SystemSetting, SUPPORT_RECIPIENT)
    if setting is not None:
        db.delete(setting)
        db.commit()
    response.headers["Cache-Control"] = "private, no-store"
    response.status_code = status.HTTP_204_NO_CONTENT
    return response
