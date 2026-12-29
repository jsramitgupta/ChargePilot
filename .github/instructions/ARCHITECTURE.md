# Architecture Overview

## 1. Architectural style

ChargePilot uses independently deployable API, outbox-relay, and automation
consumer processes. FastAPI serves the existing management/API surface;
PostgreSQL owns transactional application state and the telemetry outbox;
Kafka transports accepted telemetry to automation consumers. The API and
workers currently share a PostgreSQL schema, so database-per-service ownership
and horizontal database sharding remain future production-scale work. One site
connector runs per physical device LAN and executes LAN-bound TinyTuya
operations locally.

Device communication remains local-first even when the control plane is hosted
in the cloud. See [CLOUD_CONNECTOR_ARCHITECTURE.md](CLOUD_CONNECTOR_ARCHITECTURE.md)
for the canonical implementation design and deployment boundaries.

## 2. Runtime topology

```text
Windows service executable (.NET Worker Service)
  -> Windows battery and network telemetry
  -> POST /api/v1/telemetry
  -> API validates token, updates endpoint, writes transactional outbox event
  -> outbox-relay publishes keyed event to Kafka
  -> automation-consumer evaluates mapping/rules
  -> PostgreSQL persists a desired-state device command
  -> Site connector receives WebSocket wake-up, claims over HTTPS
  -> TinyTuya controls the assigned device on its LAN
  -> Connector acknowledges result; cloud updates state/event/SSE
```

Windows and enrolled macOS clients are implemented as HTTPS telemetry
producers. The Windows executable hosts a background Windows service plus
administrator UI and CLI modes. It encrypts the per-install credential with
machine-scoped DPAPI in a SYSTEM/Administrators-only ProgramData directory,
and migrates existing user-scoped enrollment and removes the legacy task on
successful service installation. Existing PowerShell telemetry scripts remain
available as legacy source; new installs do not use Task Scheduler. Android Kotlin/Compose and
iOS SwiftUI source projects are also implemented. Android has a debug APK
build and emulator smoke test; iOS has an unsigned device IPA build and
simulator smoke test. Physical-device validation remains pending for both
mobile platforms.
Agents never control Tuya devices or own automation decisions. An enrolled
Windows/macOS agent may receive the fixed shutdown intent only when the
backend's opted-in mapping has successfully turned off its switch. New
installations default to automation enabled; the backend enforces platform
allow-list, freshness, tenant ownership, mapping state, hysteresis, and
cooldown before any command. See
[platform-agents/README.md](platform-agents/README.md).

Smart Groups dynamically evaluate tenant-scoped platform, device-class,
numeric OS-version, display-name, battery, charging, explicit
inclusion/exclusion, and fresh typed Sensor Script criteria against enrolled
endpoint state. Windows, macOS, Android, and iOS endpoints can be members; the
group preview separates membership from script eligibility and identifies
otherwise-matching devices that lack a required fresh sensor value. The former
fixed sensor catalog and run workflow remain only for legacy compatibility.
The `20261230_dynamic_smart_groups.sql` migration disables the legacy
assignments and cancels queued or claimed legacy sensor work.

Tenant admins and Super Admins can target one eligible endpoint or a Smart
Group with encrypted PowerShell/Python tasks. One-time tasks fan out to the
current eligible members; repeating tasks reevaluate membership each interval.
The task system has endpoint-bound leases, current-membership checks before
claim, cancellation, bounded output, and a 500-endpoint fan-out limit. Scripts
are not sandboxed: Windows uses the service account (normally LocalSystem) and
macOS uses the signed-in user while the CLI runs or the menu-bar app is open
and reporting is active. Mapped switch controls use the existing authenticated
device-state API and durable connector queue.

Sensor Scripts reuse that task lifecycle but are isolated by `task_type` from
the general Scripts API. Tenant admins and Super Admins create an immutable
sensor key and typed PowerShell/Python script targeting one eligible endpoint
or Smart Group. Runs must produce exactly one non-empty stdout value and the
backend parses it as a bounded string, signed 64-bit integer, boolean, or
ISO-8601 date-time before updating the endpoint's latest value. A malformed or
failed run updates status/error but preserves the last successful value.
Values persist until their Sensor Script or endpoint is deleted; run/output
history uses the existing 30-day retention. Smart Group comparisons require
fresh values (twice the interval for repeating scripts, 24 hours for one-time
scripts), and missing/stale values never match. A tenant-unique sensor key
prevents ambiguity; v1 does not implement assignment priority or overlapping
sensor-script resolution.

A second local onboarding path also exists:

```text
User in device wizard
  ↓
Generate SmartLife/Tuya QR
  ↓
Scan from SmartLife app
  ↓
Fetch linked devices
  ↓
Match local keys by device ID to LAN scan results
  ↓
Populate only the local key; device details and IP come from LAN scan
```

## 3. Current application modules

### 3.1 API layer

The HTTP API modules are in `app/api/`:

- `health.py` — liveness and database readiness
- `auth.py` — JSON login/registration, profile, session, and authenticated password API
- `admin.py` — tenant/user administration, emailed account invitations, and legacy tenant invites
- `tenant_branding.py` — tenant-scoped light-mode branding reads and administrator updates
- `telemetry.py` — telemetry intake and authenticated SSE stream; asynchronous
  rule evaluation is in `app/services/automation_processor.py`
- `endpoint_enrollment.py` — tenant-scoped enrollment codes, per-install
  credential exchange, and endpoint credential revocation
- `devices.py` — device/channel CRUD and device control
- `onboarding.py` — LAN discovery and SmartLife pairing
- `connectors.py` — connector enrollment, heartbeat, command leases, and results
- `events.py` — tenant-scoped event retrieval and pagination
- `mappings.py` — mapping CRUD
- `endpoints.py` — endpoint management, agent config, and readings
- `smart_groups.py` — dynamic Smart Group criteria, membership preview, and
  legacy endpoint-sensor compatibility routes
- `script_tasks.py` — tenant-admin remote script and Sensor Script scheduling,
  typed endpoint values, and endpoint-agent claims, output, cancellation, and
  completion
- `app/services/remote_script_service.py` — leases, run lifecycle, bounded
  output, interval scheduling, and retention

The React frontend is the only browser UI and owns dashboard, switch, mapping,
Smart Group, endpoint, event, connector, profile, user, tenant, agent
setup, and account navigation. `app/main.py` bootstraps FastAPI and serves public installable
agent binaries through a GitHub Release proxy plus connector enrollment and
deployment instructions. The connector Windows executable is streamed through
an allow-listed GitHub Release proxy; agent and connector source archives are
not served. Legacy page paths redirect to React, and form-based mutations use
JSON APIs.

The frontend keeps route composition and the authenticated shell in
`frontend/src/app/`, feature-owned pages in `frontend/src/features/`, and
reusable API access, types, hooks, and UI components in
`frontend/src/shared/`. `frontend/src/App.tsx` is a compatibility entry point;
it does not own page implementations. Route and shell behavior is covered by
Vitest tests, with theme and responsive design regression checks in
`tests/unit/test_ui_theme.py`.

### 3.2 Core layer

Key runtime modules:

- `app/main.py` — app startup, JSON router registration, frontend redirects, and downloads
- `app/core/config.py` — environment-backed settings using `CHARGEPILOT_`
- `app/core/database.py` — engine and schema creation
- `app/core/security.py` — security helpers for auth and token handling
- `app/services/support_email.py` — SMTP delivery for account verification and
  authenticated support requests and scoped SMTP test messages
- `app/services/smtp_configuration.py` — tenant/global/environment SMTP
  precedence and encrypted-credential resolution
- `app/services/system_configuration.py` — Super Admin global Turnstile and
  support-inbox configuration with encrypted-secret and environment-fallback resolution

### 3.3 Data model layer

The model set in `app/models/` includes:

- `Endpoint` — platform-aware source with hardware UUID for compatible
  Windows agents or a per-install UUID and hash-only credential for enrolled
  agents. Hostname/label remains mutable display metadata. An unassigned
  Windows endpoint can be assigned once to a tenant by the Super Admin.
- `EndpointEnrollment` — tenant-scoped, hash-only, reusable 24-hour
  platform-independent enrollment token with revocation and usage metadata
- `Device` — local smart switch metadata and current state
- `DeviceChannel` — channel-specific state
- `Mapping` — endpoint-to-device threshold mapping
- `AutomationEvent` — event auditing
- `User` — site login and access; public signups remain inactive until email
  verification, while existing and administrator-created users remain active
- `EmailVerification` — hash-only, expiring single-use registration tokens
- `SmtpConfiguration` — unique global or tenant-scoped SMTP settings with
  encrypted passwords
- `AccountInvitation` — tenant-scoped, hash-only, expiring single-use account setup links
- `Tenant` and `SystemSetting` — tenant agent-token ownership, installation
  settings, and global advanced settings; Turnstile secrets use the existing
  application encryption key
- `SiteConnector` and `DeviceCommand` — connector identity and durable
  desired-state delivery
- `TelemetryOutbox` and `TelemetryAutomationCursor` — transactional event
  delivery and per-endpoint consumer ordering/idempotency
- `SmartGroup`, `SensorAssignment`, and `SensorExecution` — tenant-scoped
  dynamic targeting; legacy fixed-sensor records remain for compatibility and
  history
- `RemoteScriptTask`, `RemoteScriptRun`, and `RemoteScriptOutput` — encrypted
  script definitions, endpoint- or group-targeted run state, and bounded
  output history; `task_type` distinguishes regular scripts from Sensor
  Scripts
- `EndpointSensorValue` — the latest successfully parsed typed value and last
  attempt status for a tenant sensor key and endpoint

Endpoint rows store platform, optional device class, OS version and sortable
version key, installation ID, nullable AC state, and explicit automation
eligibility. All four platforms can use the universal enrollment exchange by
default.
Android has a debug APK build and emulator smoke test; iOS has an unsigned
device IPA build and simulator smoke test. Both platforms need physical-device
validation. Telemetry and enrollment support do not imply client validation or
that a particular sample meets the server freshness gate.

### 3.4 Service layer

Current services include:

- `app/services/rule_engine.py` — hysteresis logic and cooldown evaluation
- `app/services/tuya_service.py` — local device discovery and control
- `app/services/smartlife_service.py` — QR login, link polling, session persistence, and normalization
- `app/services/endpoint_service.py` — endpoint auth validation
- `app/services/broadcaster.py` — SSE event broadcasting
- `app/services/automation_processor.py` — idempotent asynchronous rule processing
- `app/services/sensor_script_service.py` — typed result parsing, comparison
  validation, and freshness-aware Sensor Script criteria
- `app/workers.py` — horizontally deployable outbox relay and Kafka consumer

## 4. Request execution flow

### Telemetry request flow

1. New Windows PowerShell and macOS Swift clients exchange a tenant-scoped,
   reusable 24-hour enrollment token for a backend endpoint ID and per-install
   credential, then post platform-aware telemetry. Existing Windows agents
   using the legacy tenant/global token remain compatible during migration.
2. `receive_telemetry()` resolves either legacy Windows auth or the
   per-install credential, validates the enrolled platform and installation
   identity, and enforces the ingress age/future-skew limits.
3. The API upserts by hardware UUID for legacy Windows agents; a UUID-less legacy endpoint can be matched
   by tenant and hostname once to preserve its existing ID and mappings.
   Global-token telemetry can only register/update unassigned endpoints.
   Tenant-assigned legacy Windows endpoints use that tenant's token. Mapping creation requires
   endpoint and device tenant IDs to match; the UI exposes ownership and lets
   the Super Admin assign an unassigned endpoint without weakening isolation.
4. Delayed reports cannot overwrite a newer snapshot. Endpoint snapshot and
   telemetry outbox event commit in one transaction.
5. One or more outbox relays publish records to Kafka, retaining per-endpoint
   ordering and allowing safe relay concurrency across distinct endpoints.
6. A consumer group processes the event, checks its idempotency record,
   endpoint automation state, platform allow-list, and sample freshness before
   loading mappings and applying battery hysteresis/cooldown.
7. Connector-assigned switches receive durable desired-state commands;
   unassigned local devices use the existing direct TinyTuya path.
8. The processor records state and audit outcomes. Kafka acknowledgements
   follow database processing; repeated delivery is guarded by event ID.
9. The UI reads updated state through the API and receives SSE where subscribed.

### Device wizard flow

1. The user enters a SmartLife user code and chooses a QR scheme.
2. The app starts a login and returns a QR image payload.
3. The user scans the QR in the SmartLife app.
4. The app polls for linked local keys and device IDs only.
5. The local key is matched to the selected LAN scan result by device ID; all
   other fields, including the local IP address, come from the scan.
6. The user adds the switch to the database and the local control path is ready.

### Sensor Script collection flow

1. A tenant admin creates a Sensor Script with a tenant-unique immutable key,
   value type, target, schedule, language, and explicitly acknowledged source.
2. The existing task service queues endpoint-bound runs and agents claim them
   through the shared encrypted-script lease API.
3. The agent returns bounded stdout/stderr chunks and a completion status.
4. On successful completion, the API parses stdout as exactly one typed value
   and atomically records it with the run result. Invalid output fails the run
   and preserves any older successful value.
5. The endpoint detail view shows the value, last run, and freshness; Smart
   Group evaluation compares only fresh values and exposes missing/stale member
   counts in preview.

## 5. Data and control boundaries

### Local-only control boundary

The connector assumes the device is reachable on its LAN and uses the IP,
protocol version, and local key. Routine control is not Tuya-cloud-dependent.
The cloud stores pending work and never needs a network route to a device LAN.

### SmartLife onboarding boundary

The SmartLife flow is an opt-in local-key retrieval step. It does not replace
Tuya local control or supply device metadata. Device identity, name, IP address,
and protocol come from LAN scanning (or manual entry).

The Switches page exposes LAN discovery, manual-add, and connector assignment.
LAN discovery runs via the selected connector and intentionally excludes local
keys from results. Smart Life QR pairing is opt-in; it uses the
account user code and explicit QR confirmation, and keeps linked device IDs
and local keys in process memory for up to ten minutes. The wizard matches
keys to LAN scan results by device ID. The account ID can optionally be
remembered on the signed-in user's record; the provider session or local keys
must never be persisted to browser storage or source-controlled files.

### State and audit boundary

Every automation decision is persisted in `AutomationEvent` records with previous and new state, success, and reason metadata.

The Events page queries the event log with server-side pagination (50, 100, or
500 rows per page). Connector command outcomes become events when completed or
expired. A background retention task purges events older than 30 days
immediately at startup and then every 24 hours; retention applies across
tenants. Command rows use explicit queue/lease/completion states.

## 6. Database bootstrap and schema compatibility

The bootstrap creates the current schema, including telemetry outbox and
per-endpoint automation cursor tables. It remains `create_all()` plus
compatibility SQL, not a versioned production migration system. Existing
PostgreSQL deployments require reviewed SQL migrations: apply remote script
tasks and dynamic Smart Groups before `20261231_sensor_scripts.sql`. Back up
the database and review the guarded rollback before deploying Sensor Scripts.
The new services still share the existing PostgreSQL database; cross-service
table ownership and independent database scaling are not solved by adding
Kafka.

- `create_db_and_tables()` creates tables on startup
- compatibility checks add missing columns when needed
- the app expects fields like `current_state`, `last_state_change_at`, and channel metadata to exist

This keeps the system robust during active development and staged rollouts.

## 7. Key technical characteristics

### Battery rule

The rule engine uses hysteresis:

- if the device is on and the battery hits the off threshold, issue a turn-off
- if the device is off and the battery drops to the on threshold, issue a turn-on
- minimum state-change interval prevents chatter

Current default values are:

- `on_threshold = 79`
- `off_threshold = 99`
- `minimum_state_change_interval = 300`

### Tuya control

The local hardware layer supports:

- nested DPS extraction
- channel-aware state operations
- discovery over the LAN
- on/off and status operations across device families

### SmartLife integration

The SmartLife bridge handles:

- QR generation
- scheme-specific QR payloads
- session persistence and TTL handling
- linked-device polling and normalization
- automatic QR refresh when the provider responds with an invalid or expired result

## 8. Architectural decisions to preserve

- keep API, outbox relay, and automation consumers independently deployable;
  maintain explicit service boundaries and shared PostgreSQL ownership until
  per-domain stores are implemented
- keep Tuya-specific logic behind service abstractions
- preserve battery thresholds and event logging as core product behavior
- keep the SmartLife flow isolated from core automation logic
- keep the product local-first and the backend authoritative for business rules
- keep React/TypeScript/Tailwind as the only browser UI; implement JSON API
  operations before changing a user-facing workflow
- retain coherent light/dark themes and left-aligned authenticated navigation

### Cross-platform telemetry clients

Windows PowerShell, macOS SwiftUI, Android Kotlin/Compose, and iOS SwiftUI
clients use the platform-aware backend enrollment and telemetry contract.
Android has an emulator smoke test and iOS a simulator smoke test; physical
device validation and signed distribution remain outstanding for mobile
clients. Do not put shared tenant tokens in clients; mobile reporting and
background scheduling are best-effort. Automation defaults to all four
platforms, subject to the server-side allow-list and freshness gate.
Platform-specific status
and rollout guidance are indexed in
[platform-agents/README.md](platform-agents/README.md).

### Distributed runtime and capacity limits

The initial target is 10 million registered endpoints and 1 million active
telemetry sources. Kafka consumer groups can scale automation processing by
topic partitions; the local Compose broker is single-node development only.
The current PostgreSQL schema is shared and is not partitioned or sharded for
the target. The repository's scale harness verifies a temporary PostgreSQL
dataset above 10 million rows and k6 provides configurable live telemetry
traffic. Neither is a production-scale benchmark until run against sized,
multi-node staging infrastructure. Do not publish throughput or availability
claims without recording the hardware, active endpoint count, cadence, test
duration, Kafka lag, database utilization, and error/latency percentiles.

Redis is not included by default: event IDs, the outbox, Kafka, and database
constraints provide current durability/idempotency. Add a cache only after a
measured read-path bottleneck and explicit invalidation/security design.

### Shared UI theme and regression coverage

The React web UI uses the shared tokens in `frontend/src/index.css` and
`frontend/src/theme.css`. Keep light and dark surfaces, text, borders, and
controls readable together. The visual language is a mineral-green operational
workspace with copper reserved for focused power cues; status colors retain
their distinct operational meaning.

When changing shared colors or adding a page/wizard surface, keep both themes
readable and add/update coverage in `tests/unit/test_ui_theme.py`. Avoid broad
dark-theme overrides on generic elements such as `div` and `span`; style
semantic components so utility text colors and status colors remain legible.
Configured switch cards and channel rows use the same panel surfaces in both
power states; show the live state with its indicator, label, and accent border
rather than changing the whole card background.
The route inventory, palette, typography, responsive behavior, and theme
decisions are maintained in [FRONTEND_DESIGN.md](FRONTEND_DESIGN.md).
People & Invites issues account invitations by email for managed roles; the
recipient sets their password before an account is created. The Account page
contains both time-zone and password preferences for all signed-in roles.

## 9. Risks and operational concerns

- QR auth can expire unexpectedly; the current code handles this by refreshing the QR immediately
- local keys are sensitive and must never be committed to source control
- Tuya devices vary in firmware and DPS structure
- the current auth model is intentionally minimal and should be hardened before production exposure

## 10. Build-from-scratch guidance for Claude

If this project needs to be recreated from scratch, the safest path is:

1. Start with a FastAPI app and SQLAlchemy models.
2. Add the telemetry endpoint and endpoint mapping engine.
3. Add the Tuya control abstraction and LAN discovery layer.
4. Add the battery rule engine and event model.
5. Add the device wizard and SmartLife QR flow.
6. Add SSE updates and local UI refinements last.
7. Treat external device APIs and device variability as compatibility problems, not assumptions.

This preserves the original design and the current product behavior.
