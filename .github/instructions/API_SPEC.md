# API Specification

## 1. Base URL and routing

The app is mounted under the FastAPI prefix configured in `app/core/config.py`:

```text
/api/v1
```

The root app is served by `app.main` and the main routes are registered as:

- `/health`
- `/ready`
- `/api/v1/telemetry`
- `/api/v1/endpoints`
- `/api/v1/devices`
- `/api/v1/connectors`
- `/api/v1/mappings`
- `/api/v1/events`
- `/api/v1/auth/config`
- `/api/v1/tenant/branding`
- `/api/v1/admin/smtp-settings`
- `/api/v1/admin/advanced-settings`
- `/api/v1/smart-groups`
- `/api/v1/endpoint-sensors` (legacy fixed-sensor agent compatibility)
- `/api/v1/script-tasks`
- `/api/v1/sensor-scripts`

## 2. Authentication model

Telemetry ingestion requires a bearer token in the `Authorization` header.

Example:

```http
Authorization: Bearer <YOUR_AGENT_TOKEN>
```

The validation logic lives in `app/services/endpoint_service.py`. It accepts a tenant's configured agent token or the system-wide global token, which is generated randomly when the database is first initialized. Tenant tokens register and update endpoints for that tenant. The global token is for unassigned endpoints; use the tenant-specific token after assigning an endpoint to a tenant.

Browser authentication uses session cookies set by JSON requests to
`POST /api/v1/auth/login` and `POST /api/v1/auth/register`. The React frontend
is the only browser UI for the authenticated ChargePilot console; the separate
Next.js/Strapi documentation site does not provide product operations. Legacy
page GETs redirect to the configured frontend.
Both public signup modes require a Cloudflare Turnstile token, verified
server-side against the configured frontend hostname and the `registration`
action. `GET /api/v1/auth/config` supplies only the public site key to the
registration UI. A Super Admin can save the site/secret pair in Advanced
settings; database settings take precedence over deployment environment
values. The secret is encrypted using the existing application key and is
never returned. Signup fails closed unless a complete key pair and frontend
hostname are configured.
Standard-user signup also requires a valid one-time tenant invite. Browser
mutations reject a supplied `Origin` that does not exactly match the configured
frontend origin. New accounts require a unique email address and effective
SMTP delivery from saved global settings or deployment configuration. Signup
creates a pending account and returns HTTP 202; the user must verify a
single-use, 30-minute email token before login is allowed.
`POST /api/v1/auth/verify-email` activates the account and starts a session.
`POST /api/v1/auth/resend-verification` requires another Turnstile challenge
and returns a generic response to avoid disclosing account existence.
Existing accounts and accounts created by administrators remain verified.
Signed-in users can contact the configured support inbox using
`GET /api/v1/support/config` and `POST /api/v1/support/email`. The recipient is
server-configured or set by a Super Admin in Advanced settings; requests cannot
select arbitrary recipients. Email delivery
uses the recipient's tenant SMTP override, then saved global SMTP, then
deployment environment SMTP. Tenant administrators can manage only their own
workspace settings; only Super Admins can manage global settings. SMTP
passwords are encrypted using the existing application encryption key and are
never returned by the API. Tenant administrators, managers, and Super Admins
can invite managed roles by email. The single-use setup code is stored hashed;
the invited person sets a password before the account is created.

### 2.0 POST /api/v1/auth/login

Accepts JSON `{ "username": "...", "password": "..." }`, verifies the account,
sets the session cookie, and returns the signed-in user. Invalid credentials
return HTTP 401. Pending email verification returns HTTP 403.

### 2.0.1 POST /api/v1/auth/register

Tenant creation request:

```json
{"account_type":"tenant","username":"owner","password":"a-long-password","email":"owner@example.com","tenant_name":"Operations","turnstile_token":"one-time-provider-token"}
```

Creates a tenant and its first tenant-admin account, sends a verification
email, and returns HTTP 202 with `{"message":"Check your email for a link to
verify your account."}`. It does not establish a session until the email is
verified. Global or deployment SMTP and `CHARGEPILOT_FRONTEND_URL` must be
configured.
Standard-user request:

```json
{"account_type":"standard","username":"operator","password":"a-long-password","email":"operator@example.com","invite_code":"one-time-code","turnstile_token":"one-time-provider-token"}
```

Standard registration requires a tenant admin/manager generated code. The
database stores only its hash; the invite is consumed in the account-creation
transaction, can be used once, and expires after seven days. The raw code is
returned only when created.

### 2.0.2 POST /api/v1/auth/verify-email

Accepts `{"token":"..."}` from the verification email. Valid, unused tokens
expire after 30 minutes. Success marks the user email verified and establishes
the browser session. Expired, invalid, or replayed tokens return HTTP 422.

### 2.0.3 POST /api/v1/auth/resend-verification

Accepts `{"email":"...","turnstile_token":"..."}`. A new token invalidates any
prior pending verification link. The endpoint returns HTTP 202 with the same
generic message whether an unverified account exists or not.

### 2.0.4 Account invitation activation

- `POST /api/v1/auth/invitation-details` accepts `{"code":"..."}` and returns
  the invited username, email, role, workspace, and expiry for a valid,
  unused invitation. Responses are not cacheable.
- `POST /api/v1/auth/accept-invitation` accepts the same setup code and a
  password of at least 12 characters. It atomically consumes the invitation,
  creates the verified account, and establishes its session. A code cannot be
  reused.

### 2.0.4 Support contact

`GET /api/v1/support/config` reports whether SMTP is configured and which
support inbox receives messages. A saved Super Admin support inbox takes
precedence over `CHARGEPILOT_SUPPORT_RECIPIENT` (default
`chargepilot.support@endusercompute.in`). `POST /api/v1/support/email` accepts
`{"reply_email":"user@example.com","subject":"Help","body":"..."}` and sends
the message to that effective inbox. It requires an authenticated
session, uses the reply address only as `Reply-To`, limits the subject to one
line and the body to 5,000 characters, and returns HTTP 202 after SMTP accepts
the message.

### 2.0.5 SMTP settings

`GET /api/v1/admin/smtp-settings` returns the signed-in administrator's own
settings and effective source (`tenant`, `global`, `environment`, or `none`).
Tenant administrators see only whether a global or environment fallback is
active; global SMTP connection details are not exposed to tenants. Only a
Super Admin can view or update the global configuration.

`PUT /api/v1/admin/smtp-settings` saves `smtp_host`, `smtp_port`,
`smtp_username`, `smtp_password`, `smtp_from_email`, `smtp_from_name`,
`smtp_use_starttls`, and `smtp_use_ssl`. A blank password preserves an existing
password; the response never includes plaintext or ciphertext. Tenant admins
cannot choose a tenant ID: their authenticated tenant determines the scope.
`DELETE` removes the current scope's saved settings and restores fallback
resolution. `POST /api/v1/admin/smtp-settings/test` sends a message only to the
authenticated administrator's verified email address.

Tenant settings take precedence for tenant-scoped verification, invitations,
and support email. Otherwise, saved global settings apply, followed by
`CHARGEPILOT_SMTP_*` environment settings. Public tenant signup occurs before
an administrator can save a tenant override, so it requires global or
environment SMTP. Changing the application encryption key makes stored SMTP
passwords unreadable; preserve the existing key.

### 2.0.6 Advanced system settings

Only a Super Admin can call these endpoints. `GET
/api/v1/admin/advanced-settings` returns the effective Turnstile public site
key, configured/source indicators, and effective support inbox. It never
returns the Turnstile secret. Responses are not cacheable.

- `PUT /api/v1/admin/advanced-settings/turnstile` accepts
  `{"site_key":"public-key","secret_key":"private-key"}`. A blank or omitted
  secret preserves the saved secret only when the site key is unchanged.
  Creating a configuration or changing the site key requires the matching
  secret. The secret is encrypted at rest with `CHARGEPILOT_ENCRYPTION_KEY`.
- `DELETE /api/v1/admin/advanced-settings/turnstile` removes the saved pair and
  restores the deployment environment fallback, if present.
- `PUT /api/v1/admin/advanced-settings/support-recipient` accepts
  `{"support_recipient":"help@example.com"}`. `DELETE` on the same path removes
  the saved inbox and restores `CHARGEPILOT_SUPPORT_RECIPIENT`.
- `GET /api/v1/auth/config` is public and returns only
  `turnstile_enabled` and `turnstile_site_key`; it exposes no secret.

The browser obtains the public key from the API, not the frontend container's
runtime configuration. Turnstile validation remains server-side and checks the
configured frontend hostname and fixed `registration` action.

### 2.1 PUT /api/v1/auth/password

Changes the authenticated user's password. The current password must match,
and the new password must be at least 12 characters and no more than 72 UTF-8
bytes.

Request:

```json
{
  "current_password": "current-password",
  "new_password": "a-new-password-with-12-characters"
}
```

The endpoint returns `{"message": "Password changed."}`. The signed-in
session remains active.

### 2.2 PUT /api/v1/auth/profile

Saves the authenticated user's display time zone. `timezone` must be a valid
IANA time-zone identifier (for example, `Asia/Kolkata` or `UTC`). The React
account page presents supported IANA zones in a region-grouped dropdown.

Request:

```json
{"timezone":"Asia/Kolkata"}
```

The response is `{"message":"Time zone saved.","timezone":"Asia/Kolkata"}`.

### 2.3 POST /api/v1/auth/logout

Clears the authenticated browser session and returns `{"status":"logged_out"}`.
React navigation then moves to the frontend login route without navigating the
browser to an API-host page.

### 2.4 GET /api/v1/admin/users

Lists user accounts visible to the signed-in Super Admin, tenant admin, or
tenant manager. Passwords and password hashes are never returned. Tenant admins
and managers see only users in their tenant.

### 2.5 GET /api/v1/admin/tenants

Lists tenants for Super Admin workflows. The response includes each tenant's
agent token, matching the existing Super Admin tenant-management screen. The
response is marked `private, no-store`.

### 2.6 Tenant invitations and administration

- `POST /api/v1/admin/account-invitations` accepts an email, username, role,
  and (for Super Admin) tenant. It sends the recipient a seven-day, one-time
  setup code and a link to choose a password. Email and a public frontend
  origin must be configured; raw codes are never returned by the API.
- `GET /api/v1/admin/account-invitations` lists invitation identity, status,
  and expiry within the caller's tenant scope.
- `DELETE /api/v1/admin/account-invitations/{invitation_id}` removes the
  invitation record, whether pending, expired, revoked, or accepted. Deleting
  an accepted invitation does not delete the account. Sending a replacement
  for the same username or email invalidates its earlier active invitation.
- `POST /api/v1/admin/invites` creates a seven-day, single-use tenant invite.
  Tenant admins/managers can issue codes for their tenant; Super Admins must
  select the tenant. The raw code is returned once for legacy self-registration
  compatibility; the React People & Invites workflow uses account invitations.
- `GET /api/v1/admin/invites` lists status and expiry without code values.
- `DELETE /api/v1/admin/invites/{invite_id}` revokes an unused invite.
- `POST /api/v1/admin/users`, `PATCH /api/v1/admin/users/{user_id}`, and
  `DELETE /api/v1/admin/users/{user_id}` provide scoped account management
  while retaining at least one tenant administrator. Direct account creation
  remains available to existing integrations; the React UI uses emailed
  invitations instead.
- `POST /api/v1/admin/tenants` creates a tenant; `DELETE
  /api/v1/admin/tenants/{tenant_id}` removes its tenant-scoped records.
- Tenant telemetry credentials can be rotated with
  `POST /api/v1/admin/tenants/{tenant_id}/rotate-agent-token` (Super Admin) or
  `PUT /api/v1/admin/tenant-agent-token` (tenant admin/manager).
- `PUT /api/v1/admin/global-agent-token` saves or regenerates the Super Admin
  global endpoint token.

### 2.7 GET /api/v1/agent/setup

Returns the authenticated user's agent install command and token for the React
setup page. Requires an assigned tenant, except for the Super Admin. A Super
Admin may pass `tenant_id` to select a workspace. The response contains only
the generated one-line PowerShell bootstrap command and whether the user is a
Super Admin; it does not expose tenant or global agent credentials. The
bootstrap downloads the self-contained Windows service executable over HTTPS
and opens its elevated setup UI; the enrollment token is entered in that UI,
not on the command line. The API response is marked `private, no-store`.
The generated Windows command passes the public API origin to its installer,
which uses that origin both to download the executable and initialize the
setup UI. This supports self-hosted deployments when `CHARGEPILOT_API_URL` is
configured; when unset, the request's public origin is used. The origin is not
a credential and is not a device label. Native agent device names continue to
be derived from non-serial platform metadata. Enrollment uses the
server-generated high-entropy token.

### 2.8 GET /api/v1/agent/releases/latest

Returns the latest `agents-v*` release tag and supported `.exe`, `.dmg`,
`.ipa`, and `.apk` asset names and ChargePilot API URLs. It is public so native
agents can check for updates without a GitHub account. When the GitHub
repository is private, the API fetches release metadata using
`CHARGEPILOT_AGENT_RELEASE_GITHUB_TOKEN`, a fine-grained token scoped to this
repository with Contents: read permission. Store it only in the API runtime
secret. The response is cached publicly for five minutes and contains only
installable binaries, never source archives or direct GitHub URLs.

`GET /agent/releases/latest/download/{asset_name}` streams an allow-listed
binary from the latest `agents-v*` release through the API. The endpoint is
public, so it intentionally makes those binaries public; release source
archives are not returned. `GET /agent/ChargePilotAgent.exe` remains as a
compatibility route for the Windows installer. `GET /agent/install.ps1`
serves the installer script bundled in the API image.

GitHub network, status, invalid release metadata, and asset-download errors
return an explicit `502` response. Unsupported assets return `404`.
`GET /agent/download`, `/agent/macos/download`, `/agent/android/download`,
`/agent/ios/download`, and `/agent/BatteryAgent.ps1` return `410 Gone` because
they previously exposed source archives or legacy source code.

The **Set up a device** page lists the current Windows EXE, Android APK, macOS
DMG, and iOS IPA from this API. Tagged releases publish those binaries whether
or not signing secrets are configured. Each release includes
`agent-release-manifest.json` and notes identifying each platform as signed
or unsigned. The iOS signed option is ad-hoc provisioned for included devices,
not an App Store release. Partially configured signing-secret groups or
signature verification failures stop the release workflow.

`GET /connectors/ChargePilotConnector.exe` streams the allow-listed
self-contained Windows connector executable from the newest
`connector-sha-<commit>` GitHub Release. It is public and makes the binary
public; for a private repository the API reads release metadata and the asset
using `CHARGEPILOT_AGENT_RELEASE_GITHUB_TOKEN`, which remains server-side.
`GET /connectors/download` and `GET /connectors/install.sh` continue to return
`410 Gone`; connector source archives and the source-based Python installer
are not distributed. Linux deployments use the published Docker Hub image.
The Windows executable installs the connector as a Windows service and
prompts for the one-time enrollment code instead of accepting it in command
arguments.

## 3. Endpoint reference

### 3.1 GET /health

Returns app health status.

Response:

```json
{"status": "ok"}
```

### 3.2 GET /ready

Returns readiness only after a database connectivity query succeeds. If PostgreSQL is unavailable, the endpoint returns HTTP 503 with a database-unavailable detail.

Response:

```json
{"status": "ready"}
```

### 3.3 POST /api/v1/telemetry

Receives battery telemetry from Windows and enrolled platform agents. The API
commits the latest endpoint snapshot and a durable outbox event in one
PostgreSQL transaction; rule evaluation and switch commands happen
asynchronously in Kafka consumers.

This is not a generic IoT measurement-ingestion endpoint. The payload below
requires endpoint battery/charging fields, and the platform value identifies
an installed endpoint agent (`windows`, `macos`, `android`, or `ios`). IoT
meter readings currently use the separate Tuya meter flow documented in
`CLOUD_CONNECTOR_ARCHITECTURE.md`; other IoT telemetry providers are not
implemented. The proposed provider-neutral source and observation contract is
documented in that architecture reference and must not be treated as a live
API.

Request schema (`app/schemas/telemetry.py`):

```json
{
  "hardware_uuid": "4b4b2b91-6c32-4d5b-8a9f-2a73b8e94d11",
  "platform": "windows",
  "device_class": "laptop",
  "hostname": "LAPTOP-01",
  "ip_address": "192.168.1.20",
  "battery_percentage": 82,
  "charging": false,
  "ac_connected": true,
  "switch_state": null,
  "system_metrics": {
    "cpu_usage_percent": 12.5,
    "gpu_usage_percent": null,
    "memory_used_bytes": 4294967296,
    "memory_total_bytes": 17179869184,
    "disks": [
      {"name": "System", "used_bytes": 128849018880, "total_bytes": 256060514304}
    ]
  },
  "timestamp": "2026-10-19T11:00:00Z",
  "agent_version": "1.0.0"
}
```

Validation rules:

- `hardware_uuid`: required to create a new endpoint; normalized as a UUID and
  unique across the installation. Existing legacy endpoints may omit it while
  matching their previously registered hostname.
- `platform`: `windows`, `macos`, `android`, or `ios`; omitted values default
  to `windows` for the existing PowerShell agent.
- `installation_id`: required for enrolled platform credentials and must
  match the ID assigned during enrollment. It is not hardware identity.
- `device_class`: optional (`laptop`, `desktop`, `phone`, or `tablet`), with
  platform-compatible combinations only.
- `hostname`: 1-160 chars
- `ip_address`: optional; if supplied, 7-64 chars
- `battery_percentage`: integer in range 0-100
- `charging`: required boolean. A sample without a usable battery reading
  must not be sent.
- `ac_connected`: optional boolean; `null` represents unavailable/unknown
  rather than a synthetic false value.
- `system_metrics`: optional resource snapshot. CPU/GPU utilization is a
  percentage in the range 0–100; memory and disk capacities are byte counts;
  each disk has a platform-provided name and used/total capacity. Individual
  unsupported or unavailable metrics are `null` or omitted; clients must not
  report zero as a substitute for unknown. At most 16 disks are accepted.
- `timestamp`: valid datetime; samples older than seven days or more than five
  minutes in the future are rejected by default.
- `agent_version`: 1-50 chars

Success response:

```json
{
  "status": "accepted",
  "hostname": "LAPTOP-01",
  "hardware_uuid": "4b4b2b91-6c32-4d5b-8a9f-2a73b8e94d11",
  "platform": "windows",
  "battery_percentage": 82,
  "message": "Telemetry accepted for asynchronous automation processing.",
  "reporting_interval_seconds": 1800
}
```

Behavior:

- validates either the existing tenant/global Windows token or a revocable
  per-install credential issued by endpoint enrollment
- legacy shared tokens are accepted only for Windows reports; other platform
  sources must resolve to their enrolled endpoint and tenant
- rejects telemetry older than seven days and timestamps more than five
  minutes ahead; both limits are configurable
- atomically updates or creates the endpoint snapshot and `TelemetryOutbox`
  record; a successful response means this transaction committed
- stores each accepted sample in battery-reading history, including optional
  system metrics; historical metrics are retained for 30 days
- returns the tenant's configured reporting interval in seconds so agents
  that support dynamic scheduling can update their next-report cadence
- delayed telemetry can be retained in the outbox for diagnostics but cannot
  overwrite a newer endpoint snapshot or `last_seen_at`
- identifies an endpoint by `hardware_uuid`, while capturing the current
  hostname as telemetry metadata; a hostname change updates the existing
  hardware record rather than creating another endpoint. The administrator-set
  display label is stored separately and is not overwritten by telemetry.
- identifies enrolled installations by their opaque per-install credential;
  platform and installation ID in the request must match the server-side
  endpoint record
- links a legacy endpoint without a hardware UUID to its UUID on the first
  matching telemetry for that tenant and hostname; existing endpoint IDs,
  mappings, and history are preserved
- relays the event to the `chargepilot.telemetry.v1` Kafka topic using a
  tenant/endpoint ordering key
- new enrolled endpoints default to automation enabled on all four platforms.
  Workers independently check endpoint enablement, platform allow-list, and
  sample age before evaluating mappings. The effective freshness limit is at
  least the configured automation age (600 seconds by default) or twice the
  tenant reporting interval, whichever is larger, capped by the ingress-age
  limit.
- `switch_state` remains in the wire schema for agent compatibility and does
  not override backend rules
- creates a durable desired-state connector command for connector-assigned
  devices; local direct control remains available for unassigned local devices
- records processing outcomes and sends invalid/exhausted events to the
  `chargepilot.telemetry.dlq.v1` dead-letter topic

Processing is at-least-once. Consumers deduplicate by event ID; clients should
not infer that rule evaluation or device control completed from the HTTP
acceptance response. Monitor outbox age, Kafka consumer lag, dead-letter volume,
and command completion.

Legacy PowerShell telemetry includes `hardware_uuid` and continues to use the
existing tenant/global bearer-token flow. New Windows installs use
platform-independent enrollment and a per-install credential instead.
Kafka-specific service settings use the `CHARGEPILOT_` prefix.

Agents on all four platforms exchange a tenant-scoped enrollment token for a
per-install credential. The Windows service protects its saved credential
with machine-scoped DPAPI in a SYSTEM/Administrators-only ProgramData
directory; macOS and iOS store it in Keychain, and Android encrypts it using
Android Keystore. New Windows enrollments use an installation UUID
rather than a hardware UUID. Existing Windows agents using the legacy shared
token remain compatible during migration. Android has a debug APK build and
emulator smoke test; physical-device validation and a signed release remain
pending. iOS has an unsigned device IPA build and simulator smoke test;
physical-device validation and signed release publication remain pending.
Tagged releases can include unsigned or signed builds per platform; the release
manifest reports the status.
The iOS source exposes a Shortcuts action for fresh battery/charging reports,
but iOS may defer or skip its invocation. Automation defaults to all four
platforms and remains subject to the server-configured allow-list and freshness
policy.
Agents use a non-serial OS computer/model name as the initial label; mobile
agents avoid uploading a personal device name. A tenant admin, manager, or
Super Admin can customize the separate display label from the Endpoints page.

#### Endpoint enrollment and automation operations

- `POST /api/v1/admin/endpoint-enrollments` creates a tenant-scoped,
  high-entropy, platform-independent token valid for 24 hours. One token can
  enroll multiple devices until expiry or revocation. Tenant admins/managers
  are scoped to their tenant; Super Admins must select a tenant. Each creator
  may have at most five active tokens across workspaces; expired and revoked
  tokens do not count. Creation returns the raw token with
  `Cache-Control: private, no-store`.
- `GET /api/v1/admin/endpoint-enrollments` lists only the requesting admin's
  active, unexpired tokens in their authorized tenant scope, including
  workspace name, expiry, and usage metadata. Raw tokens and hashes are never
  returned by this list operation.
- `GET /api/v1/admin/endpoint-enrollments/{enrollment_id}/token` reveals an
  active token to its creator until expiry, with `Cache-Control: private,
  no-store`. It returns 404 for a token the admin cannot access or one that is
  expired/revoked. A pre-existing token without an encrypted reveal value
  returns 409; revoke it and create a replacement.
- `DELETE /api/v1/admin/endpoint-enrollments/{enrollment_id}` revokes an
  enrollment token, including after it has enrolled devices. Revocation stops
  future exchanges and releases one active-token slot; revoke individual
  endpoint credentials to stop already-enrolled devices.
- `POST /api/v1/endpoint-enrollment/exchange` exchanges the code for a
  backend-created endpoint ID and per-install credential. The raw credential
  is returned once; only its SHA-256 hash is stored. Agents persist the
  credential locally (Windows machine-scoped DPAPI in ProgramData,
  macOS/iOS Keychain, or Android Keystore). Each exchange creates a distinct
  endpoint identity bound to the request's platform and installation UUID.
- `POST /api/v1/endpoints/{endpoint_id}/credential/revoke` invalidates an
  enrolled endpoint credential and disables its automation. Re-enrollment
  can be initiated by the agent itself through
  `POST /api/v1/endpoint-enrollment/deregister`, authenticated with its
  per-install credential. This revokes that credential, disables automation,
  and retains endpoint history; the client can then exchange a new enrollment
  token using a fresh installation identity without being reinstalled.
- `POST /api/v1/endpoint-enrollment/deregister` accepts an empty request (no
  body is required) and returns `204 No Content`. A valid per-install
  credential revokes itself and disables automation. If the credential is
  already revoked, invalid, or its endpoint record was deleted, the request
  succeeds as a no-op so the client can clear its stale local enrollment and
  re-enroll. It never changes a different endpoint.
- `PATCH /api/v1/endpoints/{endpoint_id}/automation` accepts
  `{"enabled":true|false}`. Enabling requires a recent sample and a platform
  allowed by `CHARGEPILOT_TELEMETRY_AUTOMATION_ENABLED_PLATFORMS`.
- New enrolled endpoints have automation enabled by default. The platform
  allow-list also defaults to Windows, macOS, Android, and iOS; an operator can
  narrow it with `CHARGEPILOT_TELEMETRY_AUTOMATION_ENABLED_PLATFORMS`.
  Workers still require a fresh sample, a tenant-matching enabled mapping,
  and the server-side battery rules before creating a command. The effective
  freshness limit is `min(ingress_max_age, max(automation_max_age,
  reporting_interval_minutes * 120))`; defaults are 600 seconds for
  `automation_max_age`, seven days for ingress max age, and 300 seconds for
  future skew. The endpoint automation API remains available for authorized
  administrators to pause or restore endpoint eligibility.

### 3.4 GET /api/v1/endpoints

Lists visible endpoint records with tenant ID/name, editable display label,
telemetry hostname, platform, installation identity, battery, online/offline
status, credential enrollment state, and automation eligibility. Tenant names
are `null` for unassigned endpoints. `display_name` falls back to `hostname`
until an administrator changes the label.

Example response:

```json
[
  {
    "id": "...",
    "display_name": "Office laptop",
    "hostname": "LAPTOP-01",
    "hardware_uuid": "4b4b2b91-6c32-4d5b-8a9f-2a73b8e94d11",
    "platform": "windows",
    "device_class": "laptop",
    "tenant_id": "...",
    "tenant_name": "Operations",
    "ip_address": "192.168.1.20",
    "battery": 82,
    "status": "online",
    "credential_enrolled": false,
    "automation_enabled": true,
    "automation_available": true,
    "mapped_device": "No mapped switch"
  }
]
```

`hardware_uuid` is nullable for endpoints created before the hardware-identity
upgrade. A current agent fills the value on its first matching telemetry
request, keeping the existing endpoint ID and mappings.

### 3.5 PATCH /api/v1/endpoints/{endpoint_id}/label

Tenant admins, managers, and Super Admins can set the endpoint's display label.
The label is trimmed, must contain 1-160 characters, and is stored separately
from the agent-reported hostname so future telemetry cannot overwrite it.

```json
{"label":"Office laptop"}
```

The response includes the updated `display_name`. This operation changes only
the console label; it does not change device identity or telemetry matching.

### 3.6 PATCH /api/v1/endpoints/{endpoint_id}/tenant

Assigns an unassigned endpoint to an existing tenant. Super Admin only.
Endpoints already assigned to another tenant cannot be transferred through
this operation, and an endpoint with mappings cannot be assigned. After
assignment, reconfigure the Windows agent with the tenant-specific token.

`DELETE /api/v1/endpoints/{endpoint_id}` removes an endpoint and its mappings.

```json
{"tenant_id": "<tenant-uuid>"}
```

### 3.7 GET /api/v1/endpoints/agent-config

Returns the endpoint's current agent configuration and mappings. Newly enrolled
agents authenticate with their per-install credential and must supply the
matching `endpoint_id` query parameter. The credential resolves to one endpoint
and tenant; a mismatched endpoint ID is not disclosed. Legacy Windows agents
may continue authenticating with their tenant/global token and identifying the
endpoint by `hardware_uuid` or hostname during migration. This route never
returns an endpoint credential.

### 3.8 GET /api/v1/endpoints/{endpoint_id}/details

Returns tenant-scoped endpoint identity and status, current reporting cadence,
automation eligibility, mappings, and recent battery/resource history. The
optional `limit` query parameter defaults to 100 and is limited to 1–100.
Each history entry includes battery/charging state and `system_metrics` when
the agent supplied it. Results are ordered oldest-to-newest for charting;
the API returns the newest samples within the requested limit. Each mapped
switch includes its tenant-scoped device ID, optional mapped channel ID/name,
enabled state, and current state, as well as configured meter datapoints, its
latest power value and sample time, and current UTC-month energy and sample
time. The detail UI uses those IDs with the existing
`POST /api/v1/devices/{device_id}/state` operation for explicit manual on/off
actions; the device API retains authorization, event auditing, and connector
routing. A missing or out-of-tenant endpoint returns 404.

### 3.9 Tenant reporting schedule

`GET /api/v1/admin/tenant-settings` returns
`tenant_id`, `tenant_name`, and `telemetry_interval_minutes`. `PUT` accepts
`telemetry_interval_minutes` from 5 through 1440 inclusive. Tenant admins and
managers can read or update their own tenant's value. Super Admins must specify
the target tenant using `tenant_id` on both operations. Attempts to access a
different tenant are forbidden.

The default is five minutes. Accepted telemetry returns the configured value
as `reporting_interval_seconds`; clients apply it after the next successful
report. Windows and macOS use that server response for their next interval.
Android persists the value but WorkManager clamps repeating work to its
15-minute minimum. iOS displays the target cadence but only reports on
foreground/Shortcuts triggers; it cannot guarantee a repeating background
schedule. The API scales endpoint online and automation freshness windows to
at least twice the configured interval, bounded by configured server limits.

### 3.10 Tenant workspace branding

`GET /api/v1/tenant/branding` returns the signed-in tenant's
`tenant_id`, `tenant_name`, `light_mode_primary_color`, and
`light_mode_text_color`. Tenant users can read their own branding.
Super Admins must select a target with the `tenant_id` query parameter.

`PUT /api/v1/tenant/branding` accepts either or both color fields as six-digit
hex values. Tenant admins can update their own workspace; Super Admins must
include `tenant_id` in the request body. Cross-tenant access is forbidden. The
primary action color must provide at least 4.5:1 contrast with its white label;
the text color must meet 4.5:1 on white and the light page background. Invalid
colors and low-contrast values return `422`. Sending `null` restores that color
to the ChargePilot default. The response is marked `private, no-store`.

Null values use the existing ChargePilot light-mode palette. The primary color
controls primary actions and the text color controls primary foreground text.
These settings apply only in light mode; dark-mode and semantic status colors
are unchanged.

## 4. Dynamic Smart Groups

Smart Groups are tenant-scoped, dynamically evaluated endpoint audiences for
review and remote-script targeting. Managers, tenant admins, and Super Admins
can create, edit, and delete groups; other authenticated users can review
groups visible to their tenant. Group membership includes enabled, enrolled
endpoints and is not limited to fresh reports. The latest telemetry snapshot
provides each endpoint's characteristics and online status.

Criteria combine with AND across categories: one or more platforms
(`windows`, `macos`, `android`, `ios`), device classes (`laptop`, `desktop`,
`phone`, `tablet`), a case-insensitive device-name substring, battery minimum
and maximum, charging state, and an optional numeric OS-version comparison
(`eq`, `gte`, or `lte`). OS versions accept one to eight numeric
dot-separated components. Devices that have not reported an OS version do not
match an OS-version condition. Within platform and device-class selections,
selected values are alternatives. An optional list of up to 500 endpoint IDs
can restrict membership; a separate list can exclude selected endpoints.
Explicit targets must be enabled, enrolled endpoints in the group's tenant.
An optional `sensor_filters` list (at most ten unique `sensor_key` entries)
adds typed Sensor Script comparisons. Each filter has `sensor_key`, `operator`,
and `value`; the key must identify a Sensor Script in the same tenant.
Strings support `eq` and `contains`; integers support `eq`, `gt`, `gte`, `lt`,
and `lte`; booleans support `eq`; date-times support `eq`, `before`, and
`after`. Integer criteria accept JSON integers or base-10 strings; strings
preserve exact signed 64-bit values across JavaScript clients. Sensor criteria
are ANDed with the other rules. Missing or stale values do not match. Repeating
values are fresh for twice the task interval; one-time values are fresh for 24
hours.

- `GET /api/v1/smart-groups/tenants` returns the caller's tenant or, for Super
  Admins, tenant IDs and names.
- `GET /api/v1/smart-groups` lists visible groups, criteria, up to 100 matching
  endpoints, online state, and the script-eligible count.
- `POST /api/v1/smart-groups/preview` evaluates criteria without saving a
  group. Super Admins provide `tenant_id` as a query parameter. The response
  returns up to 100 matching endpoints, a truncation indicator, the number
  missing OS-version telemetry and the number of otherwise-matching endpoints
  missing at least one fresh sensor value, plus the script-eligible count
  (capped at 500).
- `POST /api/v1/smart-groups` creates a group with `name` and `criteria`.
  Super Admins provide `tenant_id` as a query parameter.
- `PUT /api/v1/smart-groups/{group_id}` replaces a group's name and criteria.
- `DELETE /api/v1/smart-groups/{group_id}` deletes a group only after its
  script tasks have been deleted.

The former hardcoded fixed-sensor catalog and run workflow are retired. The
legacy `/api/v1/endpoint-sensors/claim` and
`/api/v1/endpoint-sensors/{execution_id}/report` routes remain for older agents
and historical compatibility. Custom Sensor Scripts use the API below. Apply
`deploy/migrations/20261230_dynamic_smart_groups.sql` before deploying this
behavior to an existing PostgreSQL database: it disables sensor assignments
and cancels queued or claimed sensor executions while retaining their records.
New groups do not create legacy fixed-sensor work.

## 5. Remote and Sensor Script tasks

### Sensor Scripts

Sensor Scripts use the existing encrypted script-run lifecycle but are
separated from regular tasks by `task_type`. Only tenant admins and Super
Admins can create, run, inspect, pause, or delete Sensor Scripts. Managers may
read the catalog and endpoint values for Smart Group rules and endpoint
details. Super Admins pass `tenant_id`.

Each Sensor Script has one enabled, enrolled Windows or macOS endpoint target,
or one same-tenant Smart Group target. Eligible endpoints must use agent
version `0.1.10` or later. Group fan-out is capped at 500 eligible endpoints.
The key is immutable and unique within its tenant; name, description, script,
value type, and target cannot be edited after creation. Repeating tasks can be
paused or resumed.

Creation uses `POST /api/v1/sensor-scripts` with `name`, `sensor_key`,
optional `sensor_description`, `sensor_value_type` (`string`, `integer`,
`boolean`, or `datetime`), exactly one of `endpoint_id` or `smart_group_id`,
`language` (`powershell` or `python`), `script`, `schedule_mode` (`once` or
`interval`), optional `interval_minutes`, `timeout_seconds`, and
`execution_acknowledged: true`. Schedules are one-time or 15 minutes through
7 days. The first run is queued immediately; repeating Smart Group tasks
reevaluate group membership each interval. Scripts are not sandboxed and run
with the device agent's permissions.

A successful run must emit exactly one non-empty stdout value. Strings are
limited to 512 characters, integers are signed 64-bit, booleans must be
`true` or `false` (case-insensitive), and date-times must be ISO-8601; a
timezone-less date-time is interpreted as UTC. Invalid output marks the run
failed and does not replace the previous successful value. The typed value
persists until the task or endpoint is deleted. Run/output history follows the
existing 30-day retention.

- `GET /api/v1/sensor-scripts/catalog` lists available keys and value types to
  tenant admins, managers, and Super Admins.
- `GET /api/v1/sensor-scripts` lists the selected tenant's Sensor Scripts to
  tenant admins and Super Admins.
- `POST /api/v1/sensor-scripts` creates a Sensor Script and queues its initial
  run(s).
- `PATCH /api/v1/sensor-scripts/{sensor_script_id}` accepts `{ "enabled":
  boolean }` for repeating tasks; pausing cancels queued runs.
- `POST /api/v1/sensor-scripts/{sensor_script_id}/run` queues a manual
  collection when no run is already active for each target.
- `POST /api/v1/sensor-scripts/runs/{run_id}/cancel` cancels a queued run or
  asks an active agent to stop at its next check.
- `GET /api/v1/sensor-scripts/{sensor_script_id}/runs` returns per-device run
  status. `GET
  /api/v1/sensor-scripts/{sensor_script_id}/runs/{run_id}/outputs` returns
  persisted output chunks.
- `DELETE /api/v1/sensor-scripts/{sensor_script_id}` deletes the task, values,
  and run history only when it is not referenced by Smart Group criteria and
  has no active run.
- `GET /api/v1/endpoints/{endpoint_id}/sensor-values` returns assigned or
  previously reported values to tenant admins, managers, and Super Admins.
  Each item includes its typed value, latest run/status, error, assignment,
  last successful timestamp, and freshness.

Only one filter per Sensor Script key is allowed in a group. V1 deliberately
uses a tenant-unique key rather than assignment priority; conflicting
definitions and overlapping Sensor Script assignments are not supported.
Apply `deploy/migrations/20261231_sensor_scripts.sql` after the remote-script
and `20261230_dynamic_smart_groups.sql` migrations before deploying to an
existing PostgreSQL database. The guarded rollback refuses to proceed while
Sensor Scripts or Smart Group sensor criteria remain.

### Remote script tasks

Only tenant admins and Super Admins can create, schedule, inspect, pause,
cancel, or delete tasks. Super Admins must select a tenant. Tasks target one
enabled, enrolled Windows or macOS endpoint in that tenant, or a Smart Group
in the same tenant. Only enabled, enrolled Windows/macOS group members running
agent version `0.1.10` or later receive script runs. Standard users and tenant
managers cannot manage script tasks.

Task creation requires an explicit execution acknowledgment. Script source is
encrypted with the existing `CHARGEPILOT_ENCRYPTION_KEY` and is not returned
from management APIs. Changing that key makes stored source unreadable. The
API caps source at 32 KiB, output at 256 KiB per run, each output chunk at 8
KiB, timeout at 10–600 seconds, and repeating cadence at 15 minutes–7 days.
Endpoint tasks and group tasks with eligible members queue their first run
immediately. Runs not claimed within 24 hours expire. Run/output history is
retained for 30 days.

- `GET /api/v1/script-tasks` lists the selected tenant's tasks. Super Admins
  pass `tenant_id`.
- `POST /api/v1/script-tasks` creates a task with `name` and exactly one of
  `endpoint_id` or `smart_group_id`,
  `language` (`powershell` or `python`), `script`, `schedule_mode` (`once` or
  `interval`), optional `interval_minutes` for repeating tasks,
  `timeout_seconds`, and `execution_acknowledged: true`.
  A one-time group task queues one run per currently script-eligible group
  member. A repeating group task does the same immediately and re-evaluates
  group membership at each interval. Fan-out is rejected when more than 500
  eligible endpoints match; queued runs are checked against current
  membership before an agent can claim them.
- `PATCH /api/v1/script-tasks/{task_id}` pauses or resumes a repeating task.
- `POST /api/v1/script-tasks/{task_id}/run` queues an additional run when no
  run for the task is already queued or active.
- `POST /api/v1/script-tasks/runs/{run_id}/cancel` requests
  cancellation; an active agent checks for it during execution.
- `GET /api/v1/script-tasks/{task_id}/runs` lists recent run status.
- `GET /api/v1/script-tasks/{task_id}/runs/{run_id}/outputs` retrieves
  persisted output chunks; `/stream` provides them over SSE.
- `DELETE /api/v1/script-tasks/{task_id}` deletes a task when no run is active.
- Enrolled agents use `/api/v1/endpoint-script-runs/claim`,
  `/api/v1/endpoint-script-runs/{run_id}/heartbeat`,
  `/api/v1/endpoint-script-runs/{run_id}/output`, and
  `/api/v1/endpoint-script-runs/{run_id}/complete`. Claims are endpoint-,
  tenant-, and lease-token-bound; agents never receive tasks for another
  endpoint.

Execution is not sandboxed. Windows scripts run as the agent service account,
normally LocalSystem. macOS scripts run as the signed-in user and require the
menu-bar app with reporting active or the CLI to remain active; no system
daemon is shipped. Pausing reports in the menu-bar app also pauses script
polling. Python 3 or
PowerShell (`pwsh`) must be installed on the target. Review script contents
and target permissions before scheduling. The API encrypts scripts at rest
but output may contain sensitive data; protect access accordingly. Agents
terminate the process tree they can identify at timeout or cancellation;
scripts that deliberately detach child processes may leave them running.

## 6. Device API

Authenticated JSON device operations:

- `POST /api/v1/devices/{device_id}/state` accepts `desired_state` and an
  optional `channel_id`. Connector-routed commands are queued durably; local
  devices retain direct LAN control.
- `PUT /api/v1/devices/{device_id}/connector` accepts a connector ID or `null`;
  only tenant administrators/managers can change assignments.
- `DELETE /api/v1/devices/{device_id}` removes the switch and its mappings and
  channels.

### 5.1 GET /api/v1/devices

Returns visible devices ordered by creation time, including `tenant_id` and
`tenant_name`.

### 5.2 POST /api/v1/devices

Creates a device record.

Required fields:

```json
{
  "name": "Living Room Plug",
  "device_id": "abc123",
  "ip_address": "192.168.1.42",
  "device_type": "default",
  "protocol_version": "3.5",
  "encrypted_local_key": "...",
  "enabled": true
}
```

Super Admins may include `tenant_id` to create a switch in a selected tenant;
the tenant must exist. Other users always create devices in their own tenant,
regardless of any supplied `tenant_id`.

### 5.3 GET /api/v1/devices/{device_id}

Retrieves one device by UUID.

### 5.4 PUT /api/v1/devices/{device_id}/meter-settings

Saves optional per-device Tuya meter datapoint configuration. The operation is
tenant-scoped and requires an authenticated session.

Request:

```json
{
  "power_dp_id": "cur_power",
  "power_multiplier": 0.1,
  "energy_dp_id": "add_ele",
  "energy_multiplier": 0.001,
  "energy_counter_type": "cumulative"
}
```

Reading IDs are stored internally. Use the discovery operation below to find
numeric readings from the configured switch; recognizable names are suggested
as power or energy, and other readings can be selected by their live sample.
Multipliers convert raw values to watts and kWh. The guided setup can shift a
raw reading by up to six decimal places and saves that choice in the existing
multiplier field. For example, raw power `591` with a one-place decimal shift
uses `power_multiplier: 0.1` and is recorded as `59.1 W`. No additional API
field or database migration is required for this scale adjustment.
`energy_counter_type` is `cumulative` (the API derives monthly deltas) or
`monthly` (the API uses the device's reported month counter). Each setting may
be disabled by sending a `null` datapoint ID. The response includes
configuration, latest power,
current UTC-month energy, independent `meter_power_sample_at` /
`meter_energy_sample_at` timestamps, and cumulative tracking start.
Unconfigured values are `null`, not zero.

### 5.4.1 POST /api/v1/devices/{device_id}/meter-discovery

Finds meter reading candidates from the current status of an enabled switch.
For a switch assigned to a site connector, the API returns `202 Accepted` with
a `command_id` and
the authenticated user polls `GET /api/v1/connectors/commands/{command_id}`.
The connector sends at most 32 finite, numeric readings (ID, sample, and
optional recognized power/energy role); it does not send the full device
status map. For an unassigned switch, the API reads it directly from the local
ChargePilot host, returns `200 OK` with the same candidate shape, and completes
the read in the request:

```json
{
  "candidates": [
    {
      "id": "cur_power",
      "label": "Power reading",
      "sample": 845,
      "suggested_role": "power"
    }
  ]
}
```

The route is tenant-scoped. It does not change switch state or persist
candidates. Unknown numeric readings are presented for user selection; the
API does not infer their units or meter meaning. Direct reads require the
ChargePilot host to reach the switch. In cloud hosting, assign an online site
connector on the switch LAN.

### 5.5 GET /api/v1/devices/{device_id}/channels

Lists all channels for a device.

### 5.6 POST /api/v1/devices/{device_id}/channels

Creates a new device channel.

Example body:

```json
{
  "channel_index": 1,
  "name": "Channel 1",
  "dp_id": "1",
  "enabled": true
}
```

### 5.7 PUT /api/v1/devices/{device_id}

Updates device metadata.

### 5.8 DELETE /api/v1/devices/{device_id}

Deletes a device.

### 5.9 GET /api/v1/devices/channels/{channel_id}

Gets one channel.

### 5.10 PUT /api/v1/devices/channels/{channel_id}

Updates one channel.

### 5.11 DELETE /api/v1/devices/channels/{channel_id}

Deletes one channel.

## 6. Site connector API

Connector endpoints are mounted at `/api/v1/connectors`. Enrollment uses a
one-time enrollment code. Connector heartbeat and command routes use the
connector-specific bearer credential. User-facing management routes use the
signed-in ChargePilot session and normal tenant authorization.

### GET /api/v1/connectors

Lists connectors visible to the authenticated user, including connector
`tenant_id`, `tenant_name`, active/enrolled status, and online status.

### POST /api/v1/connectors/enroll

Exchange a one-time enrollment code in the `Authorization: Bearer` header for a
connector ID and permanent credential. Codes expire after 15 minutes, are
single-use, and are returned only once.

Request: `{"version":"0.1.5"}`

Response:

```json
{"connector_id":"<uuid>","name":"Office LAN","token":"<secret-returned-once>"}
```

### POST /api/v1/connectors/enrollment-codes

Creates a connector and returns its single-use enrollment code once. Requires
Super Admin or tenant admin/manager access. Tenant admins are scoped to their
own tenant; a Super Admin must provide `tenant_id`.

Request:

```json
{"name":"Office LAN","tenant_id":"<tenant-uuid>"}
```

The response includes `id`, `name`, `enrollment_code`, and `expires_at`. Codes
expire after 15 minutes and are stored only as hashes. The response is marked
`private, no-store`.

### PATCH /api/v1/connectors/{connector_id}

Renames a connector without changing its tenant, credentials, or device
assignments. Accepts `{"name":"Warehouse LAN"}`. The name is trimmed and must
contain 1–160 characters. Super Admins and tenant administrators/managers may
rename connectors in their authorized tenant scope.

### POST /api/v1/connectors/heartbeat

Refreshes last-seen time and connector version. The connector sends its
credential and `{"version":"0.1.5"}`.

### WebSocket /api/v1/connectors/ws

Connector version 0.1.5 and newer may connect using `wss://` and the
connector-specific `Authorization: Bearer` credential. The server sends
`{"type":"connected"}` after authentication and
`{"type":"commands_available"}` after a command transaction commits. These
frames are wake-up hints only; they do not contain command or device data.

The connector sends `{"type":"hello","version":"0.1.5"}` on connection and
`{"type":"heartbeat","version":"0.1.5"}` periodically. Heartbeats refresh
connector last-seen/version and receive `{"type":"heartbeat_ack"}`. On
connection and notification, the connector drains work through the existing
HTTPS claim endpoint; it also makes a periodic safety claim and reconnects
with backoff after network/server failures. Existing connectors may continue
using HTTP heartbeat and claim polling.

### POST /api/v1/connectors/commands/claim

Claims up to one command for that connector. Returns `{"command":null}` when no
work is waiting. Device commands include metadata for a registered device
assigned to that connector; local keys are not returned from user-facing
device APIs.

WebSocket notifications are not a durable queue and do not replace this
endpoint. Command rows remain the source of truth and retain their existing
lease, expiry, retry, and acknowledgement behavior.

Commands are persisted, leased, expire, and are eligible for bounded reclaim
after connection loss. Operations are allowlisted (`set_state`, `get_status`,
`inspect_meter`, `discover`) and device commands are scoped to the authenticating connector.
Status-read commands expire after 15 minutes to tolerate serialized site-LAN
reads; repeated status requests reuse the pending command and refresh that
deadline. Other command types retain the five-minute expiry.
For a connector-assigned switch with an enabled mapping and fresh,
automation-eligible endpoint telemetry, telemetry processing requests a live
`get_status` before evaluating battery rules. Idle command polling also
schedules mapped-switch status checks about once per minute. A successful
status result is reconciled using the endpoint's latest fresh battery and
charging sample, and any corrective `set_state` command still observes the
mapping's hysteresis, turn-on setting, charging cutoff, and cooldown. Stale,
disabled, or platform-disallowed telemetry cannot trigger reconciliation.

For devices with meter datapoints configured, idle command polling schedules
`get_status` work about once per minute when no other command is waiting. The
command includes only the configured datapoint IDs and conversion multipliers;
the connector returns normalized `power_watts` and `energy_total_kwh` values,
never the arbitrary DPS map. Meter data is ignored unless its corresponding
datapoint is configured.

### POST /api/v1/connectors/commands/{command_id}/result

Acknowledges a claimed operation:

```json
{"success":true,"result":{"state":true},"error":null}
```

Failures use `success: false` and include a sanitized `error` message suitable
for tenant-facing diagnostics; connector local keys must never appear in it.
Discovery results contain normalized device metadata and must not include
local keys. Result bodies are size-limited.
Successful `get_status` or `set_state` results may also include configured
`power_watts` and `energy_total_kwh` values. Successful `inspect_meter`
results contain up to 32 finite numeric candidates and recognized role hints,
not the full status map. Cumulative counters are converted to UTC-month deltas
by the API; full-month totals require collection from the start of the month.

### GET /api/v1/connectors/commands/{command_id}

Returns a tenant-scoped command status (`queued`, `leased`, `succeeded`,
`failed`, or `expired`) and sanitized result.

### POST /api/v1/connectors/{connector_id}/revoke

Revokes the connector credential and unassigns its devices. Available to
tenant administrators/managers and the Super Admin.

### DELETE /api/v1/connectors/{connector_id}

Permanently deletes a revoked connector and its command history. Active
connectors must be revoked first. This action is tenant-scoped.

The authenticated **Connectors** page creates enrollment codes, shows
heartbeat status, and serves the connector package. The **Switches** page
assigns devices. Its `POST /devices/scan` discovery endpoint accepts an
optional JSON body:

```json
{"source":"server"}
```

`source` is `server` (the default, scans from the ChargePilot app runtime's
network) or `connector` (delegates to an online site connector). For remote
scans, pass `connector_id` to select a specific connector:

```json
{"source":"connector","connector_id":"<connector-uuid>"}
```

Both paths return normalized switch metadata without local keys. The server
scan requires the app host/container to have LAN access and permit TinyTuya
discovery traffic.

## 7. Mapping API

### 7.1 GET /api/v1/mappings

Returns all endpoint-to-device mappings.

### 7.2 POST /api/v1/mappings

Creates a mapping only when the endpoint and switch belong to the same
tenant. `GET /api/v1/mappings` includes the mapping's tenant name.

Example body:

```json
{
  "endpoint_id": "<endpoint-uuid>",
  "device_id": "<device-uuid>",
  "channel_id": "<channel-uuid>",
  "enabled": true,
  "use_case": "battery_cycle",
  "turn_on_enabled": true,
  "on_threshold": 79,
  "off_threshold": 99,
  "turn_off_when_charging_enabled": false,
  "charging_off_threshold": 99,
  "minimum_state_change_interval": 300
}
```

`use_case` is `battery_cycle` (the existing battery-threshold
turn-on/turn-off behavior), `switch_off_only`, or `switch_and_shutdown`.
The latter two always disable automatic turn-on, including when a client
submits `turn_on_enabled: true`. `switch_and_shutdown` is limited to enrolled,
tenant-assigned Windows and macOS installations. It creates a fixed shutdown
request only after the mapped switch has successfully turned off. Windows
starts a visible 60-second countdown that a local user can cancel with
`shutdown /a`; macOS requires confirmation in the running menu-bar agent and
the operating system may ask applications to save work. The server does not
send arbitrary commands. Existing mappings receive `battery_cycle` when the
compatibility schema adds the field.

`turn_on_enabled` controls only automatic switch turn-on; when false, the
mapping may still turn an on switch off at `off_threshold`. The optional
charging-completion cutoff is enabled by
`turn_off_when_charging_enabled`. It uses the separate
`charging_off_threshold` and applies only when telemetry reports
`charging: true`; `ac_connected` alone does not activate it. Percentage
thresholds must be between 0 and 100, and the minimum interval cannot be
negative. Existing mappings default to turn-on enabled and charging cutoff
disabled.

### 7.3 GET /api/v1/mappings/{mapping_id}

Gets one mapping.

### 7.4 PUT /api/v1/mappings/{mapping_id}

Updates one mapping. `channel_id` may be set to a channel belonging to the
selected switch, or to `null` to target the whole switch.

### 7.5 DELETE /api/v1/mappings/{mapping_id}

Deletes one mapping.

### 7.6 Endpoint shutdown request delivery

The endpoint command API accepts only enrolled per-install credentials; the
legacy tenant-wide Windows token is not authorized:

- `POST /api/v1/endpoint-commands/claim` returns one fixed `shutdown` request
  for the authenticated Windows/macOS endpoint or `{ "command": null }`.
- `POST /api/v1/endpoint-commands/{command_id}/acknowledge` accepts
  `{ "outcome": "scheduled" | "cancelled" | "failed", "error": null }`.

Requests are tenant-scoped, expire after ten minutes, are created only after
the mapping's switch-off action succeeds, and are audited. Agents poll while
active; Windows schedules a 60-second OS shutdown, while macOS asks the local
user before asking System Events to shut down. Paused/offline clients do not
receive timely delivery, and the server never treats a scheduled response as
proof that the operating system completed shutdown.

## 8. Events API

### 8.1 GET /api/v1/events

Lists automation events ordered by newest first.

Example response:

```json
[
  {
    "id": "...",
    "event_type": "TURN_ON",
    "success": true,
    "reason": "battery 15% reached 79% rule",
    "endpoint_id": "...",
    "device_id": "...",
    "channel_id": "...",
    "previous_state": "false",
    "new_state": "true",
    "created_at": "2025-01-01T12:00:00Z"
  }
]
```

## 9. Data model notes

The main persisted models are:

- `Endpoint`
- `Device`
- `DeviceChannel`
- `Mapping`
- `AutomationEvent`

The app stores the last-seen timestamp, current switch state, last state change timestamp, and event reasons for later debugging.

## 10. Important implementation nuances

- `switch_state` may be explicit in the telemetry payload, but the service still applies rule evaluation when it is `null`.
- Device state is often nested under `dps` rather than a flat boolean field.
- Channel selection is required for multi-gang devices and directly affects the command sent to TinyTuya.
- Generic device labels (`switch`, `plug`, and `outlet`) are normalized to TinyTuya's `default` OutletDevice profile by both direct control and the site connector.
- The API layer is intentionally simple and should be treated as a local admin interface, not a public production API by default.
