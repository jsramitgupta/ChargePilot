import json
from datetime import UTC, datetime
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Response, status
from sqlalchemy.exc import IntegrityError
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictInt,
    StrictStr,
    field_validator,
    model_validator,
)
from sqlalchemy.orm import Session

from app.core.authorization import get_authenticated_user, is_super_admin_user
from app.core.database import get_db
from app.models.endpoint import Endpoint
from app.models.remote_script import RemoteScriptTask
from app.models.smart_group import SmartGroup
from app.models.tenant import Tenant
from app.models.user import User
from app.core.os_version import normalize_os_version
from app.services.endpoint_service import authenticate_installed_endpoint
from app.services.remote_script_service import endpoint_supports_remote_scripts
from app.services.sensor_service import (
    claim_sensor_execution,
    complete_sensor_execution,
    endpoint_is_fresh,
    matching_group_endpoint_count,
    matching_group_endpoints,
    matching_group_missing_os_version_count,
    matching_group_missing_sensor_values_count,
    matching_group_script_endpoints,
)
from app.services.sensor_script_service import (
    normalize_sensor_key,
    validate_sensor_filters,
)

router = APIRouter(tags=["smart groups"])


class SensorCondition(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sensor_key: str = Field(min_length=2, max_length=64)
    operator: Literal[
        "eq", "contains", "gt", "gte", "lt", "lte", "before", "after"
    ]
    value: StrictBool | StrictInt | StrictStr

    @field_validator("sensor_key")
    @classmethod
    def clean_sensor_key(cls, value: str) -> str:
        try:
            return normalize_sensor_key(value)
        except ValueError as error:
            raise ValueError(str(error)) from error


class GroupCriteria(BaseModel):
    model_config = ConfigDict(extra="forbid")

    platforms: list[Literal["windows", "macos", "android", "ios"]] = Field(
        default_factory=lambda: ["windows", "macos", "android", "ios"],
        max_length=4,
    )
    device_classes: list[Literal["laptop", "desktop", "phone", "tablet"]] = Field(
        default_factory=list, max_length=4
    )
    endpoint_ids: list[UUID] | None = Field(default=None, max_length=500)
    excluded_endpoint_ids: list[UUID] = Field(default_factory=list, max_length=500)
    name_contains: str | None = Field(default=None, max_length=80)
    os_version: str | None = Field(default=None, min_length=1, max_length=64)
    os_version_operator: Literal["eq", "gte", "lte"] = "eq"
    battery_min: int | None = Field(default=None, ge=0, le=100)
    battery_max: int | None = Field(default=None, ge=0, le=100)
    charging: bool | None = None
    sensor_filters: list["SensorCondition"] = Field(default_factory=list, max_length=10)

    @field_validator("platforms", "device_classes")
    @classmethod
    def unique_values(cls, value: list[str]) -> list[str]:
        if len(set(value)) != len(value):
            raise ValueError("Filter values must be unique.")
        return value

    @field_validator("endpoint_ids")
    @classmethod
    def unique_endpoints(
        cls, value: list[UUID] | None
    ) -> list[UUID] | None:
        if value == []:
            raise ValueError(
                "Choose one or more devices, or clear the device selection."
            )
        if value is not None and len(set(value)) != len(value):
            raise ValueError("Selected devices must be unique.")
        return value

    @field_validator("excluded_endpoint_ids")
    @classmethod
    def unique_excluded_endpoints(cls, value: list[UUID]) -> list[UUID]:
        if len(set(value)) != len(value):
            raise ValueError("Excluded devices must be unique.")
        return value

    @field_validator("sensor_filters")
    @classmethod
    def unique_sensor_filters(cls, value: list[SensorCondition]) -> list[SensorCondition]:
        keys = [condition.sensor_key for condition in value]
        if len(set(keys)) != len(keys):
            raise ValueError("A Sensor Script can appear only once in group criteria.")
        return value

    @field_validator("name_contains")
    @classmethod
    def clean_name_query(cls, value: str | None) -> str | None:
        normalized = value.strip() if value is not None else None
        return normalized or None

    @field_validator("os_version")
    @classmethod
    def clean_os_version(cls, value: str | None) -> str | None:
        if value is None:
            return None
        try:
            return normalize_os_version(value)
        except ValueError as error:
            raise ValueError(str(error)) from error

    @model_validator(mode="after")
    def validate_criteria(self) -> "GroupCriteria":
        if (
            self.battery_min is not None
            and self.battery_max is not None
            and self.battery_min > self.battery_max
        ):
            raise ValueError("Minimum battery level cannot exceed maximum.")
        if (
            self.endpoint_ids is not None
            and set(self.endpoint_ids).intersection(self.excluded_endpoint_ids)
        ):
            raise ValueError("A device cannot be both included and excluded.")
        return self


class SmartGroupWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=120)
    criteria: GroupCriteria

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Group name cannot be blank.")
        return normalized



class GroupPreview(BaseModel):
    model_config = ConfigDict(extra="forbid")

    criteria: GroupCriteria


class SensorReport(BaseModel):
    model_config = ConfigDict(extra="forbid")

    claim_token: str = Field(pattern=r"^[A-Za-z0-9_-]{32,128}$")
    value: StrictStr | StrictInt | None = None
    error: str | None = Field(default=None, min_length=1, max_length=255)

    @model_validator(mode="after")
    def require_result_or_error(self) -> "SensorReport":
        if (self.error is None) == (self.value is None):
            raise ValueError("Provide either a sensor value or an error.")
        return self


def _require_manager(user: User) -> None:
    if not is_super_admin_user(user) and user.role not in {"tenant_admin", "manager"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tenant administrator or manager access is required.",
        )


def _target_tenant_id(user: User, requested_tenant_id: str | None) -> str:
    if is_super_admin_user(user):
        if requested_tenant_id is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Super Admins must select a tenant.",
            )
        return requested_tenant_id
    if user.tenant_id is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account is not assigned to a tenant.",
        )
    if requested_tenant_id is not None and requested_tenant_id != user.tenant_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Tenant not found."
        )
    return user.tenant_id


def _validate_group_targets(
    db: Session,
    *,
    tenant_id: str,
    criteria: GroupCriteria,
) -> None:
    endpoint_ids = list(criteria.endpoint_ids or []) + [
        *criteria.excluded_endpoint_ids
    ]
    if not endpoint_ids:
        return
    endpoint_ids = [str(endpoint_id) for endpoint_id in endpoint_ids]
    endpoints = (
        db.query(Endpoint)
        .filter(
            Endpoint.id.in_(endpoint_ids),
            Endpoint.tenant_id == tenant_id,
            Endpoint.installation_id.is_not(None),
            Endpoint.token_hash.is_not(None),
            Endpoint.enabled.is_(True),
        )
        .all()
    )
    if len(endpoints) != len(endpoint_ids):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Included and excluded devices must be enabled, enrolled endpoints in this workspace.",
        )


def _validate_group_criteria(
    db: Session,
    *,
    tenant_id: str,
    criteria: GroupCriteria,
) -> None:
    _validate_group_targets(db, tenant_id=tenant_id, criteria=criteria)
    try:
        normalized = validate_sensor_filters(
            db,
            tenant_id=tenant_id,
            filters=[condition.model_dump() for condition in criteria.sensor_filters],
        )
        criteria.sensor_filters = [
            SensorCondition.model_validate(condition) for condition in normalized
        ]
    except ValueError as error:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(error),
        ) from error


def _group_for_user(db: Session, user: User, group_id: str) -> SmartGroup | None:
    query = db.query(SmartGroup).filter(SmartGroup.id == group_id)
    if not is_super_admin_user(user):
        query = query.filter(SmartGroup.tenant_id == user.tenant_id)
    return query.first()


def _serialize_group(db: Session, group: SmartGroup) -> dict[str, Any]:
    endpoints = matching_group_endpoints(db, group, fresh_only=False, limit=100)
    endpoint_count = matching_group_endpoint_count(db, group, fresh_only=False)
    script_endpoints = matching_group_script_endpoints(db, group, limit=501)
    return {
        "id": group.id,
        "tenant_id": group.tenant_id,
        "tenant_name": db.query(Tenant.name)
        .filter(Tenant.id == group.tenant_id)
        .scalar(),
        "name": group.name,
        "criteria": json.loads(group.criteria_json),
        "matching_endpoint_count": endpoint_count,
        "matching_endpoints_truncated": endpoint_count > len(endpoints),
        "script_eligible_endpoint_count": min(len(script_endpoints), 500),
        "script_eligible_count_capped": len(script_endpoints) > 500,
        "matching_endpoints": [
            {
                "id": endpoint.id,
                "name": endpoint.name or endpoint.hostname,
                "platform": endpoint.platform,
                "device_class": endpoint.device_class,
                "os_version": endpoint.os_version,
                "agent_version": endpoint.agent_version,
                "status": "online" if endpoint_is_fresh(db, endpoint) else "offline",
                "script_eligible": endpoint_supports_remote_scripts(endpoint),
                "last_seen_at": endpoint.last_seen_at.isoformat()
                if endpoint.last_seen_at
                else None,
            }
            for endpoint in endpoints
        ],
        "created_at": group.created_at.isoformat(),
        "updated_at": group.updated_at.isoformat(),
    }


@router.get("/smart-groups/tenants")
async def list_smart_group_tenants(
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> list[dict[str, str]]:
    if is_super_admin_user(user):
        return [
            {"id": tenant.id, "name": tenant.name}
            for tenant in db.query(Tenant).order_by(Tenant.name.asc()).all()
        ]
    if user.tenant_id is None:
        return []
    tenant = db.query(Tenant).filter(Tenant.id == user.tenant_id).first()
    return [{"id": tenant.id, "name": tenant.name}] if tenant is not None else []


@router.post("/smart-groups/preview")
async def preview_smart_group(
    payload: GroupPreview,
    tenant_id: UUID | None = None,
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_manager(user)
    target_tenant_id = _target_tenant_id(user, str(tenant_id) if tenant_id else None)
    if db.query(Tenant.id).filter(Tenant.id == target_tenant_id).first() is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Tenant not found."
        )
    _validate_group_criteria(db, tenant_id=target_tenant_id, criteria=payload.criteria)
    preview_group = SmartGroup(
        tenant_id=target_tenant_id,
        name="Membership preview",
        criteria_json=payload.criteria.model_dump_json(),
    )
    endpoints = matching_group_endpoints(
        db,
        preview_group,
        fresh_only=False,
        limit=100,
    )
    endpoint_count = matching_group_endpoint_count(
        db,
        preview_group,
        fresh_only=False,
    )
    script_endpoints = matching_group_script_endpoints(
        db,
        preview_group,
        limit=501,
    )
    preview_members = [
        {
            "id": endpoint.id,
            "name": endpoint.name or endpoint.hostname,
            "platform": endpoint.platform,
            "device_class": endpoint.device_class,
            "os_version": endpoint.os_version,
            "agent_version": endpoint.agent_version,
            "status": "online" if endpoint_is_fresh(db, endpoint) else "offline",
            "script_eligible": endpoint_supports_remote_scripts(endpoint),
        }
        for endpoint in endpoints
    ]
    return {
        "matching_endpoint_count": endpoint_count,
        "matching_endpoints_truncated": endpoint_count > len(endpoints),
        "script_eligible_endpoint_count": min(len(script_endpoints), 500),
        "script_eligible_count_capped": len(script_endpoints) > 500,
        "members_missing_os_version": matching_group_missing_os_version_count(
            db,
            preview_group,
        ),
        "members_missing_sensor_values": matching_group_missing_sensor_values_count(
            db,
            preview_group,
        ),
        "matching_endpoints": preview_members,
    }


@router.get("/smart-groups")
async def list_smart_groups(
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    query = db.query(SmartGroup)
    if not is_super_admin_user(user):
        if user.tenant_id is None:
            return []
        query = query.filter(SmartGroup.tenant_id == user.tenant_id)
    groups = query.order_by(SmartGroup.updated_at.desc()).limit(100).all()
    return [_serialize_group(db, group) for group in groups]


@router.post("/smart-groups", status_code=status.HTTP_201_CREATED)
async def create_smart_group(
    payload: SmartGroupWrite,
    tenant_id: UUID | None = None,
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_manager(user)
    target_tenant_id = _target_tenant_id(user, str(tenant_id) if tenant_id else None)
    if db.query(Tenant.id).filter(Tenant.id == target_tenant_id).first() is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Tenant not found."
        )
    _validate_group_criteria(db, tenant_id=target_tenant_id, criteria=payload.criteria)
    group = SmartGroup(
        tenant_id=target_tenant_id,
        name=payload.name,
        criteria_json=payload.criteria.model_dump_json(),
        created_by=user.id,
    )
    db.add(group)
    db.commit()
    db.refresh(group)
    return _serialize_group(db, group)


@router.put("/smart-groups/{group_id}")
async def update_smart_group(
    group_id: UUID,
    payload: SmartGroupWrite,
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_manager(user)
    group = _group_for_user(db, user, str(group_id))
    if group is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Smart group not found."
        )
    _validate_group_criteria(db, tenant_id=group.tenant_id, criteria=payload.criteria)
    group.name = payload.name
    group.criteria_json = payload.criteria.model_dump_json()
    group.updated_at = datetime.now(UTC)
    db.commit()
    db.refresh(group)
    return _serialize_group(db, group)


@router.delete("/smart-groups/{group_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_smart_group(
    group_id: UUID,
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> Response:
    _require_manager(user)
    group = _group_for_user(db, user, str(group_id))
    if group is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Smart group not found."
        )
    linked_task = db.query(RemoteScriptTask.id).filter(
        RemoteScriptTask.smart_group_id == group.id,
        RemoteScriptTask.tenant_id == group.tenant_id,
    ).first()
    if linked_task is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Delete the group's script tasks before deleting this Smart Group.",
        )
    db.delete(group)
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Could not delete the Smart Group because it is still in use.",
        ) from error
    return Response(status_code=status.HTTP_204_NO_CONTENT)


def _require_installed_endpoint(
    authorization: str | None,
    db: Session,
) -> Endpoint:
    endpoint = authenticate_installed_endpoint(authorization, db)
    if endpoint is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="A valid enrolled endpoint credential is required.",
        )
    if (
        endpoint.platform not in {"windows", "macos"}
        or endpoint.installation_id is None
        or endpoint.tenant_id is None
        or not endpoint.enabled
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This endpoint is not eligible for sensor collection.",
        )
    return endpoint


@router.post("/endpoint-sensors/claim")
async def claim_endpoint_sensor(
    response: Response,
    authorization: str | None = Header(default=None, alias="Authorization"),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    endpoint = _require_installed_endpoint(authorization, db)
    claimed = claim_sensor_execution(db, endpoint=endpoint)
    db.commit()
    response.headers["Cache-Control"] = "private, no-store"
    if claimed is None:
        return {"sensor": None}
    execution, claim_token = claimed
    return {
        "sensor": {
            "id": execution.id,
            "sensor_id": execution.sensor_id,
            "claim_token": claim_token,
        }
    }


@router.post("/endpoint-sensors/{execution_id}/report")
async def report_endpoint_sensor(
    execution_id: UUID,
    payload: SensorReport,
    authorization: str | None = Header(default=None, alias="Authorization"),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    endpoint = _require_installed_endpoint(authorization, db)
    try:
        execution = complete_sensor_execution(
            db,
            endpoint=endpoint,
            execution_id=str(execution_id),
            claim_token=payload.claim_token,
            value=payload.value,
            error=payload.error,
        )
    except ValueError as error:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(error)
        ) from error
    except PermissionError as error:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=str(error)
        ) from error
    if execution is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Sensor execution not found."
        )
    if execution.status not in {"completed", "failed"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Sensor execution is no longer claimable.",
        )
    db.commit()
    return {"status": execution.status}
