from datetime import UTC, datetime
from uuid import uuid4

from fastapi.testclient import TestClient

from app.api import script_tasks as script_tasks_api
from app.core.database import SessionLocal
from app.main import app
from app.models.remote_script import RemoteScriptRun, RemoteScriptTask
from app.services.local_key_service import decrypt_sensitive_text
from app.services.remote_script_service import (
    SCRIPT_OUTPUT_MAX_BYTES,
    append_output,
)
from conftest import register_standard_user, register_tenant_admin


def _enroll_endpoint(
    client: TestClient,
    hostname: str,
    *,
    agent_version: str = "0.1.10",
) -> tuple[str, str]:
    enrollment = client.post("/api/v1/admin/endpoint-enrollments", json={})
    assert enrollment.status_code == 201, enrollment.text
    installation_id = str(uuid4())
    credential_response = client.post(
        "/api/v1/endpoint-enrollment/exchange",
        json={
            "code": enrollment.json()["enrollment_code"],
            "platform": "windows",
            "installation_id": installation_id,
            "hostname": hostname,
            "device_class": "laptop",
        },
    )
    assert credential_response.status_code == 201, credential_response.text
    credential = credential_response.json()["credential"]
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
            "agent_version": agent_version,
        },
    )
    assert telemetry.status_code == 200, telemetry.text
    return credential_response.json()["endpoint_id"], credential


def test_remote_script_task_claim_output_and_completion():
    client = TestClient(app)
    register_tenant_admin(client, "script-task-owner", "script-task-owner-password")
    endpoint_id, credential = _enroll_endpoint(client, "script-task-windows")

    created = client.post(
        "/api/v1/script-tasks",
        json={
            "name": "Collect host facts",
            "endpoint_id": endpoint_id,
            "language": "python",
            "script": "print('device output')",
            "schedule_mode": "interval",
            "interval_minutes": 60,
            "timeout_seconds": 45,
            "execution_acknowledged": True,
        },
    )
    assert created.status_code == 201, created.text
    assert "script" not in created.json()
    assert created.json()["created_run"]["status"] == "queued"

    with SessionLocal() as db:
        task = db.query(RemoteScriptTask).filter_by(id=created.json()["id"]).one()
        assert decrypt_sensitive_text(task.script_ciphertext) == "print('device output')"
        assert task.script_ciphertext != "print('device output')"
        assert task.execution_acknowledged_at is not None

    duplicate_run = client.post(f"/api/v1/script-tasks/{created.json()['id']}/run")
    assert duplicate_run.status_code == 409

    headers = {"Authorization": f"Bearer {credential}"}
    claimed_response = client.post(
        "/api/v1/endpoint-script-runs/claim",
        headers=headers,
    )
    assert claimed_response.status_code == 200, claimed_response.text
    claim = claimed_response.json()["run"]
    assert claim["script"] == "print('device output')"
    assert claim["language"] == "python"
    assert claim["max_output_bytes"] == SCRIPT_OUTPUT_MAX_BYTES

    heartbeat = client.post(
        f"/api/v1/endpoint-script-runs/{claim['id']}/heartbeat",
        headers=headers,
        json={"claim_token": claim["claim_token"]},
    )
    assert heartbeat.status_code == 200
    assert heartbeat.json() == {"cancel_requested": False}

    output_payload = {
        "claim_token": claim["claim_token"],
        "sequence": 1,
        "stream": "stdout",
        "content": "device output\n",
    }
    output = client.post(
        f"/api/v1/endpoint-script-runs/{claim['id']}/output",
        headers=headers,
        json=output_payload,
    )
    assert output.status_code == 200, output.text
    duplicate_output = client.post(
        f"/api/v1/endpoint-script-runs/{claim['id']}/output",
        headers=headers,
        json=output_payload,
    )
    assert duplicate_output.status_code == 200

    completed = client.post(
        f"/api/v1/endpoint-script-runs/{claim['id']}/complete",
        headers=headers,
        json={"claim_token": claim["claim_token"], "outcome": "succeeded", "exit_code": 0},
    )
    assert completed.status_code == 200, completed.text
    assert completed.json() == {"status": "succeeded"}

    outputs = client.get(
        f"/api/v1/script-tasks/{created.json()['id']}/runs/{claim['id']}/outputs"
    )
    assert outputs.status_code == 200
    assert outputs.json()[0]["content"] == "device output\n"
    assert outputs.json()[0]["sequence"] == 1

    runs = client.get(f"/api/v1/script-tasks/{created.json()['id']}/runs")
    assert runs.status_code == 200
    assert runs.json()[0]["status"] == "succeeded"


def test_remote_script_tasks_enforce_tenant_and_role_boundaries():
    owner = TestClient(app)
    register_tenant_admin(owner, "script-scope-owner", "script-scope-owner-password")
    endpoint_id, _ = _enroll_endpoint(owner, "script-scope-windows")
    task = owner.post(
        "/api/v1/script-tasks",
        json={
            "name": "Read-only facts",
            "endpoint_id": endpoint_id,
            "language": "powershell",
            "script": "Write-Output 'facts'",
            "schedule_mode": "once",
            "timeout_seconds": 30,
            "execution_acknowledged": True,
        },
    )
    assert task.status_code == 201, task.text

    other_tenant = TestClient(app)
    register_tenant_admin(
        other_tenant, "script-scope-other", "script-scope-other-password"
    )
    assert other_tenant.get("/api/v1/script-tasks").json() == []
    hidden_task = other_tenant.get(f"/api/v1/script-tasks/{task.json()['id']}/runs")
    assert hidden_task.status_code == 404
    cross_tenant_endpoint = other_tenant.post(
        "/api/v1/script-tasks",
        json={
            "name": "Cross-tenant task",
            "endpoint_id": endpoint_id,
            "language": "python",
            "script": "print('not allowed')",
            "schedule_mode": "once",
            "execution_acknowledged": True,
        },
    )
    assert cross_tenant_endpoint.status_code == 422


def test_smart_group_script_tasks_fan_out_and_recheck_membership_each_interval():
    client = TestClient(app)
    register_tenant_admin(
        client,
        "group-script-owner",
        "group-script-owner-password",
    )
    first_endpoint, first_credential = _enroll_endpoint(
        client,
        "group-script-first",
    )
    second_endpoint, _ = _enroll_endpoint(
        client,
        "group-script-second",
    )
    group_response = client.post(
        "/api/v1/smart-groups",
        json={
            "name": "Script targets",
            "criteria": {"platforms": ["windows"]},
        },
    )
    assert group_response.status_code == 201, group_response.text

    task_response = client.post(
        "/api/v1/script-tasks",
        json={
            "name": "Refresh group inventory",
            "smart_group_id": group_response.json()["id"],
            "language": "python",
            "script": "print('group device')",
            "schedule_mode": "interval",
            "interval_minutes": 15,
            "execution_acknowledged": True,
        },
    )
    assert task_response.status_code == 201, task_response.text
    assert task_response.json()["target_type"] == "group"
    assert task_response.json()["queued_endpoints"] == 2
    assert task_response.json()["created_run"]["endpoint_id"] in {
        first_endpoint,
        second_endpoint,
    }

    first_claim_response = client.post(
        "/api/v1/endpoint-script-runs/claim",
        headers={"Authorization": f"Bearer {first_credential}"},
    )
    assert first_claim_response.status_code == 200, first_claim_response.text
    first_claim = first_claim_response.json()["run"]
    assert first_claim["script"] == "print('group device')"
    completed = client.post(
        f"/api/v1/endpoint-script-runs/{first_claim['id']}/complete",
        headers={"Authorization": f"Bearer {first_credential}"},
        json={
            "claim_token": first_claim["claim_token"],
            "outcome": "succeeded",
            "exit_code": 0,
        },
    )
    assert completed.status_code == 200, completed.text

    third_endpoint, third_credential = _enroll_endpoint(
        client,
        "group-script-new-member",
    )
    with SessionLocal() as db:
        task = db.query(RemoteScriptTask).filter_by(id=task_response.json()["id"]).one()
        task.next_run_at = datetime(2000, 1, 1, tzinfo=UTC)
        db.commit()

    third_claim_response = client.post(
        "/api/v1/endpoint-script-runs/claim",
        headers={"Authorization": f"Bearer {third_credential}"},
    )
    assert third_claim_response.status_code == 200, third_claim_response.text
    third_claim = third_claim_response.json()["run"]
    assert third_claim is not None
    assert third_claim["script"] == "print('group device')"
    assert third_claim["id"] != first_claim["id"]

    runs = client.get(
        f"/api/v1/script-tasks/{task_response.json()['id']}/runs?limit=20",
    )
    assert runs.status_code == 200, runs.text
    assert len(runs.json()) == 4
    assert third_endpoint in {run["endpoint_id"] for run in runs.json()}


def test_smart_group_script_fan_out_rejects_more_than_500_targets(monkeypatch):
    client = TestClient(app)
    register_tenant_admin(
        client,
        "group-script-cap-admin",
        "group-script-cap-password",
    )
    group = client.post(
        "/api/v1/smart-groups",
        json={
            "name": "Oversized script audience",
            "criteria": {"platforms": ["windows"]},
        },
    )
    assert group.status_code == 201, group.text
    monkeypatch.setattr(
        script_tasks_api,
        "matching_group_script_endpoints",
        lambda *_args, **_kwargs: [object()] * 501,
    )

    response = client.post(
        "/api/v1/script-tasks",
        json={
            "name": "Too many targets",
            "smart_group_id": group.json()["id"],
            "language": "python",
            "script": "print('bounded')",
            "schedule_mode": "once",
            "execution_acknowledged": True,
        },
    )

    assert response.status_code == 409
    assert response.json()["detail"] == (
        "More than 500 script-ready devices match. Narrow the Smart Group."
    )


def test_remote_script_output_cap_prevents_unbounded_storage():
    client = TestClient(app)
    register_tenant_admin(client, "script-output-cap", "script-output-cap-password")
    endpoint_id, credential = _enroll_endpoint(client, "script-output-cap-windows")
    created = client.post(
        "/api/v1/script-tasks",
        json={
            "name": "Bound output",
            "endpoint_id": endpoint_id,
            "language": "python",
            "script": "print('x')",
            "schedule_mode": "once",
            "execution_acknowledged": True,
        },
    )
    assert created.status_code == 201, created.text
    headers = {"Authorization": f"Bearer {credential}"}
    claim = client.post("/api/v1/endpoint-script-runs/claim", headers=headers).json()["run"]
    client.post(
        f"/api/v1/endpoint-script-runs/{claim['id']}/heartbeat",
        headers=headers,
        json={"claim_token": claim["claim_token"]},
    )
    run_id = claim["id"]

    with SessionLocal() as db:
        run = db.query(RemoteScriptRun).filter_by(id=run_id).one()
        from app.models.endpoint import Endpoint

        endpoint_row = db.query(Endpoint).filter_by(id=run.endpoint_id).one()
        sequence = 0
        while run.output_bytes < SCRIPT_OUTPUT_MAX_BYTES:
            sequence += 1
            append_output(
                db,
                run,
                endpoint=endpoint_row,
                claim_token=claim["claim_token"],
                sequence=sequence,
                stream="stdout",
                content="x" * 8192,
            )
        assert run.output_bytes == SCRIPT_OUTPUT_MAX_BYTES
        assert run.cancel_requested_at is None
        exceeded = append_output(
            db,
            run,
            endpoint=endpoint_row,
            claim_token=claim["claim_token"],
            sequence=sequence + 1,
            stream="stdout",
            content="x",
        )
        assert exceeded is True
        assert run.output_bytes == SCRIPT_OUTPUT_MAX_BYTES


def test_remote_script_rejects_invalid_schedules():
    client = TestClient(app)
    register_tenant_admin(client, "script-permission-owner", "script-permission-password")
    response = client.post(
        "/api/v1/script-tasks",
        json={
            "name": "Invalid repeat",
            "endpoint_id": str(uuid4()),
            "language": "python",
            "script": "print('x')",
            "schedule_mode": "interval",
            "interval_minutes": 5,
            "execution_acknowledged": True,
        },
    )
    assert response.status_code == 422


def test_remote_script_claim_lease_fences_stale_agent_and_reschedules_intervals():
    client = TestClient(app)
    register_tenant_admin(client, "script-lease-owner", "script-lease-owner-password")
    endpoint_id, credential = _enroll_endpoint(client, "script-lease-windows")
    created = client.post(
        "/api/v1/script-tasks",
        json={
            "name": "Repeating check",
            "endpoint_id": endpoint_id,
            "language": "python",
            "script": "print('check')",
            "schedule_mode": "interval",
            "interval_minutes": 15,
            "execution_acknowledged": True,
        },
    )
    assert created.status_code == 201, created.text
    headers = {"Authorization": f"Bearer {credential}"}
    first_claim = client.post(
        "/api/v1/endpoint-script-runs/claim",
        headers=headers,
    ).json()["run"]
    with SessionLocal() as db:
        run = db.query(RemoteScriptRun).filter_by(id=first_claim["id"]).one()
        run.lease_expires_at = datetime(2000, 1, 1, tzinfo=UTC)
        db.commit()

    second_claim_response = client.post(
        "/api/v1/endpoint-script-runs/claim",
        headers=headers,
    )
    assert second_claim_response.status_code == 200, second_claim_response.text
    assert second_claim_response.json()["run"] is not None, second_claim_response.text
    second_claim = second_claim_response.json()["run"]
    assert second_claim["id"] == first_claim["id"]
    assert second_claim["claim_token"] != first_claim["claim_token"]

    stale_heartbeat = client.post(
        f"/api/v1/endpoint-script-runs/{first_claim['id']}/heartbeat",
        headers=headers,
        json={"claim_token": first_claim["claim_token"]},
    )
    assert stale_heartbeat.status_code == 409

    valid_heartbeat = client.post(
        f"/api/v1/endpoint-script-runs/{second_claim['id']}/heartbeat",
        headers=headers,
        json={"claim_token": second_claim["claim_token"]},
    )
    assert valid_heartbeat.status_code == 200

    client.post(
        f"/api/v1/endpoint-script-runs/{second_claim['id']}/complete",
        headers=headers,
        json={
            "claim_token": second_claim["claim_token"],
            "outcome": "succeeded",
            "exit_code": 0,
        },
    )
    with SessionLocal() as db:
        task = db.query(RemoteScriptTask).filter_by(id=created.json()["id"]).one()
        task.next_run_at = datetime(2000, 1, 1, tzinfo=UTC)
        db.commit()

    next_claim_response = client.post(
        "/api/v1/endpoint-script-runs/claim",
        headers=headers,
    )
    assert next_claim_response.status_code == 200, next_claim_response.text
    assert next_claim_response.json()["run"]["id"] != first_claim["id"]


def test_remote_scripts_require_admin_and_compatible_agent_version():
    standard_user = TestClient(app)
    register_standard_user(
        standard_user,
        "script-standard-user",
        "script-standard-user-password",
    )
    forbidden = standard_user.get("/api/v1/script-tasks")
    assert forbidden.status_code == 403

    admin = TestClient(app)
    register_tenant_admin(admin, "script-old-agent-admin", "script-old-agent-password")
    old_endpoint_id, _ = _enroll_endpoint(
        admin,
        "script-old-agent-windows",
        agent_version="0.1.9",
    )
    old_agent = admin.post(
        "/api/v1/script-tasks",
        json={
            "name": "Incompatible agent",
            "endpoint_id": old_endpoint_id,
            "language": "python",
            "script": "print('not queued')",
            "schedule_mode": "once",
            "execution_acknowledged": True,
        },
    )
    assert old_agent.status_code == 409
