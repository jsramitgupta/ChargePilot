import re
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import func
from sqlalchemy.orm import Query, Session

from app.models.endpoint import Endpoint
from app.models.remote_script import RemoteScriptTask
from app.models.sensor_script import EndpointSensorValue

SENSOR_VALUE_TYPES = {"string", "integer", "boolean", "datetime"}
SENSOR_FILTER_OPERATORS = {
    "string": {"eq", "contains"},
    "integer": {"eq", "gt", "gte", "lt", "lte"},
    "boolean": {"eq"},
    "datetime": {"eq", "before", "after"},
}
SENSOR_ONCE_FRESHNESS = timedelta(hours=24)
MAX_SENSOR_STRING_LENGTH = 512
MAX_SENSOR_INTEGER = (1 << 63) - 1
MIN_SENSOR_INTEGER = -(1 << 63)


def normalize_sensor_key(value: str) -> str:
    normalized = value.strip()
    if not re.fullmatch(r"[a-z][a-z0-9_]{1,63}", normalized):
        raise ValueError(
            "Sensor key must start with a lowercase letter and contain 2–64 lowercase letters, numbers, or underscores."
        )
    return normalized


def parse_sensor_output(value_type: str, output: str) -> str | int | bool | datetime:
    if value_type not in SENSOR_VALUE_TYPES:
        raise ValueError("The sensor value type is not supported.")
    lines = [line.strip() for line in output.splitlines() if line.strip()]
    if len(lines) != 1:
        raise ValueError("A sensor script must write exactly one non-empty value to stdout.")
    value = lines[0]

    if value_type == "string":
        if len(value) > MAX_SENSOR_STRING_LENGTH:
            raise ValueError("Sensor string values cannot exceed 512 characters.")
        if any(ord(character) < 32 for character in value):
            raise ValueError("Sensor string values cannot contain control characters.")
        return value
    if value_type == "integer":
        if not re.fullmatch(r"[+-]?[0-9]+", value):
            raise ValueError("Sensor output must be a whole integer.")
        result = int(value)
        if not MIN_SENSOR_INTEGER <= result <= MAX_SENSOR_INTEGER:
            raise ValueError("Sensor integer output is outside the supported range.")
        return result
    if value_type == "boolean":
        normalized = value.casefold()
        if normalized not in {"true", "false"}:
            raise ValueError("Boolean sensor output must be true or false.")
        return normalized == "true"

    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as error:
        raise ValueError("Date-time sensor output must be an ISO-8601 value.") from error
    return parsed.replace(tzinfo=UTC) if parsed.tzinfo is None else parsed.astimezone(UTC)


def serialize_sensor_value(value_type: str, value: Any) -> str | int | bool:
    if value_type == "datetime":
        return value.astimezone(UTC).isoformat()
    return value


def sensor_freshness_window(task: RemoteScriptTask) -> timedelta:
    if task.schedule_mode == "interval" and task.interval_minutes is not None:
        return timedelta(minutes=task.interval_minutes * 2)
    return SENSOR_ONCE_FRESHNESS


def normalize_sensor_filter(
    *,
    task: RemoteScriptTask,
    operator: str,
    value: Any,
) -> str | int | bool | datetime:
    value_type = task.sensor_value_type
    if task.task_type != "sensor" or value_type not in SENSOR_VALUE_TYPES:
        raise ValueError("Choose a valid Sensor Script.")
    if operator not in SENSOR_FILTER_OPERATORS[value_type]:
        raise ValueError("This comparison is not supported for the selected sensor type.")
    if value_type == "string":
        if not isinstance(value, str) or len(value) > MAX_SENSOR_STRING_LENGTH:
            raise ValueError("String sensor criteria must be at most 512 characters.")
        return value
    if value_type == "integer":
        if isinstance(value, str) and len(value) <= 20 and re.fullmatch(
            r"[+-]?[0-9]+", value
        ):
            value = int(value)
        elif isinstance(value, str):
            raise ValueError("Integer sensor criteria are outside the supported range.")
        if isinstance(value, bool) or not isinstance(value, int):
            raise ValueError("Integer sensor criteria must be a whole number.")
        if not MIN_SENSOR_INTEGER <= value <= MAX_SENSOR_INTEGER:
            raise ValueError("Integer sensor criteria are outside the supported range.")
        return value
    if value_type == "boolean":
        if not isinstance(value, bool):
            raise ValueError("Boolean sensor criteria must be true or false.")
        return value
    if not isinstance(value, str):
        raise ValueError("Date-time sensor criteria must be an ISO-8601 value.")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as error:
        raise ValueError("Date-time sensor criteria must be an ISO-8601 value.") from error
    return parsed.replace(tzinfo=UTC) if parsed.tzinfo is None else parsed.astimezone(UTC)


def validate_sensor_filters(
    db: Session,
    *,
    tenant_id: str,
    filters: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    normalized: list[dict[str, Any]] = []
    seen_keys: set[str] = set()
    for condition in filters:
        key = normalize_sensor_key(str(condition.get("sensor_key", "")))
        if key in seen_keys:
            raise ValueError("A Sensor Script can appear only once in group criteria.")
        seen_keys.add(key)
        task = (
            db.query(RemoteScriptTask)
            .filter(
                RemoteScriptTask.tenant_id == tenant_id,
                RemoteScriptTask.task_type == "sensor",
                RemoteScriptTask.sensor_key == key,
            )
            .first()
        )
        if task is None:
            raise ValueError("Choose a Sensor Script in this workspace.")
        operator = condition.get("operator")
        value = normalize_sensor_filter(
            task=task,
            operator=str(operator),
            value=condition.get("value"),
        )
        if isinstance(value, datetime):
            value = value.isoformat()
        normalized.append(
            {"sensor_key": key, "operator": operator, "value": value}
        )
    return normalized


def apply_sensor_filters(
    query: Query,
    db: Session,
    *,
    tenant_id: str,
    filters: list[dict[str, Any]],
) -> Query:
    now = datetime.now(UTC)
    for condition in filters:
        key = normalize_sensor_key(str(condition.get("sensor_key", "")))
        task = (
            db.query(RemoteScriptTask)
            .filter(
                RemoteScriptTask.tenant_id == tenant_id,
                RemoteScriptTask.task_type == "sensor",
                RemoteScriptTask.sensor_key == key,
            )
            .first()
        )
        if task is None:
            raise ValueError("A Smart Group references a Sensor Script that no longer exists.")
        value = normalize_sensor_filter(
            task=task,
            operator=str(condition.get("operator")),
            value=condition.get("value"),
        )
        value_column = {
            "string": EndpointSensorValue.string_value,
            "integer": EndpointSensorValue.integer_value,
            "boolean": EndpointSensorValue.boolean_value,
            "datetime": EndpointSensorValue.datetime_value,
        }[task.sensor_value_type]
        matching_value = db.query(EndpointSensorValue.id).filter(
            EndpointSensorValue.tenant_id == tenant_id,
            EndpointSensorValue.endpoint_id == Endpoint.id,
            EndpointSensorValue.task_id == task.id,
            EndpointSensorValue.sensor_key == key,
            EndpointSensorValue.value_type == task.sensor_value_type,
            EndpointSensorValue.last_success_at
            >= now - sensor_freshness_window(task),
        )
        if task.sensor_value_type == "string" and condition["operator"] == "contains":
            escaped = (
                str(value)
                .casefold()
                .replace("\\", "\\\\")
                .replace("%", "\\%")
                .replace("_", "\\_")
            )
            matching_value = matching_value.filter(
                func.lower(value_column).like(f"%{escaped}%", escape="\\")
            )
        elif condition["operator"] == "eq":
            matching_value = matching_value.filter(value_column == value)
        elif condition["operator"] == "gt":
            matching_value = matching_value.filter(value_column > value)
        elif condition["operator"] == "gte":
            matching_value = matching_value.filter(value_column >= value)
        elif condition["operator"] == "lt":
            matching_value = matching_value.filter(value_column < value)
        elif condition["operator"] == "lte":
            matching_value = matching_value.filter(value_column <= value)
        elif condition["operator"] == "before":
            matching_value = matching_value.filter(value_column < value)
        elif condition["operator"] == "after":
            matching_value = matching_value.filter(value_column > value)
        else:
            raise ValueError("Stored Sensor Script comparison is invalid.")
        query = query.filter(matching_value.exists())
    return query


def endpoint_matches_sensor_filters(
    db: Session,
    *,
    endpoint: Endpoint,
    filters: list[dict[str, Any]],
) -> bool:
    if not filters:
        return True
    query = db.query(Endpoint.id).filter(Endpoint.id == endpoint.id)
    return apply_sensor_filters(
        query,
        db,
        tenant_id=endpoint.tenant_id or "",
        filters=filters,
    ).first() is not None


def sensor_value_is_fresh(
    *,
    task: RemoteScriptTask,
    value: EndpointSensorValue,
    now: datetime | None = None,
) -> bool:
    if value.last_success_at is None:
        return False
    collected_at = value.last_success_at
    if collected_at.tzinfo is None:
        collected_at = collected_at.replace(tzinfo=UTC)
    current_time = now or datetime.now(UTC)
    return timedelta(0) <= current_time - collected_at <= sensor_freshness_window(task)
