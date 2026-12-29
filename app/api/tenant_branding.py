import re
from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, field_validator, model_validator
from sqlalchemy.orm import Session

from app.core.authorization import get_authenticated_user, is_super_admin_user
from app.core.database import get_db
from app.models.tenant import Tenant
from app.models.user import User

router = APIRouter(prefix="/tenant", tags=["branding"])
HEX_COLOR_PATTERN = re.compile(r"^#[0-9a-fA-F]{6}$")
MINIMUM_TEXT_CONTRAST = 4.5


def _relative_luminance(color: str) -> float:
    channels = [int(color[index:index + 2], 16) / 255 for index in (1, 3, 5)]
    linear = [
        channel / 12.92 if channel <= 0.04045 else ((channel + 0.055) / 1.055) ** 2.4
        for channel in channels
    ]
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]


def _contrast_ratio(first: str, second: str) -> float:
    first_luminance = _relative_luminance(first)
    second_luminance = _relative_luminance(second)
    lighter, darker = sorted((first_luminance, second_luminance), reverse=True)
    return (lighter + 0.05) / (darker + 0.05)


def _validate_light_color(value: str | None, background: str) -> str | None:
    if value is None:
        return None
    color = value.strip().lower()
    if not HEX_COLOR_PATTERN.fullmatch(color):
        raise ValueError("Use a six-digit hex color, such as #173f39.")
    contrast = _contrast_ratio(color, background)
    if contrast < MINIMUM_TEXT_CONTRAST:
        raise ValueError("Color must have at least 4.5:1 contrast on its light-mode surface.")
    return color


class TenantBrandingUpdate(BaseModel):
    light_mode_primary_color: str | None = None
    light_mode_text_color: str | None = None
    tenant_id: UUID | None = None

    @field_validator("light_mode_primary_color")
    @classmethod
    def validate_primary_color(cls, value: str | None) -> str | None:
        return _validate_light_color(value, "#ffffff")

    @field_validator("light_mode_text_color")
    @classmethod
    def validate_text_color(cls, value: str | None) -> str | None:
        return _validate_light_color(value, "#edf2ef")

    @model_validator(mode="after")
    def require_color_update(self) -> "TenantBrandingUpdate":
        if not {
            "light_mode_primary_color",
            "light_mode_text_color",
        }.intersection(self.model_fields_set):
            raise ValueError("Set at least one light-mode color.")
        return self


def _target_tenant_id(user: User, tenant_id: UUID | None) -> str:
    if is_super_admin_user(user):
        if tenant_id is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Select a tenant to view or update its branding.",
            )
        return str(tenant_id)
    if user.tenant_id is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tenant access is required to view branding.",
        )
    if tenant_id is not None and str(tenant_id) != user.tenant_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tenant access denied.",
        )
    return user.tenant_id


def _require_branding_admin(user: User) -> None:
    if not is_super_admin_user(user) and (
        user.role != "tenant_admin" or user.tenant_id is None
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tenant administrator permission is required to update branding.",
        )


def _branding_response(tenant: Tenant) -> dict[str, str | None]:
    return {
        "tenant_id": tenant.id,
        "tenant_name": tenant.name,
        "light_mode_primary_color": tenant.light_mode_primary_color,
        "light_mode_text_color": tenant.light_mode_text_color,
    }


@router.get("/branding")
async def get_tenant_branding(
    response: Response,
    tenant_id: UUID | None = None,
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, str | None]:
    selected_tenant_id = _target_tenant_id(user, tenant_id)
    tenant = db.query(Tenant).filter(Tenant.id == selected_tenant_id).first()
    if tenant is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tenant not found.")
    response.headers["Cache-Control"] = "private, no-store"
    return _branding_response(tenant)


@router.put("/branding")
async def update_tenant_branding(
    payload: TenantBrandingUpdate,
    response: Response,
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, str | None]:
    _require_branding_admin(user)
    selected_tenant_id = _target_tenant_id(user, payload.tenant_id)
    tenant = (
        db.query(Tenant)
        .filter(Tenant.id == selected_tenant_id)
        .with_for_update()
        .first()
    )
    if tenant is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tenant not found.")
    if "light_mode_primary_color" in payload.model_fields_set:
        tenant.light_mode_primary_color = payload.light_mode_primary_color
    if "light_mode_text_color" in payload.model_fields_set:
        tenant.light_mode_text_color = payload.light_mode_text_color
    tenant.updated_at = datetime.now(UTC)
    db.commit()
    response.headers["Cache-Control"] = "private, no-store"
    return _branding_response(tenant)
