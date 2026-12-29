from uuid import uuid4

from fastapi.testclient import TestClient

from app.api import smtp_settings as smtp_settings_api
from app.core.config import settings
from app.core.database import SessionLocal
from app.main import app
from app.models.smtp_configuration import SmtpConfiguration
from app.models.user import User
from app.services.smtp_configuration import resolve_smtp_configuration
from conftest import api_login, register_standard_user, register_tenant_admin


def _smtp_payload(**overrides):
    payload = {
        "smtp_host": "smtp.tenant.example.test",
        "smtp_port": 587,
        "smtp_username": "tenant-mailer",
        "smtp_password": "tenant-secret",
        "smtp_from_email": "notifications@example.test",
        "smtp_from_name": "Home workspace",
        "smtp_use_starttls": True,
        "smtp_use_ssl": False,
    }
    return {**payload, **overrides}


def _registered_tenant_admin():
    client = TestClient(app)
    username = f"smtp-admin-{uuid4().hex[:8]}"
    register_tenant_admin(client, username, "smtp-admin-password", "SMTP Workspace")
    user = client.get("/api/v1/auth/me").json()
    return client, user


def test_tenant_smtp_password_is_encrypted_and_never_returned():
    client, user = _registered_tenant_admin()

    saved = client.put("/api/v1/admin/smtp-settings", json=_smtp_payload())

    assert saved.status_code == 200, saved.text
    assert saved.json()["scope"] == "tenant"
    assert saved.json()["effective_source"] == "tenant"
    assert saved.json()["smtp_host"] == "smtp.tenant.example.test"
    assert "smtp_password" not in saved.json()
    assert "smtp_password_encrypted" not in saved.json()
    with SessionLocal() as db:
        row = db.get(SmtpConfiguration, f"tenant:{user['tenant_id']}")
        assert row is not None
        assert row.smtp_password_encrypted != "tenant-secret"
        assert resolve_smtp_configuration(db, user["tenant_id"]).password.get_secret_value() == "tenant-secret"


def test_blank_password_keeps_the_saved_password_and_delete_restores_fallback():
    client, user = _registered_tenant_admin()
    first = client.put("/api/v1/admin/smtp-settings", json=_smtp_payload())
    assert first.status_code == 200, first.text
    with SessionLocal() as db:
        original_encrypted_password = db.get(
            SmtpConfiguration,
            f"tenant:{user['tenant_id']}",
        ).smtp_password_encrypted

    updated = client.put(
        "/api/v1/admin/smtp-settings",
        json=_smtp_payload(smtp_host="smtp.updated.example.test", smtp_password=""),
    )
    assert updated.status_code == 200, updated.text
    with SessionLocal() as db:
        row = db.get(SmtpConfiguration, f"tenant:{user['tenant_id']}")
        assert row.smtp_password_encrypted == original_encrypted_password

    removed = client.delete("/api/v1/admin/smtp-settings")
    assert removed.status_code == 204
    restored = client.get("/api/v1/admin/smtp-settings")
    assert restored.status_code == 200
    assert restored.json()["configuration_saved"] is False
    assert restored.json()["effective_source"] == "environment"


def test_tenant_settings_are_isolated_and_cannot_set_an_arbitrary_tenant():
    first_client, first_user = _registered_tenant_admin()
    second_client, second_user = _registered_tenant_admin()

    saved = first_client.put(
        "/api/v1/admin/smtp-settings",
        json=_smtp_payload(tenant_id=second_user["tenant_id"]),
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["scope"] == "tenant"

    second_settings = second_client.get("/api/v1/admin/smtp-settings")
    assert second_settings.status_code == 200
    assert second_settings.json()["scope"] == "tenant"
    assert second_settings.json()["configuration_saved"] is False
    assert second_settings.json()["smtp_host"] == ""
    with SessionLocal() as db:
        assert db.get(SmtpConfiguration, f"tenant:{first_user['tenant_id']}") is not None
        assert db.get(SmtpConfiguration, f"tenant:{second_user['tenant_id']}") is None


def test_super_admin_global_settings_are_fallback_and_tenant_overrides_take_priority():
    super_admin = TestClient(app)
    api_login(super_admin, settings.admin_username, settings.admin_password)
    global_settings = super_admin.put(
        "/api/v1/admin/smtp-settings",
        json=_smtp_payload(
            smtp_host="smtp.global.example.test",
            smtp_username="global-mailer",
            smtp_password="global-secret",
            smtp_from_email="global@example.test",
            smtp_from_name="ChargePilot",
        ),
    )
    assert global_settings.status_code == 200, global_settings.text
    assert global_settings.json()["scope"] == "global"
    assert global_settings.json()["effective_source"] == "global"
    assert "smtp_password" not in global_settings.json()

    tenant_client, tenant_user = _registered_tenant_admin()
    inherited = tenant_client.get("/api/v1/admin/smtp-settings")
    assert inherited.status_code == 200
    assert inherited.json()["effective_source"] == "global"
    assert inherited.json()["smtp_host"] == ""

    tenant_override = tenant_client.put(
        "/api/v1/admin/smtp-settings",
        json=_smtp_payload(),
    )
    assert tenant_override.status_code == 200, tenant_override.text
    assert tenant_override.json()["effective_source"] == "tenant"
    with SessionLocal() as db:
        assert resolve_smtp_configuration(db, tenant_user["tenant_id"]).host == "smtp.tenant.example.test"
        assert resolve_smtp_configuration(db, None).host == "smtp.global.example.test"


def test_test_email_is_sent_only_to_the_verified_signed_in_address(monkeypatch):
    client, user = _registered_tenant_admin()
    saved = client.put("/api/v1/admin/smtp-settings", json=_smtp_payload())
    assert saved.status_code == 200, saved.text
    sent = {}

    def capture_test_email(**kwargs):
        sent.update(kwargs)

    monkeypatch.setattr(smtp_settings_api, "send_smtp_test_email", capture_test_email)
    response = client.post("/api/v1/admin/smtp-settings/test")

    assert response.status_code == 202
    assert sent["recipient"] == user["email"]
    assert sent["username"] == user["username"]
    assert sent["smtp"].source == "tenant"
    assert sent["smtp"].host == "smtp.tenant.example.test"
    assert response.headers["Cache-Control"] == "private, no-store"


def test_test_email_requires_a_verified_account_email(monkeypatch):
    client, user = _registered_tenant_admin()
    sent = []
    monkeypatch.setattr(
        smtp_settings_api,
        "send_smtp_test_email",
        lambda **kwargs: sent.append(kwargs),
    )
    with SessionLocal() as db:
        db.query(User).filter_by(id=user["id"]).update({"email_verified": False})
        db.commit()

    response = client.post("/api/v1/admin/smtp-settings/test")

    assert response.status_code == 422
    assert sent == []


def test_non_admin_cannot_read_smtp_settings():
    client = TestClient(app)
    username = f"smtp-standard-{uuid4().hex[:8]}"
    register_standard_user(client, username, "smtp-standard-password")

    response = client.get("/api/v1/admin/smtp-settings")

    assert response.status_code == 403
