import hashlib
import hmac
import secrets
from datetime import UTC, datetime, timedelta

from sqlalchemy.orm import Session

from app.models.endpoint import Endpoint
from app.models.remote_script import RemoteScriptOutput, RemoteScriptRun, RemoteScriptTask
from app.services.local_key_service import decrypt_sensitive_text

SCRIPT_MAX_BYTES = 32 * 1024
SCRIPT_OUTPUT_MAX_BYTES = 256 * 1024
SCRIPT_OUTPUT_CHUNK_MAX_BYTES = 8 * 1024
SCRIPT_RUN_MAX_SECONDS = 600
SCRIPT_RUN_MIN_SECONDS = 10
SCRIPT_RUN_LEASE_SECONDS = 90
SCRIPT_RUN_QUEUE_TTL = timedelta(hours=24)
SCRIPT_RUN_RETENTION_DAYS = 30
ACTIVE_SCRIPT_RUN_STATUSES = ("queued", "claimed", "running")
TERMINAL_SCRIPT_RUN_STATUSES = (
    "succeeded",
    "failed",
    "cancelled",
    "timed_out",
    "expired",
)


class RemoteScriptConflict(ValueError):
    pass


def as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def validate_script(script: str) -> None:
    try:
        script_bytes = script.encode("utf-8")
    except UnicodeEncodeError as error:
        raise ValueError("Script text must be valid UTF-8.") from error
    if not script.strip():
        raise ValueError("Script text cannot be blank.")
    if len(script_bytes) > SCRIPT_MAX_BYTES:
        raise ValueError("Script text cannot exceed 32 KiB.")


def create_run(
    db: Session,
    task: RemoteScriptTask,
    *,
    now: datetime | None = None,
) -> RemoteScriptRun:
    current_time = now or datetime.now(UTC)
    locked_task = (
        db.query(RemoteScriptTask)
        .filter(RemoteScriptTask.id == task.id)
        .with_for_update()
        .first()
    )
    if locked_task is None:
        raise RemoteScriptConflict("This script task no longer exists.")
    task = locked_task
    has_active_run = (
        db.query(RemoteScriptRun.id)
        .filter(
            RemoteScriptRun.task_id == task.id,
            RemoteScriptRun.status.in_(ACTIVE_SCRIPT_RUN_STATUSES),
        )
        .first()
        is not None
    )
    if has_active_run:
        raise RemoteScriptConflict("A run for this task is already in progress.")

    run = RemoteScriptRun(
        tenant_id=task.tenant_id,
        task_id=task.id,
        endpoint_id=task.endpoint_id,
        run_number=task.next_run_number,
        status="queued",
        created_at=current_time,
        expires_at=current_time + SCRIPT_RUN_QUEUE_TTL,
    )
    task.next_run_number += 1
    task.updated_at = current_time
    db.add(run)
    return run


def _advance_interval_task(
    task: RemoteScriptTask,
    *,
    now: datetime,
) -> None:
    if task.schedule_mode == "interval" and task.enabled and task.interval_minutes:
        task.next_run_at = now + timedelta(minutes=task.interval_minutes)
    else:
        task.next_run_at = None
    task.updated_at = now


def _expire_stale_runs(db: Session, endpoint_id: str, now: datetime) -> None:
    stale_queued_runs = (
        db.query(RemoteScriptRun)
        .filter(
            RemoteScriptRun.endpoint_id == endpoint_id,
            RemoteScriptRun.status == "queued",
            RemoteScriptRun.expires_at <= now,
        )
        .with_for_update(skip_locked=True)
        .all()
    )
    for run in stale_queued_runs:
        run.status = "expired"
        run.completed_at = now
        task = db.query(RemoteScriptTask).filter(RemoteScriptTask.id == run.task_id).first()
        if task is not None and task.schedule_mode == "interval":
            task.next_run_at = now

    stale_claimed_runs = (
        db.query(RemoteScriptRun)
        .filter(
            RemoteScriptRun.endpoint_id == endpoint_id,
            RemoteScriptRun.status == "claimed",
            RemoteScriptRun.lease_expires_at <= now,
        )
        .with_for_update(skip_locked=True)
        .all()
    )
    for run in stale_claimed_runs:
        run.status = "queued"
        run.claim_token_hash = None
        run.lease_expires_at = None

    stale_started_runs = (
        db.query(RemoteScriptRun)
        .filter(
            RemoteScriptRun.endpoint_id == endpoint_id,
            RemoteScriptRun.status == "running",
            RemoteScriptRun.lease_expires_at <= now,
        )
        .with_for_update(skip_locked=True)
        .all()
    )
    for run in stale_started_runs:
        run.status = "failed"
        run.error = "The agent stopped reporting during execution; the outcome is unknown."
        run.completed_at = now
        run.lease_expires_at = None
        run.claim_token_hash = None
        task = db.query(RemoteScriptTask).filter(RemoteScriptTask.id == run.task_id).first()
        if task is not None:
            _advance_interval_task(task, now=now)


def claim_next_run(
    db: Session,
    *,
    endpoint: Endpoint,
    now: datetime | None = None,
) -> tuple[RemoteScriptRun, str, str] | None:
    if (
        endpoint.tenant_id is None
        or endpoint.platform not in {"windows", "macos"}
        or endpoint.installation_id is None
        or endpoint.token_hash is None
        or not endpoint.enabled
    ):
        return None

    current_time = now or datetime.now(UTC)
    _expire_stale_runs(db, endpoint.id, current_time)
    db.flush()

    due_tasks = (
        db.query(RemoteScriptTask)
        .filter(
            RemoteScriptTask.endpoint_id == endpoint.id,
            RemoteScriptTask.tenant_id == endpoint.tenant_id,
            RemoteScriptTask.schedule_mode == "interval",
            RemoteScriptTask.enabled.is_(True),
            RemoteScriptTask.next_run_at.is_not(None),
            RemoteScriptTask.next_run_at <= current_time,
        )
        .order_by(RemoteScriptTask.next_run_at.asc())
        .with_for_update(skip_locked=True)
        .limit(25)
        .all()
    )
    for task in due_tasks:
        try:
            create_run(db, task, now=current_time)
        except RemoteScriptConflict:
            continue
        if task.interval_minutes is not None:
            task.next_run_at = current_time + timedelta(minutes=task.interval_minutes)

    db.flush()
    run = (
        db.query(RemoteScriptRun)
        .filter(
            RemoteScriptRun.endpoint_id == endpoint.id,
            RemoteScriptRun.tenant_id == endpoint.tenant_id,
            RemoteScriptRun.status == "queued",
            RemoteScriptRun.expires_at > current_time,
        )
        .order_by(RemoteScriptRun.created_at.asc())
        .with_for_update(skip_locked=True)
        .first()
    )
    if run is None:
        return None

    task = (
        db.query(RemoteScriptTask)
        .filter(
            RemoteScriptTask.id == run.task_id,
            RemoteScriptTask.tenant_id == endpoint.tenant_id,
            RemoteScriptTask.endpoint_id == endpoint.id,
        )
        .with_for_update()
        .first()
    )
    if task is None:
        run.status = "cancelled"
        run.completed_at = current_time
        return None
    if run.cancel_requested_at is not None:
        run.status = "cancelled"
        run.completed_at = current_time
        return None

    claim_token = secrets.token_urlsafe(32)
    run.status = "claimed"
    run.claim_token_hash = hashlib.sha256(claim_token.encode("ascii")).hexdigest()
    run.lease_expires_at = current_time + timedelta(seconds=SCRIPT_RUN_LEASE_SECONDS)
    return run, claim_token, decrypt_sensitive_text(task.script_ciphertext)


def require_valid_claim(
    run: RemoteScriptRun,
    *,
    endpoint: Endpoint,
    claim_token: str,
    now: datetime | None = None,
) -> None:
    current_time = now or datetime.now(UTC)
    presented_hash = hashlib.sha256(claim_token.encode("ascii")).hexdigest()
    if (
        run.endpoint_id != endpoint.id
        or run.tenant_id != endpoint.tenant_id
        or run.claim_token_hash is None
        or not hmac.compare_digest(run.claim_token_hash, presented_hash)
        or run.lease_expires_at is None
        or as_utc(run.lease_expires_at) <= current_time
    ):
        raise PermissionError("This script run claim is no longer valid.")


def heartbeat_run(
    run: RemoteScriptRun,
    *,
    endpoint: Endpoint,
    claim_token: str,
    now: datetime | None = None,
) -> bool:
    current_time = now or datetime.now(UTC)
    require_valid_claim(run, endpoint=endpoint, claim_token=claim_token, now=current_time)
    if run.status not in {"claimed", "running"}:
        raise RemoteScriptConflict("This script run is no longer active.")
    if run.status == "claimed":
        run.status = "running"
        run.started_at = current_time
    run.lease_expires_at = current_time + timedelta(seconds=SCRIPT_RUN_LEASE_SECONDS)
    return run.cancel_requested_at is not None


def append_output(
    db: Session,
    run: RemoteScriptRun,
    *,
    endpoint: Endpoint,
    claim_token: str,
    sequence: int,
    stream: str,
    content: str,
    now: datetime | None = None,
) -> bool:
    current_time = now or datetime.now(UTC)
    require_valid_claim(run, endpoint=endpoint, claim_token=claim_token, now=current_time)
    if run.status != "running":
        raise RemoteScriptConflict("Output can only be added while a script is running.")

    byte_count = len(content.encode("utf-8"))
    if byte_count > SCRIPT_OUTPUT_CHUNK_MAX_BYTES:
        raise ValueError("Each output chunk cannot exceed 8 KiB.")
    if sequence <= 0:
        raise ValueError("Output sequence must be a positive integer.")
    if sequence <= run.last_output_sequence:
        previous = (
            db.query(RemoteScriptOutput)
            .filter(
                RemoteScriptOutput.run_id == run.id,
                RemoteScriptOutput.sequence == sequence,
            )
            .first()
        )
        if previous is not None and previous.stream == stream and previous.content == content:
            return run.cancel_requested_at is not None
        raise RemoteScriptConflict("Output sequence has already been used.")
    if sequence != run.last_output_sequence + 1:
        raise RemoteScriptConflict("Output chunks must be submitted in sequence.")
    if run.output_bytes + byte_count > SCRIPT_OUTPUT_MAX_BYTES:
        run.cancel_requested_at = current_time
        return True

    db.add(
        RemoteScriptOutput(
            run_id=run.id,
            sequence=sequence,
            stream=stream,
            content=content,
            byte_count=byte_count,
            created_at=current_time,
        )
    )
    run.last_output_sequence = sequence
    run.output_bytes += byte_count
    return run.output_bytes >= SCRIPT_OUTPUT_MAX_BYTES


def complete_run(
    db: Session,
    run: RemoteScriptRun,
    *,
    endpoint: Endpoint,
    claim_token: str,
    outcome: str,
    exit_code: int | None,
    error: str | None,
    now: datetime | None = None,
) -> None:
    current_time = now or datetime.now(UTC)
    require_valid_claim(run, endpoint=endpoint, claim_token=claim_token, now=current_time)
    if outcome not in {"succeeded", "failed", "cancelled", "timed_out"}:
        raise ValueError("Script run outcome is not supported.")
    if outcome == "succeeded" and exit_code != 0:
        raise ValueError("A successful script run must have exit code 0.")
    if outcome == "failed" and exit_code == 0:
        raise ValueError("A failed script run cannot have exit code 0.")
    if run.status not in {"claimed", "running"}:
        raise RemoteScriptConflict("This script run is no longer active.")

    if run.cancel_requested_at is not None and outcome == "succeeded":
        outcome = "cancelled"
    run.status = outcome
    run.exit_code = exit_code
    run.error = error[:255] if error else None
    run.completed_at = current_time
    run.lease_expires_at = None
    run.claim_token_hash = None
    task = (
        db.query(RemoteScriptTask)
        .filter(RemoteScriptTask.id == run.task_id)
        .with_for_update()
        .first()
    )
    if task is not None:
        _advance_interval_task(task, now=current_time)


def serialize_run(run: RemoteScriptRun) -> dict[str, object]:
    return {
        "id": run.id,
        "task_id": run.task_id,
        "run_number": run.run_number,
        "status": run.status,
        "exit_code": run.exit_code,
        "error": run.error,
        "output_bytes": run.output_bytes,
        "created_at": as_utc(run.created_at).isoformat(),
        "started_at": as_utc(run.started_at).isoformat() if run.started_at else None,
        "completed_at": as_utc(run.completed_at).isoformat()
        if run.completed_at
        else None,
    }


def purge_expired_remote_script_runs(
    db: Session,
    *,
    now: datetime | None = None,
) -> int:
    cutoff = (now or datetime.now(UTC)) - timedelta(days=SCRIPT_RUN_RETENTION_DAYS)
    deleted = (
        db.query(RemoteScriptRun)
        .filter(
            RemoteScriptRun.created_at < cutoff,
            RemoteScriptRun.status.in_(TERMINAL_SCRIPT_RUN_STATUSES),
        )
        .delete(synchronize_session=False)
    )
    db.commit()
    return deleted
