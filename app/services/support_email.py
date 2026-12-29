import logging
import smtplib
from email.message import EmailMessage
from urllib.parse import urlencode

from app.services.smtp_configuration import SmtpTransport


logger = logging.getLogger("chargepilot.email")


def build_verification_url(frontend_url: str, token: str) -> str:
    return f"{frontend_url.rstrip('/')}/verify-email?{urlencode({'token': token})}"


def build_account_invitation_url(frontend_url: str, token: str) -> str:
    return f"{frontend_url.rstrip('/')}/accept-invitation?{urlencode({'code': token})}"


def send_verification_email(
    *,
    smtp: SmtpTransport,
    recipient: str,
    username: str,
    verification_url: str,
) -> None:
    message = EmailMessage()
    message["Subject"] = "Verify your ChargePilot account"
    message["From"] = f"{smtp.from_name} <{smtp.from_email}>"
    message["To"] = recipient
    message.set_content(
        f"Hello {username},\n\n"
        "Verify your ChargePilot account by opening this link:\n"
        f"{verification_url}\n\n"
        "This link expires in 30 minutes. If you did not request this account, "
        "you can ignore this email."
    )
    _send_message(message, smtp)


def send_account_invitation_email(
    *,
    smtp: SmtpTransport,
    recipient: str,
    username: str,
    role: str,
    tenant_name: str,
    setup_code: str,
    invitation_url: str,
    expires_at: str,
) -> None:
    message = EmailMessage()
    message["Subject"] = "Your ChargePilot account invitation"
    message["From"] = f"{smtp.from_name} <{smtp.from_email}>"
    message["To"] = recipient
    message.set_content(
        f"Hello {username},\n\n"
        f"You have been invited to {tenant_name} as {role.replace('_', ' ')}.\n\n"
        f"Username: {username}\n"
        f"One-time setup code: {setup_code}\n\n"
        "Open this link to set your password and activate your account:\n"
        f"{invitation_url}\n\n"
        f"This invitation expires on {expires_at}. The setup code can only be used once.\n"
        "If you were not expecting this invitation, you can ignore this email."
    )
    _send_message(message, smtp)


def send_support_email(
    *,
    smtp: SmtpTransport,
    recipient: str,
    reply_email: str,
    subject: str,
    body: str,
    username: str,
    tenant_name: str | None,
) -> None:
    message = EmailMessage()
    message["Subject"] = f"[ChargePilot Support] {subject}"
    message["From"] = f"{smtp.from_name} <{smtp.from_email}>"
    message["To"] = recipient
    message["Reply-To"] = reply_email
    message.set_content(
        f"Support request from {username}\n"
        f"Tenant: {tenant_name or 'System'}\n"
        f"Reply to: {reply_email}\n\n"
        f"{body}"
    )
    _send_message(message, smtp)


def send_smtp_test_email(*, smtp: SmtpTransport, recipient: str, username: str) -> None:
    message = EmailMessage()
    message["Subject"] = "ChargePilot SMTP test"
    message["From"] = f"{smtp.from_name} <{smtp.from_email}>"
    message["To"] = recipient
    message.set_content(
        f"Hello {username},\n\n"
        "This test confirms that ChargePilot can send email using the configured SMTP settings."
    )
    _send_message(message, smtp)


def _send_message(message: EmailMessage, smtp: SmtpTransport) -> None:
    try:
        smtp_class = smtplib.SMTP_SSL if smtp.use_ssl else smtplib.SMTP
        with smtp_class(smtp.host, smtp.port, timeout=10) as client:
            if smtp.use_starttls and not smtp.use_ssl:
                client.ehlo()
                client.starttls()
                client.ehlo()
            client.login(
                smtp.username,
                smtp.password.get_secret_value(),
            )
            client.send_message(message)
    except (OSError, smtplib.SMTPException):
        logger.exception("Could not deliver email through configured SMTP.")
        raise