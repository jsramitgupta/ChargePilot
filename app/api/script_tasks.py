import asyncio
import json
from datetime import UTC, datetime, timedelta
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response, status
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
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from starlette.responses import StreamingResponse

from app.core.authorization import get_authenticated_user, is_super_admin_user
from app.core.database import SessionLocal, get_db
from app.models.endpoint import Endpoint
from app.models.remote_script import RemoteScriptOutput, RemoteScriptRun, RemoteScriptTask
from app.models.smart_group import SmartGroup
from app.models.tenant import Tenant
from app.models.user import User
from app.services.endpoint_service import authenticate_installed_endpoint
from app.services.local_key_service import encrypt_sensitive_text
from app.services.remote_script_service import (
    SCRIPT_MAX_BYTES,
    SCRIPT_OUTPUT_CHUNK_MAX_BYTES,
    SCRIPT_OUTPUT_MAX_BYTES,
    SCRIPT_RUN_MAX_SECONDS,
    SCRIPT_RUN_MIN_SECONDS,
    ACTIVE_SCRIPT_RUN_STATUSES,
    RemoteScriptConflict,
    append_output,
    as_utc,
    claim_next_run,
    complete_run,
    create_run,
    create_group_runs,
    endpoint_supports_remote_scripts,
    group_script_endpoints,
    heartbeat_run,
    serialize_run,
    validate_script,
)
from app.services.sensor_service import matching_group_script_endpoints

router = APIRouter(tags=["remote scripts"])


class ScriptTaskWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=120)
    endpoint_id: UUID | None = None
    smart_group_id: UUID | None = None
    language: Literal["powershell", "python"]
    script: StrictStr = Field(min_length=1, max_length=SCRIPT_MAX_BYTES)
    schedule_mode: Literal["once", "interval"]
    interval_minutes: StrictInt | None = Field(default=None, ge=15, le=10080)
    timeout_seconds: StrictInt = Field(default=300, ge=SCRIPT_RUN_MIN_SECONDS, le=SCRIPT_RUN_MAX_SECONDS)
    execution_acknowledged: StrictBool

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Task name cannot be blank.")
        return normalized

    @field_validator("script")
    @classmethod
    def check_script(cls, value: str) -> str:
        validate_script(value)
        return value

    @field_validator("execution_acknowledged")
    @classmethod
    def require_execution_acknowledgement(cls, value: bool) -> bool:
        if not value:
            raise ValueError("Confirm that you authorize this script to run with the selected device agent's permissions.")
        return value

    @model_validator(mode="after")
    def validate_schedule(self) -> "ScriptTaskWrite":
        if (self.endpoint_id is None) == (self.smart_group_id is None):
            raise ValueError("Choose exactly one device or Smart Group target.")
        if self.schedule_mode == "once" and self.interval_minutes is not None:
            raise ValueError("One-time tasks cannot have a repeat interval.")
        if self.schedule_mode == "interval" and self.interval_minutes is None:
            raise ValueError("Choose a repeat interval of at least 15 minutes.")
        return self


class ScriptTaskEnabled(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool


class AgentHeartbeat(BaseModel):
    model_config = ConfigDict(extra="forbid")

    claim_token: str = Field(pattern=r"^[A-Za-z0-9_-]{32,128}$")


class AgentOutput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    claim_token: str = Field(pattern=r"^[A-Za-z0-9_-]{32,128}$")
    sequence: StrictInt = Field(ge=1)
    stream: Literal["stdout", "stderr"]
    content: str = Field(max_length=SCRIPT_OUTPUT_CHUNK_MAX_BYTES)

    @field_validator("content")
    @classmethod
    def bound_content_bytes(cls, value: str) -> str:
        if len(value.encode("utf-8")) > SCRIPT_OUTPUT_CHUNK_MAX_BYTES:
            raise ValueError("Each output chunk cannot exceed 8 KiB.")
        return value


class AgentCompletion(BaseModel):
    model_config = ConfigDict(extra="forbid")

    claim_token: str = Field(pattern=r"^[A-Za-z0-9_-]{32,128}$")
    outcome: Literal["succeeded", "failed", "cancelled", "timed_out"]
    exit_code: StrictInt | None = None
    error: str | None = Field(default=None, max_length=255)


def _require_script_admin(user: User) -> None:
    if not is_super_admin_user(user) and user.role != "tenant_admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tenant administrator access is required to run remote scripts.",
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
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tenant not found.")
    return user.tenant_id


def _task_for_user(db: Session, user: User, task_id: str) -> RemoteScriptTask | None:
    query = db.query(RemoteScriptTask).filter(RemoteScriptTask.id == task_id)
    if not is_super_admin_user(user):
        if user.tenant_id is None:
            return None
        query = query.filter(RemoteScriptTask.tenant_id == user.tenant_id)
    return query.first()


def _run_for_user(
    db: Session,
    user: User,
    *,
    task_id: str,
    run_id: str,
) -> RemoteScriptRun | None:
    query = db.query(RemoteScriptRun).filter(
        RemoteScriptRun.id == run_id,
        RemoteScriptRun.task_id == task_id,
    )
    if not is_super_admin_user(user):
        if user.tenant_id is None:
            return None
        query = query.filter(RemoteScriptRun.tenant_id == user.tenant_id)
    return query.first()


def _require_supported_endpoint(
    db: Session,
    *,
    endpoint_id: str,
    tenant_id: str,
) -> Endpoint:
    endpoint = (
        db.query(Endpoint)
        .filter(
            Endpoint.id == endpoint_id,
            Endpoint.tenant_id == tenant_id,
            Endpoint.platform.in_(("windows", "macos")),
            Endpoint.installation_id.is_not(None),
            Endpoint.token_hash.is_not(None),
            Endpoint.enabled.is_(True),
        )
        .first()
    )
    if endpoint is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Choose an enabled, enrolled Windows or macOS endpoint in this workspace.",
        )
    if not endpoint_supports_remote_scripts(endpoint):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Update this device's ChargePilot agent to version 0.1.10 or later before scheduling scripts.",
        )
    return endpoint


def _serialize_task(db: Session, task: RemoteScriptTask) -> dict[str, Any]:
    endpoint = (
        db.query(Endpoint).filter(Endpoint.id == task.endpoint_id).first()
        if task.endpoint_id is not None
        else None
    )
    group = (
        db.query(SmartGroup)
        .filter(
            SmartGroup.id == task.smart_group_id,
            SmartGroup.tenant_id == task.tenant_id,
        )
        .first()
        if task.smart_group_id is not None
        else None
    )
    script_members = (
        matching_group_script_endpoints(db, group, limit=501)
        if group is not None
        else ([endpoint] if endpoint and endpoint_supports_remote_scripts(endpoint) else [])
    )
    latest_run = (
        db.query(RemoteScriptRun)
        .filter(RemoteScriptRun.task_id == task.id)
        .order_by(RemoteScriptRun.run_number.desc())
        .first()
    )
    return {
        "id": task.id,
        "tenant_id": task.tenant_id,
        "target_type": "group" if task.smart_group_id else "endpoint",
        "endpoint_id": task.endpoint_id,
        "endpoint_name": (endpoint.name or endpoint.hostname)
        if endpoint
        else None,
        "smart_group_id": task.smart_group_id,
        "group_name": group.name if group else None,
        "platform": endpoint.platform if endpoint else None,
        "script_eligible_endpoint_count": min(len(script_members), 500),
        "script_eligible_count_capped": len(script_members) > 500,
        "name": task.name,
        "language": task.language,
        "schedule_mode": task.schedule_mode,
        "interval_minutes": task.interval_minutes,
        "timeout_seconds": task.timeout_seconds,
        "execution_acknowledged_at": as_utc(task.execution_acknowledged_at).isoformat(),
        "enabled": task.enabled,
        "next_run_at": as_utc(task.next_run_at).isoformat() if task.next_run_at else None,
        "schedule_error": task.schedule_error,
        "created_at": as_utc(task.created_at).isoformat(),
        "latest_run": serialize_run(latest_run) if latest_run else None,
    }


def _require_installed_endpoint(authorization: str | None, db: Session) -> Endpoint:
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
        or endpoint.token_hash is None
        or not endpoint.enabled
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This endpoint is not eligible to run remote scripts.",
        )
    return endpoint


@router.get("/script-tasks")
async def list_script_tasks(
    tenant_id: UUID | None = None,
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    _require_script_admin(user)
    target_tenant_id = _target_tenant_id(user, str(tenant_id) if tenant_id else None)
    if db.query(Tenant.id).filter(Tenant.id == target_tenant_id).first() is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tenant not found.")
    tasks = (
        db.query(RemoteScriptTask)
        .filter(RemoteScriptTask.tenant_id == target_tenant_id)
        .order_by(RemoteScriptTask.updated_at.desc())
        .limit(100)
        .all()
    )
    return [_serialize_task(db, task) for task in tasks]


@router.post("/script-tasks", status_code=status.HTTP_201_CREATED)
async def create_script_task(
    payload: ScriptTaskWrite,
    tenant_id: UUID | None = None,
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_script_admin(user)
    target_tenant_id = _target_tenant_id(user, str(tenant_id) if tenant_id else None)
    endpoint = None
    group = None
    members: list[Endpoint] = []
    if payload.endpoint_id is not None:
        endpoint = _require_supported_endpoint(
            db,
            endpoint_id=str(payload.endpoint_id),
            tenant_id=target_tenant_id,
        )
        members = [endpoint]
    else:
        group = (
            db.query(SmartGroup)
            .filter(
                SmartGroup.id == str(payload.smart_group_id),
                SmartGroup.tenant_id == target_tenant_id,
            )
            .first()
        )
        if group is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Choose a Smart Group in this workspace.",
            )
        members = matching_group_script_endpoints(db, group, limit=501)
        if len(members) > 500:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="More than 500 script-ready devices match. Narrow the Smart Group.",
            )
        if payload.schedule_mode == "once" and not members:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="No script-ready devices currently match this Smart Group.",
            )
    now = datetime.now(UTC)
    task = RemoteScriptTask(
        tenant_id=target_tenant_id,
        endpoint_id=endpoint.id if endpoint else None,
        smart_group_id=group.id if group else None,
        created_by=user.id,
        name=payload.name,
        language=payload.language,
        script_ciphertext=encrypt_sensitive_text(payload.script),
        schedule_mode=payload.schedule_mode,
        interval_minutes=payload.interval_minutes,
        timeout_seconds=payload.timeout_seconds,
        enabled=True,
        execution_acknowledged_at=now,
        next_run_at=now + timedelta(minutes=payload.interval_minutes)
        if payload.schedule_mode == "interval"
        and payload.interval_minutes
        and (endpoint is not None or members)
        else now
        if payload.schedule_mode == "interval"
        else None,
        next_run_number=1,
        schedule_error="No script-ready devices currently match this Smart Group."
        if group is not None and not members
        else None,
        created_at=now,
        updated_at=now,
    )
    db.add(task)
    db.flush()
    runs = (
        [create_run(db, task, endpoint_id=endpoint.id, now=now)]
        if endpoint is not None
        else create_group_runs(db, task, members, now=now)
    )
    db.commit()
    db.refresh(task)
    result = _serialize_task(db, task)
    result["created_run"] = serialize_run(runs[0]) if runs else None
    result["queued_endpoints"] = len(runs)
    return result


@router.patch("/script-tasks/{task_id}")
async def set_script_task_enabled(
    task_id: UUID,
    payload: ScriptTaskEnabled,
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_script_admin(user)
    task = _task_for_user(db, user, str(task_id))
    if task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Script task not found.")
    if task.schedule_mode != "interval":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Only repeating script tasks can be paused or resumed.",
        )
    if task.enabled != payload.enabled:
        task.enabled = payload.enabled
        task.updated_at = datetime.now(UTC)
        if payload.enabled:
            task.next_run_at = datetime.now(UTC)
        else:
            task.next_run_at = None
            db.query(RemoteScriptRun).filter(
                RemoteScriptRun.task_id == task.id,
                RemoteScriptRun.status == "queued",
            ).update(
                {
                    RemoteScriptRun.status: "cancelled",
                    RemoteScriptRun.completed_at: datetime.now(UTC),
                },
                synchronize_session="fetch",
            )
    db.commit()
    db.refresh(task)
    return _serialize_task(db, task)


@router.delete("/script-tasks/{task_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_script_task(
    task_id: UUID,
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> Response:
    _require_script_admin(user)
    task = _task_for_user(db, user, str(task_id))
    if task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Script task not found.")
    active_run = (
        db.query(RemoteScriptRun.id)
        .filter(
            RemoteScriptRun.task_id == task.id,
            RemoteScriptRun.status.in_(("claimed", "running")),
        )
        .first()
    )
    if active_run is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Stop the active script run before deleting this task.",
        )
    db.delete(task)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/script-tasks/{task_id}/run", status_code=status.HTTP_202_ACCEPTED)
async def run_script_task_now(
    task_id: UUID,
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_script_admin(user)
    task = _task_for_user(db, user, str(task_id))
    if task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Script task not found.")
    try:
        if task.smart_group_id is not None:
            _, members = group_script_endpoints(db, task)
            if len(members) > 500:
                raise RemoteScriptConflict(
                    "More than 500 script-ready devices match. Narrow the Smart Group."
                )
            if not members:
                raise RemoteScriptConflict(
                    "No script-ready devices currently match this Smart Group."
                )
            runs = create_group_runs(db, task, members)
            if not runs:
                raise RemoteScriptConflict(
                    "All matching devices already have an active run."
                )
        else:
            runs = [create_run(db, task)]
    except RemoteScriptConflict as error:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        if "uq_remote_script_runs_active_task_endpoint" in str(error.orig) or (
            "UNIQUE constraint failed: remote_script_runs.task_id, remote_script_runs.endpoint_id"
            in str(error.orig)
        ):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A run for this task is already in progress on one or more targets.",
            ) from error
        raise
    response = serialize_run(runs[0])
    if task.smart_group_id is not None:
        response["queued_endpoints"] = len(runs)
    return response


@router.get("/script-tasks/{task_id}/runs")
async def list_script_task_runs(
    task_id: UUID,
    limit: int = Query(default=30, ge=1, le=100),
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> list[dict[str, object]]:
    _require_script_admin(user)
    task = _task_for_user(db, user, str(task_id))
    if task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Script task not found.")
    runs = (
        db.query(RemoteScriptRun)
        .filter(RemoteScriptRun.task_id == task.id)
        .order_by(RemoteScriptRun.run_number.desc())
        .limit(limit)
        .all()
    )
    return [serialize_run(run) for run in runs]


@router.get("/script-tasks/{task_id}/runs/{run_id}/outputs")
async def get_script_run_outputs(
    task_id: UUID,
    run_id: UUID,
    after_sequence: int = Query(default=0, ge=0),
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> list[dict[str, object]]:
    _require_script_admin(user)
    task = _task_for_user(db, user, str(task_id))
    if task is None or _run_for_user(db, user, task_id=str(task_id), run_id=str(run_id)) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Script run not found.")
    chunks = (
        db.query(RemoteScriptOutput)
        .filter(
            RemoteScriptOutput.run_id == str(run_id),
            RemoteScriptOutput.sequence > after_sequence,
        )
        .order_by(RemoteScriptOutput.sequence.asc())
        .limit(500)
        .all()
    )
    return [
        {
            "sequence": chunk.sequence,
            "stream": chunk.stream,
            "content": chunk.content,
            "created_at": as_utc(chunk.created_at).isoformat(),
        }
        for chunk in chunks
    ]


@router.get("/script-tasks/{task_id}/runs/{run_id}/stream")
async def stream_script_run(
    task_id: UUID,
    run_id: UUID,
    request: Request,
    after_sequence: int = Query(default=0, ge=0),
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    _require_script_admin(user)
    task = _task_for_user(db, user, str(task_id))
    if task is None or _run_for_user(db, user, task_id=str(task_id), run_id=str(run_id)) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Script run not found.")
    requested_sequence = request.headers.get("last-event-id", str(after_sequence))
    try:
        last_sequence = max(0, int(requested_sequence))
    except ValueError:
        last_sequence = 0

    async def event_generator():
        nonlocal last_sequence
        while not await request.is_disconnected():
            with SessionLocal() as stream_db:
                current_run = stream_db.query(RemoteScriptRun).filter(
                    RemoteScriptRun.id == str(run_id),
                    RemoteScriptRun.task_id == str(task_id),
                    RemoteScriptRun.tenant_id == task.tenant_id,
                ).first()
                if current_run is None:
                    break
                chunks = (
                    stream_db.query(RemoteScriptOutput)
                    .filter(
                        RemoteScriptOutput.run_id == current_run.id,
                        RemoteScriptOutput.sequence > last_sequence,
                    )
                    .order_by(RemoteScriptOutput.sequence.asc())
                    .limit(100)
                    .all()
                )
                for chunk in chunks:
                    data = json.dumps(
                        {
                            "sequence": chunk.sequence,
                            "stream": chunk.stream,
                            "content": chunk.content,
                            "created_at": as_utc(chunk.created_at).isoformat(),
                        }
                    )
                    last_sequence = chunk.sequence
                    yield f"id: {chunk.sequence}\nevent: output\ndata: {data}\n\n"

                status_data = json.dumps(serialize_run(current_run))
                yield f"event: status\ndata: {status_data}\n\n"
                terminal = current_run.status not in ACTIVE_SCRIPT_RUN_STATUSES
            if terminal and not chunks:
                break
            if not chunks:
                yield ": keep-alive\n\n"
            await asyncio.sleep(1)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "private, no-store",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/script-tasks/runs/{run_id}/cancel", status_code=status.HTTP_202_ACCEPTED)
async def cancel_script_run(
    run_id: UUID,
    user: User = Depends(get_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    _require_script_admin(user)
    query = db.query(RemoteScriptRun).filter(RemoteScriptRun.id == str(run_id))
    if not is_super_admin_user(user):
        if user.tenant_id is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Script run not found.")
        query = query.filter(RemoteScriptRun.tenant_id == user.tenant_id)
    run = query.with_for_update().first()
    if run is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Script run not found.")
    if run.status == "queued":
        run.status = "cancelled"
        run.completed_at = datetime.now(UTC)
    elif run.status in {"claimed", "running"}:
        run.cancel_requested_at = datetime.now(UTC)
    else:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This script run is already finished.")
    db.commit()
    return {"status": "cancel_requested"}


@router.post("/endpoint-script-runs/claim")
async def claim_endpoint_script_run(
    response: Response,
    authorization: str | None = Header(default=None, alias="Authorization"),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    endpoint = _require_installed_endpoint(authorization, db)
    claimed = claim_next_run(db, endpoint=endpoint)
    db.commit()
    response.headers["Cache-Control"] = "private, no-store"
    if claimed is None:
        return {"run": None}
    run, claim_token, script = claimed
    task = db.query(RemoteScriptTask).filter(RemoteScriptTask.id == run.task_id).first()
    if task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Script task not found.")
    return {
        "run": {
            "id": run.id,
            "claim_token": claim_token,
            "language": task.language,
            "script": script,
            "timeout_seconds": task.timeout_seconds,
            "max_output_bytes": SCRIPT_OUTPUT_MAX_BYTES,
        }
    }


@router.post("/endpoint-script-runs/{run_id}/heartbeat")
async def heartbeat_endpoint_script_run(
    run_id: UUID,
    payload: AgentHeartbeat,
    authorization: str | None = Header(default=None, alias="Authorization"),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    endpoint = _require_installed_endpoint(authorization, db)
    run = (
        db.query(RemoteScriptRun)
        .filter(
            RemoteScriptRun.id == str(run_id),
            RemoteScriptRun.endpoint_id == endpoint.id,
            RemoteScriptRun.tenant_id == endpoint.tenant_id,
        )
        .with_for_update()
        .first()
    )
    if run is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Script run not found.")
    try:
        cancel_requested = heartbeat_run(
            run,
            endpoint=endpoint,
            claim_token=payload.claim_token,
        )
    except PermissionError as error:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
    except RemoteScriptConflict as error:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
    db.commit()
    return {"cancel_requested": cancel_requested}


@router.post("/endpoint-script-runs/{run_id}/output")
async def report_endpoint_script_output(
    run_id: UUID,
    payload: AgentOutput,
    authorization: str | None = Header(default=None, alias="Authorization"),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    endpoint = _require_installed_endpoint(authorization, db)
    run = (
        db.query(RemoteScriptRun)
        .filter(
            RemoteScriptRun.id == str(run_id),
            RemoteScriptRun.endpoint_id == endpoint.id,
            RemoteScriptRun.tenant_id == endpoint.tenant_id,
        )
        .with_for_update()
        .first()
    )
    if run is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Script run not found.")
    try:
        cancel_requested = append_output(
            db,
            run,
            endpoint=endpoint,
            claim_token=payload.claim_token,
            sequence=payload.sequence,
            stream=payload.stream,
            content=payload.content,
        )
    except PermissionError as error:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
    except RemoteScriptConflict as error:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(error)) from error
    db.commit()
    return {"cancel_requested": cancel_requested}


@router.post("/endpoint-script-runs/{run_id}/complete")
async def complete_endpoint_script_run(
    run_id: UUID,
    payload: AgentCompletion,
    authorization: str | None = Header(default=None, alias="Authorization"),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    endpoint = _require_installed_endpoint(authorization, db)
    run = (
        db.query(RemoteScriptRun)
        .filter(
            RemoteScriptRun.id == str(run_id),
            RemoteScriptRun.endpoint_id == endpoint.id,
            RemoteScriptRun.tenant_id == endpoint.tenant_id,
        )
        .with_for_update()
        .first()
    )
    if run is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Script run not found.")
    try:
        complete_run(
            db,
            run,
            endpoint=endpoint,
            claim_token=payload.claim_token,
            outcome=payload.outcome,
            exit_code=payload.exit_code,
            error=payload.error,
        )
    except PermissionError as error:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
    except RemoteScriptConflict as error:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(error)) from error
    db.commit()
    return {"status": run.status}
