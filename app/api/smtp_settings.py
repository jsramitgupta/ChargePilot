import ipaddress
import logging
import re
import smtplib

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field, SecretStr, field_validator, model_validator
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.core.authorization import get_authenticated_user, is_super_admin_user
from app.core.config import settings
from app.core.database import get_db
from app.models.smtp_configuration import SmtpConfiguration
from app.models.user import User
from app.services.local_key_service import encrypt_sensitive_text
from app.services.smtp_configuration import (
    SmtpTransport,
    resolve_smtp_configuration,
    smtp_configuration_from_environment,
    smtp_scope_key,
)
from app.services.system_configuration import resolve_support_recipient
from app.services.support_email import send_smtp_test_email


router = APIRouter(prefix="/admin/smtp-settings", tags=["email settings"])
logger = logging.getLogger("chargepilot.smtp_settings")
EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
HOST_LABEL_PATTERN = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$")


class SmtpSettingsUpdate(BaseModel):
    smtp_host: str = Field(min_length=1, max_length=253)
    smtp_port: int = Field(ge=1, le=65535)
    smtp_username: str = Field(min_length=1, max_length=254)
    smtp_password: SecretStr | None = None
    smtp_from_email: str = Field(min_length=3, max_length=254)
    smtp_from_name: str = Field(default="ChargePilot", min_length=1, max_length=160)
    smtp_use_starttls: bool = True
    smtp_use_ssl: bool = False

    @field_validator("smtp_host")
    @classmethod
    def validate_smtp_host(cls, value: str) -> str:
        host = value.strip().rstrip(".")
        try:
            ipaddress.ip_address(host)
        except ValueError:
            pass
        else:
            raise ValueError("Enter an SMTP hostname, not an IP address.")
        if (
            not host
            or len(host) > 253
            or any(not HOST_LABEL_PATTERN.fullmatch(label) for label in host.split("."))
        ):
            raise ValueError("Enter a valid SMTP hostname.")
        return host.casefold()

    @field_validator("smtp_username")
    @classmethod
    def trim_smtp_username(cls, value: str) -> str:
        username = value.strip()
        if not username or "\r" in username or "\n" in username:
            raise ValueError("Enter an SMTP username.")
        return username

    @field_validator("smtp_password")
    @classmethod
    def validate_smtp_password(cls, value: SecretStr | None) -> SecretStr | None:
        if value is None:
            return None
        password = value.get_secret_value()
        if len(password) > 1024:
            raise ValueError("SMTP password is too long.")
        return None if password == "" else value

    @field_validator("smtp_from_email")
    @classmethod
    def validate_sender_email(cls, value: str) -> str:
        address = value.strip().casefold()
        if not EMAIL_PATTERN.fullmatch(address):
            raise ValueError("Enter a valid sender email address.")
        return address

    @field_validator("smtp_from_name")
    @classmethod
    def validate_sender_name(cls, value: str) -> str:
        name = value.strip()
        if not name or "\r" in name or "\n" in name:
            raise ValueError("Enter a sender name on one line.")
        return name

    @model_validator(mode="after")
    def validate_tls(self) -> "SmtpSettingsUpdate":
        if self.smtp_use_starttls and self.smtp_use_ssl:
            raise ValueError("Choose STARTTLS or implicit SSL, not both.")
        return self


def _configuration_scope(user: User) -> tuple[str, str | None, bool]:
    if is_super_admin_user(user):
        return "global", None, True
    if user.role != "tenant_admin" or user.tenant_id is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tenant administrator or Super Admin permission is required.",
        )
    return smtp_scope_key(user.tenant_id), user.tenant_id, False


def _resolve_effective_configuration(
    db: Session,
    tenant_id: str | None,
) -> SmtpTransport | None:
    try:
        return resolve_smtp_configuration(db, tenant_id)
    except RuntimeError:
        logger.exception("Stored SMTP settings could not be decrypted.")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Stored SMTP settings are unavailable. Verify the configured encryption key.",
        ) from None


def _response(
    db: Session,
    *,
    scope_key: str,
    tenant_id: str | None,
    is_global: bool,
) -> dict[str, object]:
    saved = db.get(SmtpConfiguration, scope_key)
    effective = _resolve_effective_configuration(db, tenant_id)
    try:
        support_recipient, _ = resolve_support_recipient(db)
    except RuntimeError:
        logger.exception("Stored support recipient could not be resolved.")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Stored support email settings are unavailable. Verify the configured settings.",
        ) from None

    if saved is not None:
        fields = {
            "smtp_host": saved.smtp_host,
            "smtp_port": saved.smtp_port,
            "smtp_username": saved.smtp_username,
            "smtp_from_email": saved.smtp_from_email,
            "smtp_from_name": saved.smtp_from_name,
            "smtp_use_starttls": saved.smtp_use_starttls,
            "smtp_use_ssl": saved.smtp_use_ssl,
        }
    elif is_global and (environment_smtp := smtp_configuration_from_environment()) is not None:
        fields = {
            "smtp_host": environment_smtp.host,
            "smtp_port": environment_smtp.port,
            "smtp_username": environment_smtp.username,
            "smtp_from_email": environment_smtp.from_email,
            "smtp_from_name": environment_smtp.from_name,
            "smtp_use_starttls": environment_smtp.use_starttls,
            "smtp_use_ssl": environment_smtp.use_ssl,
        }
    else:
        fields = {
            "smtp_host": "",
            "smtp_port": 587,
            "smtp_username": "",
            "smtp_from_email": "",
            "smtp_from_name": "ChargePilot",
            "smtp_use_starttls": True,
            "smtp_use_ssl": False,
        }

    return {
        "scope": "global" if is_global else "tenant",
        "configuration_saved": saved is not None,
        "password_configured": (
            saved is not None
            or (is_global and settings.smtp_configured)
        ),
        "effective_configured": effective is not None,
        "effective_source": effective.source if effective is not None else "none",
        "support_recipient": support_recipient,
        **fields,
    }


@router.get("")
def get_smtp_settings(
    response: Response,
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    scope_key, tenant_id, is_global = _configuration_scope(user)
    response.headers["Cache-Control"] = "private, no-store"
    return _response(db, scope_key=scope_key, tenant_id=tenant_id, is_global=is_global)


@router.put("")
def update_smtp_settings(
    payload: SmtpSettingsUpdate,
    response: Response,
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    scope_key, tenant_id, is_global = _configuration_scope(user)
    row = db.query(SmtpConfiguration).filter_by(scope_key=scope_key).with_for_update().first()
    password = payload.smtp_password.get_secret_value() if payload.smtp_password else None
    if row is None and password is None and is_global and settings.smtp_configured:
        password = settings.smtp_password.get_secret_value()
    if row is None and not password:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Enter an SMTP password to create this configuration.",
        )

    if row is None:
        row = SmtpConfiguration(
            scope_key=scope_key,
            tenant_id=tenant_id,
            smtp_password_encrypted=encrypt_sensitive_text(password or ""),
        )
        db.add(row)
    elif password:
        row.smtp_password_encrypted = encrypt_sensitive_text(password)

    row.smtp_host = payload.smtp_host
    row.smtp_port = payload.smtp_port
    row.smtp_username = payload.smtp_username
    row.smtp_from_email = payload.smtp_from_email
    row.smtp_from_name = payload.smtp_from_name
    row.smtp_use_starttls = payload.smtp_use_starttls
    row.smtp_use_ssl = payload.smtp_use_ssl

    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="SMTP settings changed concurrently. Reload the page and try again.",
        ) from exc

    response.headers["Cache-Control"] = "private, no-store"
    return _response(db, scope_key=scope_key, tenant_id=tenant_id, is_global=is_global)


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
def delete_smtp_settings(
    response: Response,
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> Response:
    scope_key, _, _ = _configuration_scope(user)
    row = db.get(SmtpConfiguration, scope_key)
    if row is not None:
        db.delete(row)
        db.commit()
    response.headers["Cache-Control"] = "private, no-store"
    response.status_code = status.HTTP_204_NO_CONTENT
    return response


@router.post("/test", status_code=status.HTTP_202_ACCEPTED)
async def send_test_email(
    response: Response,
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    if not user.email or not user.email_verified:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Add and verify an email address on your account before sending a test.",
        )
    _, tenant_id, _ = _configuration_scope(user)
    smtp = _resolve_effective_configuration(db, tenant_id)
    if smtp is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="No effective SMTP configuration is available.",
        )

    try:
        await run_in_threadpool(
            send_smtp_test_email,
            smtp=smtp,
            recipient=user.email,
            username=user.username,
        )
    except (OSError, smtplib.SMTPException, RuntimeError):
        logger.exception("SMTP test delivery failed for user %s.", user.id)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The test email could not be sent. Check the SMTP settings and try again.",
        ) from None

    response.headers["Cache-Control"] = "private, no-store"
    return {"message": f"Test email sent to {user.email}."}
