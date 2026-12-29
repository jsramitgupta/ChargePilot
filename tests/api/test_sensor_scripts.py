from datetime import UTC, datetime
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.core.database import SessionLocal
from app.main import app
from app.models.remote_script import RemoteScriptTask
from conftest import register_standard_user, register_tenant_admin


def _enroll_endpoint(client: TestClient, hostname: str) -> tuple[str, str]:
    enrollment = client.post("/api/v1/admin/endpoint-enrollments", json={})
    assert enrollment.status_code == 201, enrollment.text
    installation_id = str(uuid4())
    exchanged = client.post(
        "/api/v1/endpoint-enrollment/exchange",
        json={
            "code": enrollment.json()["enrollment_code"],
            "platform": "windows",
            "installation_id": installation_id,
            "hostname": hostname,
            "device_class": "laptop",
        },
    )
    assert exchanged.status_code == 201, exchanged.text
    credential = exchanged.json()["credential"]
    telemetry = client.post(
        "/api/v1/telemetry",
        headers={"Authorization": f"Bearer {credential}"},
        json={
            "hostname": hostname,
            "installation_id": installation_id,
            "platform": "windows",
            "device_class": "laptop",
            "battery_percentage": 50,
            "charging": False,
            "timestamp": datetime.now(UTC).isoformat(),
            "agent_version": "0.1.10",
        },
    )
    assert telemetry.status_code == 200, telemetry.text
    return exchanged.json()["endpoint_id"], credential


def _complete_run(
    client: TestClient,
    credential: str,
    run: dict[str, str],
    output: str,
) -> dict[str, str]:
    headers = {"Authorization": f"Bearer {credential}"}
    heartbeat = client.post(
        f"/api/v1/endpoint-script-runs/{run['id']}/heartbeat",
        headers=headers,
        json={"claim_token": run["claim_token"]},
    )
    assert heartbeat.status_code == 200, heartbeat.text
    sent_output = client.post(
        f"/api/v1/endpoint-script-runs/{run['id']}/output",
        headers=headers,
        json={
            "claim_token": run["claim_token"],
            "sequence": 1,
            "stream": "stdout",
            "content": output,
        },
    )
    assert sent_output.status_code == 200, sent_output.text
    completed = client.post(
        f"/api/v1/endpoint-script-runs/{run['id']}/complete",
        headers=headers,
        json={
            "claim_token": run["claim_token"],
            "outcome": "succeeded",
            "exit_code": 0,
        },
    )
    assert completed.status_code == 200, completed.text
    return completed.json()


def _create_sensor(client: TestClient, endpoint_id: str, **overrides):
    payload = {
        "name": "BIOS version",
        "sensor_key": "bios_version",
        "sensor_description": "Reports the firmware version.",
        "sensor_value_type": "string",
        "endpoint_id": endpoint_id,
        "language": "python",
        "script": "print('v1')",
        "schedule_mode": "once",
        "timeout_seconds": 30,
        "execution_acknowledged": True,
    }
    payload.update(overrides)
    return client.post("/api/v1/sensor-scripts", json=payload)


def test_sensor_script_runs_store_typed_value_and_power_smart_groups():
    client = TestClient(app)
    register_tenant_admin(client, "sensor-value-owner", "sensor-value-password")
    endpoint_id, credential = _enroll_endpoint(client, "sensor-value-windows")

    created = _create_sensor(client, endpoint_id)
    assert created.status_code == 201, created.text
    assert created.json()["sensor_key"] == "bios_version"
    assert created.json()["sensor_value_type"] == "string"
    assert "script" not in created.json()
    with SessionLocal() as db:
        task = db.query(RemoteScriptTask).filter_by(id=created.json()["id"]).one()
        assert task.task_type == "sensor"
        assert task.sensor_key == "bios_version"
        assert task.execution_acknowledged_at is not None

    assert client.get("/api/v1/script-tasks").json() == []
    claim_response = client.post(
        "/api/v1/endpoint-script-runs/claim",
        headers={"Authorization": f"Bearer {credential}"},
    )
    assert claim_response.status_code == 200, claim_response.text
    claim = claim_response.json()["run"]
    assert claim["script"] == "print('v1')"
    assert _complete_run(client, credential, claim, "v1\n") == {"status": "succeeded"}

    values = client.get(f"/api/v1/endpoints/{endpoint_id}/sensor-values")
    assert values.status_code == 200, values.text
    assert values.json() == [
        {
            "sensor_key": "bios_version",
            "name": "BIOS version",
            "description": "Reports the firmware version.",
            "value_type": "string",
            "value": "v1",
            "last_success_at": values.json()[0]["last_success_at"],
            "is_fresh": True,
            "assigned": True,
            "latest_run": {
                "id": claim["id"],
                "task_id": created.json()["id"],
                "endpoint_id": endpoint_id,
                "run_number": 1,
                "status": "succeeded",
                "exit_code": 0,
                "error": None,
                "output_bytes": 3,
                "created_at": values.json()[0]["latest_run"]["created_at"],
                "started_at": values.json()[0]["latest_run"]["started_at"],
                "completed_at": values.json()[0]["latest_run"]["completed_at"],
            },
            "last_status": "succeeded",
            "last_error": None,
        }
    ]

    preview = client.post(
        "/api/v1/smart-groups/preview",
        json={
            "criteria": {
                "platforms": ["windows"],
                "sensor_filters": [
                    {
                        "sensor_key": "bios_version",
                        "operator": "eq",
                        "value": "v1",
                    }
                ],
            }
        },
    )
    assert preview.status_code == 200, preview.text
    assert preview.json()["matching_endpoint_count"] == 1
    assert preview.json()["members_missing_sensor_values"] == 0

    mismatch = client.post(
        "/api/v1/smart-groups/preview",
        json={
            "criteria": {
                "platforms": ["windows"],
                "sensor_filters": [
                    {
                        "sensor_key": "bios_version",
                        "operator": "contains",
                        "value": "future",
                    }
                ],
            }
        },
    )
    assert mismatch.status_code == 200, mismatch.text
    assert mismatch.json()["matching_endpoint_count"] == 0


def test_sensor_script_rejects_bad_output_and_preserves_run_status():
    client = TestClient(app)
    register_tenant_admin(client, "sensor-invalid-owner", "sensor-invalid-password")
    endpoint_id, credential = _enroll_endpoint(client, "sensor-invalid-windows")
    created = _create_sensor(
        client,
        endpoint_id,
        name="Installed state",
        sensor_key="installed_state",
        sensor_value_type="boolean",
        script="print('True')",
    )
    assert created.status_code == 201, created.text
    first_claim = client.post(
        "/api/v1/endpoint-script-runs/claim",
        headers={"Authorization": f"Bearer {credential}"},
    ).json()["run"]
    assert _complete_run(client, credential, first_claim, "true\n") == {"status": "succeeded"}

    rerun = client.post(f"/api/v1/sensor-scripts/{created.json()['id']}/run")
    assert rerun.status_code == 202, rerun.text
    claim = client.post(
        "/api/v1/endpoint-script-runs/claim",
        headers={"Authorization": f"Bearer {credential}"},
    ).json()["run"]
    completed = _complete_run(client, credential, claim, "true\nfalse\n")
    assert completed["status"] == "failed"

    values = client.get(f"/api/v1/endpoints/{endpoint_id}/sensor-values")
    assert values.status_code == 200, values.text
    value = values.json()[0]
    assert value["value"] is True
    assert value["last_status"] == "failed"
    assert "exactly one" in value["last_error"]


@pytest.mark.parametrize(
    ("sensor_key", "value_type", "output", "expected"),
    [
        ("install_count", "integer", "9223372036854775807\n", 9223372036854775807),
        ("secure_boot", "boolean", "false\n", False),
        ("provisioned_at", "datetime", "2026-12-31T15:00:00Z\n", "2026-12-31T15:00:00+00:00"),
    ],
)
def test_sensor_script_persists_each_supported_value_type(
    sensor_key: str,
    value_type: str,
    output: str,
    expected: str | int | bool,
):
    client = TestClient(app)
    register_tenant_admin(client, f"sensor-{sensor_key}-owner", "sensor-typed-password")
    endpoint_id, credential = _enroll_endpoint(client, f"sensor-{sensor_key}-windows")
    created = _create_sensor(
        client,
        endpoint_id,
        name=sensor_key,
        sensor_key=sensor_key,
        sensor_value_type=value_type,
    )
    assert created.status_code == 201, created.text
    claim = client.post(
        "/api/v1/endpoint-script-runs/claim",
        headers={"Authorization": f"Bearer {credential}"},
    ).json()["run"]
    assert _complete_run(client, credential, claim, output) == {"status": "succeeded"}

    values = client.get(f"/api/v1/endpoints/{endpoint_id}/sensor-values")

    assert values.status_code == 200, values.text
    assert values.json()[0]["value"] == expected
    preview = client.post(
        "/api/v1/smart-groups/preview",
        json={
            "criteria": {
                "platforms": ["windows"],
                "sensor_filters": [{
                    "sensor_key": sensor_key,
                    "operator": {
                        "datetime": "after",
                        "integer": "gte",
                    }.get(value_type, "eq"),
                    "value": "2026-12-31T14:00:00Z"
                    if value_type == "datetime"
                    else str(expected)
                    if value_type == "integer"
                    else expected,
                }],
            }
        },
    )
    assert preview.status_code == 200, preview.text
    assert preview.json()["matching_endpoint_count"] == 1


def test_sensor_script_run_can_be_cancelled_without_exposing_generic_script_route():
    client = TestClient(app)
    register_tenant_admin(client, "sensor-cancel-owner", "sensor-cancel-password")
    endpoint_id, _ = _enroll_endpoint(client, "sensor-cancel-windows")
    created = _create_sensor(client, endpoint_id)
    run_id = created.json()["created_run"]["id"]

    assert client.post(f"/api/v1/script-tasks/runs/{run_id}/cancel").status_code == 404
    cancelled = client.post(f"/api/v1/sensor-scripts/runs/{run_id}/cancel")

    assert cancelled.status_code == 202, cancelled.text
    assert cancelled.json() == {"status": "cancel_requested"}
    runs = client.get(f"/api/v1/sensor-scripts/{created.json()['id']}/runs")
    assert runs.status_code == 200, runs.text
    assert runs.json()[0]["status"] == "cancelled"


def test_group_sensor_script_repeats_and_pause_cancels_queued_runs():
    client = TestClient(app)
    register_tenant_admin(client, "sensor-group-owner", "sensor-group-password")
    endpoint_id, _ = _enroll_endpoint(client, "sensor-group-windows")
    group = client.post(
        "/api/v1/smart-groups",
        json={
            "name": "Windows fleet",
            "criteria": {"platforms": ["windows"]},
        },
    )
    assert group.status_code == 201, group.text
    created = _create_sensor(
        client,
        endpoint_id=None,
        smart_group_id=group.json()["id"],
        schedule_mode="interval",
        interval_minutes=15,
    )
    assert created.status_code == 201, created.text
    assert created.json()["queued_endpoints"] == 1

    paused = client.patch(
        f"/api/v1/sensor-scripts/{created.json()['id']}",
        json={"enabled": False},
    )
    assert paused.status_code == 200, paused.text
    assert paused.json()["enabled"] is False
    runs = client.get(f"/api/v1/sensor-scripts/{created.json()['id']}/runs")
    assert runs.status_code == 200, runs.text
    assert runs.json()[0]["status"] == "cancelled"

    resumed = client.patch(
        f"/api/v1/sensor-scripts/{created.json()['id']}",
        json={"enabled": True},
    )
    assert resumed.status_code == 200, resumed.text
    assert resumed.json()["enabled"] is True
    manual_run = client.post(f"/api/v1/sensor-scripts/{created.json()['id']}/run")
    assert manual_run.status_code == 202, manual_run.text
    assert manual_run.json()["queued_endpoints"] == 1


def test_sensor_script_and_smart_group_criteria_enforce_tenant_and_type():
    owner = TestClient(app)
    register_tenant_admin(owner, "sensor-scope-owner", "sensor-scope-password")
    endpoint_id, _ = _enroll_endpoint(owner, "sensor-scope-windows")
    created = _create_sensor(owner, endpoint_id)
    assert created.status_code == 201, created.text

    invalid_type_operator = owner.post(
        "/api/v1/smart-groups/preview",
        json={
            "criteria": {
                "platforms": ["windows"],
                "sensor_filters": [
                    {
                        "sensor_key": "bios_version",
                        "operator": "gte",
                        "value": "v1",
                    }
                ],
            }
        },
    )
    assert invalid_type_operator.status_code == 422

    other_tenant = TestClient(app)
    register_tenant_admin(
        other_tenant,
        "sensor-scope-other",
        "sensor-scope-other-password",
    )
    assert other_tenant.get("/api/v1/sensor-scripts").json() == []
    assert other_tenant.get(
        f"/api/v1/sensor-scripts/{created.json()['id']}/runs"
    ).status_code == 404
    assert other_tenant.get(
        f"/api/v1/endpoints/{endpoint_id}/sensor-values"
    ).status_code == 404
    assert other_tenant.post(
        "/api/v1/smart-groups/preview",
        json={
            "criteria": {
                "platforms": ["windows"],
                "sensor_filters": [
                    {
                        "sensor_key": "bios_version",
                        "operator": "eq",
                        "value": "v1",
                    }
                ],
            }
        },
    ).status_code == 422

    standard_user = TestClient(app)
    register_standard_user(
        standard_user,
        "sensor-scope-user",
        "sensor-scope-user-password",
    )
    assert standard_user.get("/api/v1/sensor-scripts").status_code == 403
    assert standard_user.get(
        f"/api/v1/endpoints/{endpoint_id}/sensor-values"
    ).status_code == 403
