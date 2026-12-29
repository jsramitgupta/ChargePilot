from datetime import UTC, datetime
from uuid import uuid4

from fastapi.testclient import TestClient

from app.main import app
from conftest import register_tenant_admin


def enroll_endpoint(
    client: TestClient,
    platform: str,
    hostname: str,
    *,
    device_class: str,
    os_version: str | None,
    agent_version: str = "0.1.10",
) -> tuple[str, str]:
    enrollment = client.post("/api/v1/admin/endpoint-enrollments", json={})
    assert enrollment.status_code == 201, enrollment.text
    installation_id = str(uuid4())
    exchanged = client.post(
        "/api/v1/endpoint-enrollment/exchange",
        json={
            "code": enrollment.json()["enrollment_code"],
            "platform": platform,
            "installation_id": installation_id,
            "hostname": hostname,
            "device_class": device_class,
        },
    )
    assert exchanged.status_code == 201, exchanged.text
    endpoint_id = exchanged.json()["endpoint_id"]
    telemetry = {
        "hostname": hostname,
        "installation_id": installation_id,
        "platform": platform,
        "device_class": device_class,
        "battery_percentage": 42,
        "charging": False,
        "timestamp": datetime.now(UTC).isoformat(),
        "agent_version": agent_version,
    }
    if os_version is not None:
        telemetry["os_version"] = os_version
    response = client.post(
        "/api/v1/telemetry",
        json=telemetry,
        headers={"Authorization": f"Bearer {exchanged.json()['credential']}"},
    )
    assert response.status_code == 200, response.text
    return endpoint_id, exchanged.json()["credential"]


def test_dynamic_smart_group_uses_device_attributes_and_server_preview():
    client = TestClient(app)
    register_tenant_admin(client, "dynamic-group-admin", "dynamic-group-admin-password")
    current_windows_id, _ = enroll_endpoint(
        client,
        "windows",
        "fleet-win-current",
        device_class="laptop",
        os_version="10.0.26100",
    )
    enroll_endpoint(
        client,
        "windows",
        "fleet-win-older",
        device_class="laptop",
        os_version="10.0.19045",
    )
    enroll_endpoint(
        client,
        "windows",
        "fleet-win-version-unreported",
        device_class="laptop",
        os_version=None,
    )
    enroll_endpoint(
        client,
        "macos",
        "fleet-mac",
        device_class="laptop",
        os_version="15.6.1",
    )
    enroll_endpoint(
        client,
        "android",
        "fleet-android",
        device_class="phone",
        os_version="15",
        agent_version="0.1.2",
    )

    criteria = {
        "platforms": ["windows"],
        "device_classes": ["laptop"],
        "name_contains": "FLEET-WIN",
        "os_version": "10.0.26100",
        "os_version_operator": "gte",
        "battery_min": 30,
        "battery_max": 60,
        "charging": False,
    }
    preview = client.post(
        "/api/v1/smart-groups/preview",
        json={"criteria": criteria},
    )
    assert preview.status_code == 200, preview.text
    assert preview.json()["matching_endpoint_count"] == 1
    assert preview.json()["script_eligible_endpoint_count"] == 1
    assert preview.json()["members_missing_os_version"] == 1
    assert preview.json()["matching_endpoints"][0]["id"] == current_windows_id
    assert preview.json()["matching_endpoints"][0]["os_version"] == "10.0.26100"

    created = client.post(
        "/api/v1/smart-groups",
        json={"name": "Current Windows laptops", "criteria": criteria},
    )
    assert created.status_code == 201, created.text
    assert created.json()["matching_endpoint_count"] == 1
    assert created.json()["script_eligible_endpoint_count"] == 1
    assert "sensor_ids" not in created.json()


def test_smart_group_include_exclude_and_cross_platform_membership():
    client = TestClient(app)
    register_tenant_admin(client, "group-override-admin", "group-override-password")
    windows_id, _ = enroll_endpoint(
        client,
        "windows",
        "target-windows",
        device_class="laptop",
        os_version="10.0.26100",
    )
    excluded_windows_id, _ = enroll_endpoint(
        client,
        "windows",
        "excluded-windows",
        device_class="laptop",
        os_version="10.0.19045",
    )
    mac_id, _ = enroll_endpoint(
        client,
        "macos",
        "target-macos",
        device_class="laptop",
        os_version="15.6.1",
        agent_version="0.1.11",
    )
    android_id, _ = enroll_endpoint(
        client,
        "android",
        "target-android",
        device_class="phone",
        os_version="15",
        agent_version="0.1.2",
    )

    response = client.post(
        "/api/v1/smart-groups",
        json={
            "name": "Selected devices",
            "criteria": {
                "platforms": ["windows", "macos", "android"],
                "endpoint_ids": [windows_id, mac_id, android_id],
                "excluded_endpoint_ids": [excluded_windows_id],
            },
        },
    )
    assert response.status_code == 201, response.text
    assert response.json()["matching_endpoint_count"] == 3
    assert response.json()["script_eligible_endpoint_count"] == 2
    assert {item["id"] for item in response.json()["matching_endpoints"]} == {
        windows_id,
        mac_id,
        android_id,
    }


def test_smart_groups_reject_bad_versions_cross_tenant_targets_and_sensor_writes():
    client = TestClient(app)
    register_tenant_admin(client, "group-scope-admin", "group-scope-password")
    other_client = TestClient(app)
    register_tenant_admin(other_client, "group-other-admin", "group-other-password")
    other_endpoint_id, _ = enroll_endpoint(
        other_client,
        "windows",
        "other-workspace",
        device_class="laptop",
        os_version="10.0.26100",
    )

    bad_version = client.post(
        "/api/v1/smart-groups/preview",
        json={
            "criteria": {
                "platforms": ["windows"],
                "os_version": "Windows 11",
                "os_version_operator": "gte",
            }
        },
    )
    assert bad_version.status_code == 422

    cross_tenant = client.post(
        "/api/v1/smart-groups",
        json={
            "name": "Cross-tenant target",
            "criteria": {
                "platforms": ["windows"],
                "excluded_endpoint_ids": [other_endpoint_id],
            },
        },
    )
    assert cross_tenant.status_code == 422

    retired_sensor_write = client.post(
        "/api/v1/smart-groups",
        json={
            "name": "Sensor group",
            "criteria": {"platforms": ["windows"]},
            "sensor_ids": ["os_version"],
        },
    )
    assert retired_sensor_write.status_code == 422
    assert client.get("/api/v1/smart-groups/catalog").status_code == 405
    assert client.get("/api/v1/smart-groups").json() == []
