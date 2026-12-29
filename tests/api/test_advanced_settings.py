from uuid import uuid4

from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.api import auth as auth_api
from app.core.config import settings
from app.core.database import SessionLocal
from app.main import app
from app.models.system_setting import SystemSetting
from app.api.auth import verify_registration_challenge as production_verify_registration_challenge
from conftest import api_login, register_tenant_admin


def _super_admin_client() -> TestClient:
    client = TestClient(app)
    api_login(client, settings.admin_username, settings.admin_password)
    return client


def test_super_admin_turnstile_keys_are_encrypted_and_public_config_hides_secret(monkeypatch):
    monkeypatch.setattr(settings, "turnstile_site_key", "")
    monkeypatch.setattr(settings, "turnstile_secret_key", SecretStr(""))
    client = _super_admin_client()

    saved = client.put(
        "/api/v1/admin/advanced-settings/turnstile",
        json={"site_key": "public-site-key", "secret_key": "private-secret-key"},
    )

    assert saved.status_code == 200, saved.text
    assert saved.json()["turnstile"] == {
        "configuration_saved": True,
        "configured": True,
        "secret_configured": True,
        "site_key": "public-site-key",
        "source": "database",
    }
    assert "private-secret-key" not in saved.text
    with SessionLocal() as db:
        encrypted = db.get(SystemSetting, "turnstile_secret_key_encrypted")
        assert encrypted is not None
        assert encrypted.value != "private-secret-key"

    public_config = client.get("/api/v1/auth/config")
    assert public_config.status_code == 200
    assert public_config.json() == {
        "turnstile_enabled": True,
        "turnstile_site_key": "public-site-key",
    }
    assert "private-secret-key" not in public_config.text
    assert public_config.headers["Cache-Control"] == "no-store"


def test_registration_uses_saved_turnstile_secret(monkeypatch):
    monkeypatch.setattr(settings, "turnstile_site_key", "")
    monkeypatch.setattr(settings, "turnstile_secret_key", SecretStr(""))
    client = _super_admin_client()
    saved = client.put(
        "/api/v1/admin/advanced-settings/turnstile",
        json={"site_key": "database-site-key", "secret_key": "database-secret-key"},
    )
    assert saved.status_code == 200, saved.text
    observed: dict[str, object] = {}
    monkeypatch.setattr(auth_api, "verify_registration_challenge", production_verify_registration_challenge)

    class FakeResponse:
        def raise_for_status(self):
            return None

        def json(self):
            return {
                "success": True,
                "hostname": "app.example.test",
                "action": "registration",
            }

    class FakeAsyncClient:
        def __init__(self, timeout):
            assert timeout == 5.0

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def post(self, url, data):
            observed["url"] = url
            observed["data"] = data
            return FakeResponse()

    monkeypatch.setattr(auth_api.httpx, "AsyncClient", FakeAsyncClient)
    signup = TestClient(app).post(
        "/api/v1/auth/register",
        json={
            "account_type": "tenant",
            "username": f"turnstile-admin-{uuid4().hex[:8]}",
            "password": "turnstile-registration-password",
            "email": f"turnstile-{uuid4().hex[:8]}@example.test",
            "turnstile_token": "single-use-test-token",
            "tenant_name": "Turnstile Workspace",
        },
    )

    assert signup.status_code == 202, signup.text
    assert observed == {
        "url": auth_api.TURNSTILE_SITEVERIFY_URL,
        "data": {"secret": "database-secret-key", "response": "single-use-test-token"},
    }


def test_turnstile_secret_is_required_when_site_key_changes():
    client = _super_admin_client()
    saved = client.put(
        "/api/v1/admin/advanced-settings/turnstile",
        json={"site_key": "first-site-key", "secret_key": "first-secret-key"},
    )
    assert saved.status_code == 200, saved.text

    changed = client.put(
        "/api/v1/admin/advanced-settings/turnstile",
        json={"site_key": "second-site-key"},
    )

    assert changed.status_code == 422
    assert "secret key" in changed.json()["detail"].casefold()
    assert client.get("/api/v1/auth/config").json()["turnstile_site_key"] == "first-site-key"


def test_removing_saved_turnstile_keys_restores_environment_fallback(monkeypatch):
    monkeypatch.setattr(settings, "turnstile_site_key", "deployment-site-key")
    monkeypatch.setattr(settings, "turnstile_secret_key", SecretStr("deployment-secret-key"))
    client = _super_admin_client()
    saved = client.put(
        "/api/v1/admin/advanced-settings/turnstile",
        json={"site_key": "database-site-key", "secret_key": "database-secret-key"},
    )
    assert saved.status_code == 200, saved.text

    removed = client.delete("/api/v1/admin/advanced-settings/turnstile")

    assert removed.status_code == 204
    assert client.get("/api/v1/auth/config").json() == {
        "turnstile_enabled": True,
        "turnstile_site_key": "deployment-site-key",
    }


def test_advanced_settings_are_super_admin_only():
    client = TestClient(app)
    username = f"settings-admin-{uuid4().hex[:8]}"
    register_tenant_admin(client, username, "settings-admin-password")

    assert client.get("/api/v1/admin/advanced-settings").status_code == 403
    assert client.put(
        "/api/v1/admin/advanced-settings/support-recipient",
        json={"support_recipient": "support@example.test"},
    ).status_code == 403
    assert _super_admin_client().get("/api/v1/admin/advanced-settings").status_code == 200
    assert client.put(
        "/api/v1/admin/advanced-settings/turnstile",
        json={"site_key": "site-key", "secret_key": "secret-key"},
    ).status_code == 403


def test_support_inbox_is_editable_and_used_for_support_delivery(monkeypatch):
    client = _super_admin_client()
    sent: dict[str, object] = {}

    def capture_support_email(**kwargs):
        sent.update(kwargs)

    from app.api import support as support_api

    monkeypatch.setattr(support_api, "send_support_email", capture_support_email)
    saved = client.put(
        "/api/v1/admin/advanced-settings/support-recipient",
        json={"support_recipient": "  help@example.test "},
    )

    assert saved.status_code == 200, saved.text
    assert saved.json()["support_recipient"] == "help@example.test"
    assert saved.json()["support_recipient_source"] == "database"
    assert client.get("/api/v1/support/config").json()["recipient"] == "help@example.test"

    sent_response = client.post(
        "/api/v1/support/email",
        json={
            "reply_email": "operator@example.test",
            "subject": "Deployment question",
            "body": "Please review the current deployment settings.",
        },
    )

    assert sent_response.status_code == 202, sent_response.text
    assert sent["recipient"] == "help@example.test"

    removed = client.delete("/api/v1/admin/advanced-settings/support-recipient")
    assert removed.status_code == 204
    assert client.get("/api/v1/support/config").json()["recipient"] == settings.support_recipient
