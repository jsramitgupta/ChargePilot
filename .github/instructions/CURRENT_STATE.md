# Current State Summary

This file is the short operational summary for the repository as it stands today.

## Product
ChargePilot is a cloud-capable, local-first battery automation platform. The
backend supports enrolled Windows, macOS, Android, and iOS telemetry. Android
Kotlin/Compose and iOS SwiftUI source projects are implemented. The agent
artifact workflow builds a self-contained Windows .NET executable that
installs a native Windows telemetry service and provides an administrator
setup UI and CLI, plus Android, iOS, and macOS apps. Branch and PR changes
build development artifacts only for affected platforms; shared version or
workflow changes build all platforms. An `agents-v*` GitHub Release publishes
all platform builds whether or not signing secrets are set;
configured signing is applied and verified per platform, otherwise the
release contains clearly documented unsigned assets. Partially configured
signing credentials fail that platform's release job. The iOS IPA is ad-hoc
signed for devices in its provisioning profile when credentials are set, not
a public App Store release. Agent telemetry and app metadata use `agent/VERSION`
for development builds and the `agents-vMAJOR.MINOR.PATCH` tag for releases.
Windows targets x64 and its service is
independent of user sign-in. Windows service runtime validation remains
pending.
Android has an emulator smoke test; iOS has a simulator smoke test.
Physical-device validation and signed store distribution remain outstanding. New
installs use a tenant-scoped, reusable 24-hour
enrollment token to obtain a revocable per-install credential; existing
Windows agents remain compatible with tenant-wide tokens during migration.
Native enrollment clients default to
`https://api-chargepilot.endusercompute.in` and derive non-serial device
labels from approved platform metadata. The Windows installer uses the public
API origin from the setup command, supporting self-hosted deployments; Android,
iOS, and macOS use the fixed default origin. Only the enrollment token is
entered as a credential.
The backend monitors endpoint battery state and controls local Tuya switches
through an outbound site connector on each device LAN. Connector version
0.1.5+ uses a WebSocket for command-available notifications and HTTPS for
durable command claim/result operations; earlier connectors retain polling.
Status-read commands expire after 15 minutes and the Switches page scales its
bounded wait to the number of requested channels to tolerate serialized LAN
reads.
Other IoT telemetry sources and switch-control platforms are not currently
supported. The provider-neutral extension architecture is a proposal in
`.github/instructions/CLOUD_CONNECTOR_ARCHITECTURE.md`; it is not a shipped
contract.

## Deployment validation
The local development cluster used for the 2026-12-29 validation runs in
Colima's `default` profile with Kubernetes context `colima`. Confirm
`kubectl config current-context` before running cluster commands; do not switch
contexts silently. The current replica, image, and Argo CD snapshot is in
`deploy/k3s/README.md`.

For user-authorized remote Linux, Docker, or k3s checks, configure the
operator's `chargepilot-k3s` SSH alias locally. Keep the actual hostname/IP
and SSH identity details out of this repository. Connect with the existing
SSH key/configuration; do not store passwords, private keys, or other
credentials here. See `.github/instructions/DEPLOYMENT.md` for remote
validation scope.

The GitHub repository is public. At the 2026-12-29 local inspection, the live
Argo CD Application used the public HTTPS Git URL while the checked-in
Application uses SSH. The `chargepilot-dockerhub` and
`chargepilot-docs-dockerhub` pull Secrets were present; the optional
`chargepilot-agent-release` Secret was absent. Docker Hub repository visibility
was not rechecked. Follow the private-visibility checklist in
`.github/instructions/DEPLOYMENT.md` before changing visibility.

## Core runtime stack
- FastAPI
- SQLAlchemy
- PostgreSQL for transactional state and outbox
- Apache Kafka for durable telemetry event transport
- React, TypeScript, Tailwind CSS, and Vite for the interactive frontend
- Node.js 24.22.1 (current LTS patch) for frontend development, CI, and the Docker build stage
- TinyTuya
- WebSocket-notified site connector with PostgreSQL-backed durable commands
- tuya-device-sharing-sdk
- qrcode
- pytest

## Frontend and rendering
The frontend is a Vite-built React application in `frontend/`. It currently
provides sign-in/registration, dashboard, switches, mappings, dynamic Smart
Groups, remote Scripts, endpoints, events, connector administration, profile,
user/tenant administration, workspace branding, advanced settings, agent setup,
and Super Admin account pages. Advanced settings currently cover email
delivery, the global support inbox, and public sign-up protection.
Authenticated in-app navigation stays within React Router, with the dev server
serving the SPA for direct page loads.
FastAPI serves JSON APIs and downloads; installable agent binaries are streamed
from the latest `agents-v*` GitHub Release through public API endpoints. For a
private repository the API needs a repository-scoped, contents-read GitHub token
in its runtime Secret. Source archives and the connector Python installer are
not served. Site connectors are available as a published Linux Docker image
and a self-contained Windows executable installed as a Windows service; the
latest executable is streamed from a commit-addressed GitHub Release through
the public API download route. Setup APIs and credential management remain
authenticated. The built React app remains the only browser UI for the
ChargePilot management console.
Legacy page GETs redirect to the matching React route.
React admin pages use authenticated, tenant-scoped API data and preserve
server-side authorization and business rules. The responsive left rail groups
routes by operator use case: Fleet, Automation, Connectivity, and Workspace;
account and support controls stay in the rail footer. Navigation groups and
the Branding page's settings and preview sections are keyboard-operable
collapsible disclosures. Tenant admins and Super Admins can set tenant-scoped
light-mode primary-action and text colors. Button labels must meet 4.5:1 contrast
against the primary color; text must meet 4.5:1 on white and the page background.
These colors do not affect dark mode or semantic status colors. The current
route context is shown in the top bar, with light/dark theme parity. Use
`.github/instructions/FRONTEND_DESIGN.md` to place future sections by their
primary user task rather than by implementation layer.
The canonical route inventory, typography scale, color tokens, theme behavior,
responsive decisions, and UI change checklist are in
`.github/instructions/FRONTEND_DESIGN.md`; update that reference with UI
behavior changes so future agents can follow the established design.
The frontend is organized with routing and the authenticated shell in
`frontend/src/app/`, page ownership in `frontend/src/features/`, and reusable
API, type, hook, and component modules in `frontend/src/shared/`. Keep
`frontend/src/App.tsx` as the application entry point and run Vitest route
coverage plus the Python theme regression checks when changing UI behavior.
The Overview refreshes fleet data every 30 seconds while the page is visible,
shows endpoint and switch counts in a responsive summary grid, and lists the
ten most recently seen endpoints first. The Endpoints page refreshes on the
same cadence, shows fleet health counts, supports search, online/offline and
platform filters, and 50- or 100-endpoint pages. It sorts by last report with
missing timestamps last; selecting a device label opens its tenant-scoped
detail drawer. Both views expose the last successful refresh and a manual
refresh action. Agent enrollment defaults the label from
the non-serial computer/model name; mobile agents use a generic model name
rather than a personal device name. Tenant admins, managers, and Super Admins
can edit the separate endpoint display label on the Endpoints page. The
display label remains stable when telemetry hostnames update. ChargePilot does
not collect device serial numbers. The Smart switches page groups LAN
discovery, manual setup, and the searchable/filterable inventory into clear
work areas; card and list views remain available on small screens.
Tenant admins and managers can set their tenant's telemetry reporting cadence
from 5 minutes through 24 hours in Agent setup; Super Admins select a tenant.
Five minutes is the default. The accepted telemetry response supplies the
current interval to agents, and endpoint online/freshness windows account for
the configured cadence. Windows and macOS schedule from the server response;
Android persists the target but WorkManager enforces a 15-minute minimum, and
iOS shows the target without guaranteeing background execution. Telemetry
optionally includes CPU/GPU utilization, used/total memory, and per-volume
disk usage. Unsupported measurements remain unavailable, not zero. The API
retains up to 30 days of metric history, exposed with endpoint details. macOS
CPU telemetry represents whole-host utilization from Mach user/system/idle/nice
counters, not the ChargePilot process. Agent setup presents only the current
EXE, DMG, IPA, and APK release assets from the
public ChargePilot release-metadata API and provides platform
installation guidance from a top-right help action; source archives are not
presented as installers.
The configured switch inventory loads independently of live connector status
refreshes, so a failed device read does not block switch management.
Smart Groups dynamically match enabled, enrolled endpoints within one tenant.
Criteria include platform, device class, numeric OS version, display-name
substring, battery range, charging state, explicit endpoint inclusions or
exclusions, and typed Sensor Script values. Multiple criteria combine with
AND; selected values within one category are alternatives. Membership previews
show online state, script eligibility, missing OS versions, and members
missing at least one fresh sensor value. All four platforms can be group
members, but remote scripts and Sensor Scripts currently target only
Windows/macOS agents at version 0.1.10 or later.

The former fixed, hardcoded sensor catalog and its legacy run workflow remain
only for compatibility. New device attributes use tenant-admin-created Sensor
Scripts at `/sensor-scripts`, which share the encrypted remote-script runner
and store typed per-endpoint values. A Sensor Script has one target (an
endpoint or Smart Group), one immutable key unique within its tenant, and a
string, signed 64-bit integer, boolean, or ISO-8601 date-time result. One-time
and 15-minute-to-7-day schedules are supported; repeating group targets
re-evaluate membership and fan-out is capped at 500 eligible endpoints. Runs
must emit exactly one non-empty stdout value (text is limited to 512
characters); malformed output fails the run without replacing the last
successful value. Run/output history is retained for 30 days; the latest
successful value remains with its Sensor Script until the task or endpoint is
deleted.

Smart Group sensor conditions are limited to ten distinct Sensor Scripts.
String values support equality/contains, integers support equality and
ordering, booleans support equality, and date-times support equality/before/
after. Missing or stale results do not match. Repeating values are fresh for
twice their schedule interval; one-time values are fresh for 24 hours. A
tenant-unique key ensures criteria resolve to one task; v1 does not support
competing assignments or group-priority resolution. Managers can use existing
Sensor Scripts in group criteria but only tenant admins and Super Admins can
create, run, inspect, pause, or delete them. Sensor metadata, target, and
source are immutable after creation; repeating tasks can be paused/resumed.

The `20261230_dynamic_smart_groups.sql` migration disables legacy fixed-sensor
assignments and cancels queued/claimed legacy sensor executions without
deleting history. The subsequent `20261231_sensor_scripts.sql` migration adds
task typing and typed values to an existing PostgreSQL schema; apply it only
after the remote-script and dynamic-Smart-Group migrations. The Sensor Scripts
rollback refuses to proceed while Sensor Scripts or group sensor criteria
remain. Review and back up the database before either schema change.

Tenant admins and Super Admins can create one-time or 15-minute-to-7-day
repeating PowerShell/Python tasks for one enrolled Windows/macOS endpoint or
Smart Group. One-time group tasks fan out to current eligible members;
recurring tasks re-evaluate membership on each interval. Fan-out is limited to
500 eligible endpoints and queued runs are checked against current membership
before an agent can claim them. Script text is encrypted at rest. Runs use
tenant- and endpoint-bound leases, have configurable 10-to-600-second
timeouts, output capped at 256 KiB, and 30-day history retention. Execution
is not sandboxed: Windows runs as the service account (normally LocalSystem),
while macOS runs as the signed-in user while its app/CLI is active. The macOS
menu-bar app must be reporting for script polling; its **Pause reports**
action pauses task polling too, while the CLI can poll independently. Agents
terminate the process tree they can identify at timeout or cancellation;
scripts that deliberately detach child processes may leave them running.
The Endpoints detail drawer can open the Smart Group editor with that endpoint
preselected for inclusion. The same drawer can turn a mapped switch or channel
on/off through the existing authenticated device-state API; connector-assigned
switches remain durably queued and manual actions are audited.
The Site connectors page offers Docker Compose and Windows executable/service
deployment, summarizes enrollment/online status, and allows tenant
admins/managers and Super Admins to rename connectors without changing
credentials or switch assignments. Windows connector releases are unsigned;
the service runs as LocalService and stores its credential under ProgramData
with access limited to SYSTEM, Administrators, and its service identity.
Endpoint detail reports
can be viewed as a chart of battery, CPU, memory, and GPU percentages or as the
existing exact-value table; unavailable metrics are not plotted as zero. Each
mapped switch exposes explicit on/off controls for its configured channel, with
the current state and disabled state shown alongside the automation rule.
Switch onboarding separates device identity, local access, and command routing.
The route picker limits tenant users to enrolled connectors for their tenant;
Super Admins can choose an enrolled connector across tenants and the new device
is assigned to that connector's tenant. Scanning through a connector selects
that route by default. Discovery results and Smart Life key retrieval follow
the shared light/dark theme tokens.
Switches can be configured with device-specific Tuya power and energy readings
through a one-time discovery action. The assigned site connector returns at
most 32 numeric reading candidates, never the complete device status map;
recognized names are suggested, while unknown readings require user selection.
The guided setup lets users choose source units and up to six implied decimal
places per reading, converting raw values such as `591` to `59.1 W` before
storage. Configured meters are polled about once a minute and return normalized
values.
The guided discovery action requires connector version 0.1.4+; regular meter
polling requires connector version 0.1.3+ and the explicit
`20261022_tuya_energy_monitoring.sql` migration for existing PostgreSQL schemas.
Connector version 0.1.5+ uses WebSocket command notifications with HTTPS
claim/result requests; older connector versions continue polling.
The Switches page shows per-device readings and guided meter setup; endpoint
details show each mapped switch's power and energy readings. The Overview has
no aggregate switch-energy section. Power readings older than five minutes are
not presented as live; energy is scoped to the current UTC month with explicit
no-data and partial cumulative-month guidance.
Cumulative energy uses observed monthly deltas from the first sample of each
month; monthly counters use the device's month-to-date value. Power and energy
retain separate valid-sample timestamps so an unavailable datapoint cannot
make the other reading appear fresh.
The mapping wizard advances only on explicit actions and saves only from its
create/save button. It now has four steps: choose an endpoint, choose a switch,
choose a supported use case, then set battery rules. `battery_cycle` retains
the existing threshold-controlled switch behavior; `switch_off_only` disables
automatic turn-on in both the API and UI. `switch_and_shutdown` is limited to
tenant-enrolled Windows/macOS agents and sends a fixed shutdown request only
after a successful switch-off. Windows shows a cancellable 60-second OS
countdown; macOS asks the local user and requires the menu-bar agent to be
running while the Mac is awake. These are best-effort endpoint requests, not a
guarantee that the OS completed shutdown. The rule editor can still disable
automatic turn-on independently in the battery-cycle use case and can enable a
separate charging-completion cutoff.
The charging cutoff uses telemetry's `charging` flag, not `ac_connected`, and
does not replace the ordinary turn-off threshold. Existing mappings can be
edited or deleted; clearing a channel during an edit restores whole-switch
control. The selected use case is returned by mapping and endpoint-detail APIs.
Table text, emphasized cells, and status badges retain readable contrast in
dark mode.
The Site Connectors page offers Docker Compose for Linux and a self-contained
Windows executable installed as a Windows service. Both use the same
one-time enrollment flow. Docker persists its credential in a managed volume;
Windows stores it under ProgramData with access limited to SYSTEM and
Administrators. The Windows build is unsigned. The API no longer serves
connector source archives or the Python installer.
The iOS source project exposes a Shortcuts action for fresh battery reports.
Users can attach it to battery-level and charger-connected personal
automations; iOS may defer or skip those actions, so this does not guarantee
an exact threshold response. The Shortcuts action stores its endpoint
credential in device-only Keychain available after first unlock.
The Set up a device page creates platform-independent enrollment tokens and
lists only the signed-in admin's active tokens. Each admin can hold up to five
active tokens across workspaces; tokens expire after 24 hours and can be
revealed or hidden by their creator until expiry, or revoked earlier.
Expired/revoked tokens are not listed. The raw value is encrypted for reveal
using `CHARGEPILOT_ENCRYPTION_KEY` while its SHA-256 hash remains the exchange
verifier. The Windows service stores its endpoint credential with machine-scoped DPAPI
in an Administrators/SYSTEM-only ProgramData directory and migrates existing
user-scoped Windows enrollment when setup runs elevated. macOS and iOS use
Keychain; Android encrypts the credential with an Android Keystore key. GitHub
Release tags publish Windows, Android, iOS, and macOS binaries. Each platform
is signed when its complete GitHub signing-secret group is configured;
otherwise the release notes and manifest identify that platform's artifact as
unsigned. Development artifacts are not release assets.
Physical-device validation for Android and iOS remains outstanding. Mobile
reports are best-effort. Each enrolled agent can deregister itself and return
to its enrollment UI without reinstalling; Windows offers this in its setup
window and CLI. New enrolled endpoints default to automation enabled
on all four platforms. The worker still requires a fresh sample, a
server-allow-listed platform, and an enabled tenant-safe mapping before it can
create a command.
The macOS SwiftUI menu-bar app configures enrollment and reports every five
minutes while running. Users can pause reporting or opt in to opening the app
at sign-in; it is not a system daemon and does not report during sleep.

## Documentation site

The separate tenant administrator and user documentation app is implemented
under `docs-site/`: Next.js renders published guides from Strapi, whose
PostgreSQL database and workloads are isolated in the `chargepilot-docs`
namespace. GitHub Actions builds and scans the docs images, and the existing
main-branch publisher updates immutable GitOps tags. `agents-v*` releases
require a matching versioned guide in `docs-site/cms/release-notes/`.
The desired public host is `docs-chargepilot.endusercompute.in`; the docs
site is deployed in the separate `chargepilot-docs` namespace. As of
2026-12-29, Argo CD is Synced/Healthy at
`8164681ee238065266535d163a2a387b7beda41b`; the Next.js site and Strapi are
Ready. An Argo-managed HTTPRoute attaches the docs hostname to the public
Gateway, sends `/api` to Strapi, and sends other paths to Next.js. The route is
Accepted with resolved references; the public docs root and `/api/public/guides`
both returned HTTP 200 through Cloudflare. The docs
PostgreSQL PVC is node-local and no independent backup/restore path has been
verified. The first Strapi editor account was not checked; use an authorized
internal port-forward before making CMS edits.
See [DOCS_SITE.md](DOCS_SITE.md) for the architecture, release process, and
deployment and rebuild prerequisites.

## Current primary workflows
1. New Windows and macOS agents exchange a tenant-scoped, reusable 24-hour
   enrollment token for a backend endpoint ID and per-install credential.
   The Windows service protects the credential with machine-scoped DPAPI in a
   SYSTEM/Administrators-only ProgramData directory; macOS uses Keychain.
   Existing Windows agents continue using the legacy shared-token protocol
   until reinstalled with a new enrollment token.
2. API validates the legacy Windows token or resolves the per-install
   credential to its endpoint and tenant. It validates timestamp age/future
   skew, prevents delayed samples from regressing the current snapshot, and
   atomically stores the snapshot plus a
   transactional outbox event in PostgreSQL. Existing UUID-less endpoints are
   retained and linked to a UUID on matching tenant-scoped telemetry.
   Legacy global-token telemetry registers unassigned endpoints only. A Super
   Admin can assign an unassigned endpoint to a tenant; existing legacy agents
   must then use that tenant's token. Newly enrolled devices remain
   tenant-bound to the enrollment token's workspace.
3. The outbox relay publishes events to Kafka in endpoint-key order.
4. Automation consumers evaluate active mappings using battery hysteresis and
   cooldown rules only when the endpoint is enabled, its platform is
   allow-listed, and the sample is no older than the configured automation
   freshness limit. New enrolled endpoints default to automation enabled;
   endpoint eligibility and the platform allow-list remain server-controlled.
   Mappings can disable turn-on independently and can enable a separate
   charging-only cutoff; connector commands remain durable in PostgreSQL.
5. The assigned site connector controls the switch locally and acknowledges;
   resulting events/state are exposed in the UI.
   Endpoint and switch ownership must match before a mapping can be created.
   The dashboard, endpoint list, switch list, and mapping workflow show tenant
   ownership; the Super Admin can assign unassigned endpoints from Endpoints.
6. Users can discover LAN devices through a connector and pair them through SmartLife/Tuya QR login.
7. SmartLife linked devices can be matched to connector discovery results to fill IP and local key fields.
8. The React frontend consumes the API and keeps session cookies; browser-facing
   API/frontend origins are provided by runtime `CHARGEPILOT_API_URL` and
   `CHARGEPILOT_FRONTEND_URL` configuration. JSON login and registration APIs
   establish the browser session. Existing standard-user self-registration
   accepts a tenant-admin/manager-issued legacy one-time code; new managed-role
   invitations are sent by email with a single-use password setup link. Both
   public signup paths additionally require server-verified
   Cloudflare Turnstile before an account or tenant can be created. Super
   Admins manage the Turnstile site/secret pair in Advanced settings; saved
   values override deployment environment values, whose pair remains a
   fallback. The secret is encrypted with `CHARGEPILOT_ENCRYPTION_KEY` and
   never returned. Production registration fails closed when Turnstile keys
   are missing. Tenant signup also requires an effective global or environment
   SMTP configuration and a public frontend origin; newly registered users
   must verify their unique email link before login. Existing
   users and admin-created accounts remain verified. Tenant signup creates
   the tenant and its first admin. Authenticated
   navigation and connector, profile, account, user, tenant, and agent setup
   workflows are React routes. Signed-in users can contact the configured
   support inbox from the React navigation using the tenant's effective SMTP.
   Tenant admins manage their own workspace SMTP override; Super Admins manage
   global SMTP and the support inbox in Advanced settings. The saved support
   inbox overrides `CHARGEPILOT_SUPPORT_RECIPIENT`. Saved SMTP passwords use
   the application encryption key and are never returned by the API. Signed-in
   users can change their own password from the Account page using the
   authenticated auth API.
   Account settings select the user's display time zone from a region-grouped
   IANA time-zone dropdown; timestamps throughout the app follow that choice.
   People & Invites sends role- and tenant-scoped invitations by email with a
   single-use, seven-day setup code. The recipient sets a password before the
   account is created and is signed in after redemption. Invitation codes are
   stored hashed, expire, can be revoked, and are never returned by the admin
   API. Admins can delete invitation records in any state; deleting an accepted
   invitation does not remove its account.
   Signed-in users change their own password alongside profile preferences; the
   legacy `/account` route redirects to `/profile`.

## Current important service modules
- app/services/rule_engine.py — threshold logic and hysteresis
- app/services/tuya_service.py — local device control / discovery
- connector/chargepilot_connector.py — site-side TinyTuya runtime; generic
  switch, plug, and outlet labels are normalized to the default OutletDevice
  profile, matching the app's direct-control path. TinyTuya `status()` reads
  all DPS values without a channel argument; the connector selects the
  requested channel from that response.
- app/services/smartlife_service.py — QR generation and linked-device polling
- app/services/broadcaster.py — SSE updates
- app/services/connector_service.py — connector identity, command queue, lease, and result handling
- app/services/tuya_energy.py — meter-value validation and UTC-month energy accumulation
- app/services/automation_processor.py — asynchronous rule evaluation and command creation
- app/workers.py — transactional-outbox relay and Kafka automation consumer processes

## Service topology and scale status

The deployment now has separate API, outbox-relay, and automation-consumer
processes, a Kafka event log, PostgreSQL transactional state, and independently
deployed site connectors. The API and workers currently share the existing
PostgreSQL schema; domain-database ownership and horizontal database sharding
are not yet implemented. Redis is not enabled because token/rule caching has
not been shown to be a measured bottleneck.

The delivery pipeline is split between `.github/workflows/ci.yml` (Python
tests/lint, frontend lint/build, component change detection, and affected
container build/scan jobs), `.github/workflows/publish-deploy.yml` (latest-main
API/frontend change detection, multi-platform Docker Hub publication, image
security scans, and selective ArgoCD tag updates), and
`.github/workflows/connector-multiarch.yml` (connector image build, scan, and
multi-platform publication) plus
`.github/workflows/connector-windows.yml` (Windows executable packaging and
commit-addressed GitHub Release publication). Trivy checks created images for
OS/library vulnerabilities and secrets; published AMD64 and ARM64 images are
scanned by digest before deployment tags advance. API and frontend images use
separate repositories and immutable
`endusercompute/chargepilot-api:sha-<full-commit-sha>` and
`endusercompute/chargepilot-frontend:sha-<full-commit-sha>` tags. The k3s
manifests under `deploy/k3s/` configure Istio routes for
`console-chargepilot.endusercompute.in` and `api-chargepilot.endusercompute.in`;
runtime frontend and API origins use HTTPS on those hosts. ArgoCD bootstrapping
is under `deploy/argocd/`.
The Connectors page offers the published Docker image and Windows executable.
The API does not distribute connector source archives or a Python installer.
The checked-in k3s PostgreSQL and Kafka services are single-replica,
single-node starting components and are not highly available.

The capacity goal is 10 million registered endpoints and 1 million active
telemetry sources. The repository includes a guarded, temporary PostgreSQL
dataset test above 10 million rows and a configurable k6 live-ingestion
scenario. These are validation tools, not evidence that this checkout has
passed a 10-million-device production load test. Production capacity requires
measurement on representative, provisioned multi-node Kafka and horizontally
sharded PostgreSQL infrastructure before setting throughput or SLO claims.

## Current known implementation risks
- bearer-token validation remains intentionally minimal
- configure Cloudflare edge rate limits for public auth paths in addition to
  Turnstile; the app validates challenge tokens and browser origins but does
  not maintain a distributed login-rate counter
- the database bootstrap uses `create_all()` plus compatibility SQL, not
  versioned Alembic revisions; schema changes need a reviewed migration plan
- the Tuya energy fields require the explicit migration under `deploy/migrations/`
  for existing production databases; `create_all()` is not the upgrade path
- device payloads vary by Tuya firmware and hardware model
- SmartLife QR tokens may expire or respond invalidly; the system refreshes QR automatically when needed
- local keys and session data are sensitive and should never be committed to source control
- keep `CHARGEPILOT_ENCRYPTION_KEY` stable and backed up; it protects stored device local keys
- the cloud server does not scan or route to private device LANs; use a healthy connector and explicit device assignment
- Kafka delivery is at-least-once. Event processing has a processed-event
  guard; validate retries, dead-letter handling, and physical command
  idempotency in staging before increasing worker concurrency.
- endpoint and automation data still use one PostgreSQL database. The current
  schema/index set is not a demonstrated 10-million-device deployment.
- PostgreSQL should stay private with no published host port. In a single
  Compose project the database hostname is the service name `db`; if Portainer
  deploys app and database as separate stacks, attach both to the same
  user-defined external network and give the database the `db` network alias.

The full connector design, operational contract, and deployment plan is
documented in [CLOUD_CONNECTOR_ARCHITECTURE.md](CLOUD_CONNECTOR_ARCHITECTURE.md).

## Remaining platform-agent validation

Android and iOS source projects are implemented in the private repository.
Their installable APK and IPA releases are available through ChargePilot
**Set up a device**. Android has a debug APK build and emulator smoke test; iOS has an
unsigned device IPA build and simulator smoke test. Physical-device validation
and actual signed release publication remain follow-up work. Their platform values are
accepted by the shared enrollment and telemetry APIs by default. Read
[platform-agents/README.md](platform-agents/README.md) and
[platform-agents/SERVER_SIDE_CONFIG.md](platform-agents/SERVER_SIDE_CONFIG.md)
for the implemented API contract, rollout controls, and client-specific
constraints. Mobile reports remain subject to server-side freshness gates; do
not claim reliable background reporting.

The current schema keeps the legacy Windows payload compatible while allowing
optional IP/AC metadata, platform and device-class metadata, and an
installation UUID. New clients must use the reusable tenant-scoped enrollment
token and per-install credentials, not the shared Windows token. Enrollment
and telemetry accept all four platforms by default. Android has been
smoke-tested on an emulator; Android and iOS have not been physically
validated, and the current iOS development artifact is unsigned. Tagged
releases publish each platform whether or not signing is configured; per-platform
signing status is recorded in the release manifest. Automation defaults to all
four platforms and remains subject to the server allow-list and freshness gate.

## Persistent implementation guidance
- Always post a concise completion update by default, reporting the work done,
  actual validation results, and whether it was committed, pushed, or deployed.
- Preserve ChargePilot product terminology and business rules. Keep React as
  the only browser UI; add JSON API operations before changing user-facing
  workflows. Keep pages responsive and aligned in both light and dark themes.
- Prefer concrete, repository-grounded changes with working backend
  integration; do not add mock data, dead-end controls, unrelated features, or
  a separate replacement backend.
- For deployment diagnosis, check the effective `CHARGEPILOT_DATABASE_URL`
  host without exposing its credentials, then verify DNS and PostgreSQL
  readiness from a temporary container on the app's Docker network. Never
  hardcode a container IP or publish PostgreSQL just to make the connection
  work.
- Pytest must always use its isolated SQLite database. `tests/conftest.py`
  intentionally overrides database settings before application imports so
  developer or production environment variables cannot send tests to a real
  database.
- Give operators safe, copyable commands and explain what each result means.
  Keep credentials and database URLs out of logs, screenshots, and shared
  diagnostics.

## Instructions for future AI builds
Use the special docs under .github/instructions as the canonical source of truth for product, technical design, architecture, and deployment contexts. When rebuilding, do not assume the app is only a battery rule engine; it has a SmartLife/Tuya onboarding architecture as well.
