from email.message import EmailMessage

from pydantic import SecretStr

from app.services import support_email
from app.services.smtp_configuration import SmtpTransport


SMTP = SmtpTransport(
    host="smtp.example.test",
    port=587,
    username="mailer@example.test",
    password=SecretStr("secret-password"),
    from_email="mailer@example.test",
    from_name="Test ChargePilot",
    use_starttls=True,
    use_ssl=False,
    source="tenant",
)


def test_build_verification_url_encodes_token():
    url = support_email.build_verification_url("https://app.example.test/", "token+with/slash")

    assert url == "https://app.example.test/verify-email?token=token%2Bwith%2Fslash"


def test_send_verification_email_uses_starttls_and_configured_sender(monkeypatch):
    calls = []

    class FakeSMTP:
        def __init__(self, host, port, timeout):
            calls.append(("connect", host, port, timeout))

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return None

        def ehlo(self):
            calls.append(("ehlo",))

        def starttls(self):
            calls.append(("starttls",))

        def login(self, username, password):
            calls.append(("login", username, password))

        def send_message(self, message: EmailMessage):
            calls.append(("send", message))

    monkeypatch.setattr(support_email.smtplib, "SMTP", FakeSMTP)

    support_email.send_verification_email(
        smtp=SMTP,
        recipient="new-user@example.test",
        username="new-user",
        verification_url="https://app.example.test/verify-email?token=secret-token",
    )

    assert calls[:3] == [
        ("connect", "smtp.example.test", 587, 10),
        ("ehlo",),
        ("starttls",),
    ]
    assert calls[3] == ("ehlo",)
    assert calls[4] == ("login", "mailer@example.test", "secret-password")
    sent_message = calls[5][1]
    assert sent_message["From"] == "Test ChargePilot <mailer@example.test>"
    assert sent_message["To"] == "new-user@example.test"
    assert "https://app.example.test/verify-email?token=secret-token" in sent_message.get_content()


def test_send_support_email_uses_fixed_recipient_and_reply_to(monkeypatch):
    sent = []

    class FakeSMTP:
        def __init__(self, *_args, **_kwargs):
            return None

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return None

        def ehlo(self):
            return None

        def starttls(self):
            return None

        def login(self, *_args):
            return None

        def send_message(self, message):
            sent.append(message)

    monkeypatch.setattr(support_email.smtplib, "SMTP", FakeSMTP)

    support_email.send_support_email(
        smtp=SMTP,
        recipient="support@example.test",
        reply_email="person@example.test",
        subject="Setup question",
        body="I need help configuring a device.",
        username="person",
        tenant_name="Home lab",
    )

    assert len(sent) == 1
    assert sent[0]["To"] == "support@example.test"
    assert sent[0]["Reply-To"] == "person@example.test"
    assert sent[0]["Subject"] == "[ChargePilot Support] Setup question"
    content = sent[0].get_content()
    assert "Support request from person" in content
    assert "Tenant: Home lab" in content
    assert "I need help configuring a device." in content