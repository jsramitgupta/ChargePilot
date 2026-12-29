# Product Requirements Document

## 1. Product vision

ChargePilot is a local-first automation platform with telemetry clients for
Windows, macOS, Android, and iOS devices. Windows and macOS agents are
device-validated; Android and iOS builds are published for development, with
physical-device validation and signed store distribution still outstanding. The
cloud-hosted control plane monitors battery state and routes switch commands
through a site connector on the same LAN as Tuya devices. Device control
remains local and does not require Tuya cloud control.

This PRD preserves the core battery-automation product requirements; it is not
the full inventory of current console features. Dynamic Smart Groups, remote
Scripts, Sensor Scripts, workspace branding, and their shipped permissions and
behavior are documented in [CURRENT_STATE.md](CURRENT_STATE.md),
[API_SPEC.md](API_SPEC.md), and [ARCHITECTURE.md](ARCHITECTURE.md). Absence
from this baseline PRD does not mean a feature is unimplemented.

The current product state extends the original battery automation idea with a missing but important layer: discovering and registering local Tuya devices via LAN scan, and optionally linking devices through the SmartLife/Tuya QR login flow when the user needs a local key or wants to import a device that was previously paired via the mobile app.

## 2. Problem statement

Users want an automatic way to manage battery-powered devices in a safe, energy-aware pattern:

- turn on power when the battery is low
- turn off power when the battery is high enough
- keep behavior local to the LAN and avoid cloud dependence for day-to-day automation
- recover device details even when a device is not discoverable by IP alone

The codebase addresses this with:

- platform-aware telemetry ingestion from endpoint agents
- endpoint-to-device mapping for automation targets
- local Tuya switch discovery and control over the LAN
- outbound-HTTPS site connectors for cloud-to-private-LAN control
- durable desired-state commands, acknowledgements, expiry, and connector health
- SmartLife/Tuya QR login support for retrieving linked devices and local keys
- hysteresis-based threshold decisions and event logging

## 3. Target users

### Primary user

A self-hosting user with one or more battery-powered devices, a local Tuya-compatible smart switch or plug, and a desire to automate charging behavior without depending on a cloud app or SaaS backend.

### Secondary users

- home-lab and office users who want local automation
- users managing multiple switches or plugs on a local network
- users who own devices that are only visible after a SmartLife/Tuya pairing or QR login
- admins who want a lightweight dashboard and event log for troubleshooting

## 4. Core user goals

1. Send supported device battery telemetry to a local or cloud-hosted ChargePilot server.
2. Identify or import the local switch or plug for a mapped endpoint.
3. Discover devices available on the LAN or recover them from a SmartLife linked-device session.
4. Auto-match discovered devices with SmartLife session state to populate local keys and IP addresses.
5. Automatically turn a switch on or off based on battery thresholds and cooldown rules.
6. Inspect endpoint, device, mapping, and event state from the dashboard or API.

## 5. Current product scope

### 5.1 Telemetry ingestion

- The system accepts authenticated telemetry from Windows, macOS, Android,
  and iOS agents using per-install enrollment credentials. The legacy shared
  token remains Windows-only.
- Payload includes hostname, IP, battery percentage, charging status, AC status, switch state, timestamp, and agent version.
- The app records the latest battery state per endpoint and uses it to evaluate mappings.
- Stale telemetry is rejected, and invalid bearer tokens are rejected.

### 5.2 Local discovery and switch registration

- Users can run a LAN scan to discover Tuya devices on the local network.
- Discovered devices are shown in a device wizard for manual review and addition.
- Device forms accept name, device ID, IP, protocol version, channel count, and local key.
- Users can bulk auto-match local keys and IPs from the SmartLife session.

### 5.3 SmartLife/Tuya QR login flow

- Users can enter a SmartLife user ID and choose a QR scheme such as SmartLife or TuyaSmart.
- The app generates a QR image and returns it to the client.
- The user scans it in the SmartLife app.
- The app polls for linked devices and matches them to LAN-discovered devices.
- If the QR token is expired or invalid immediately, the server refreshes the QR automatically and returns the new payload without requiring the user to click retry manually.

### 5.4 Device mapping and automation

- An endpoint can be mapped to a device and optionally a specific channel.
- Each mapping carries `on_threshold`, `off_threshold`, and a cooldown interval.
- The rule engine makes a state decision based on the battery and the last state-change timestamp.
- Both direct switch actions and battery-driven automation are supported.
- When a device has an assigned connector, rule actions are persisted as
  commands and state is updated only after connector acknowledgement.

### 5.5 Cloud connector

- Each physical switch LAN has an always-on site connector.
- A tenant administrator enrolls it with a short-lived, single-use code.
- The connector makes outbound HTTPS requests; no public site listener,
  inbound port-forward, VPN, or broker is required for the first release.
- Devices are explicitly assigned to one connector, and connectors may access
  only assigned devices in their tenant.
- The connector handles local discovery and allowlisted desired-state device
  control, then reports results to ChargePilot.
- PostgreSQL persists commands so app restarts and reconnects do not lose work.
- Commands use IDs, expiry, leases, bounded retries, and idempotent set-state
  semantics; blind toggles are not accepted.

### 5.6 Operational visibility

- The React dashboard shows devices, endpoints, mappings, and events.
- Event logs capture decision reasons and success/failure status.
- SSE streaming is available for real-time update pushes to UI clients.
- The Connectors page exposes enrollment and heartbeat health; switch cards
  show connector assignment and pending command state.

## 6. Functional requirements

### 6.1 Authentication and safety

- The app requires a bearer token for endpoint telemetry.
- The backend validates bearer data before accepting telemetry.
- Device actions should fail gracefully and leave an event trail even when control fails.

### 6.2 Local-control requirements

- Tuya state changes are performed by local-device access, not by cloud automation.
- The app supports channel-specific operations and nested DPS extraction.
- Device keys, IPs, and protocol metadata are required for local control to work reliably.
- Local keys are encrypted at rest using the existing
  `CHARGEPILOT_ENCRYPTION_KEY` setting. Do not change its name or format.

### 6.3 Connector requirements

- Connector credentials are separate from endpoint enrollment credentials and are
  revocable and tenant-scoped.
- Connector identity and command-result authorization are enforced on every
  request.
- Only registered-device operations are accepted; no arbitrary host/IP
  execution interface is exposed.
- A disconnected connector, timeout, rejected local operation, or expired
  command is surfaced as pending/failure, never as success.
- Preserve existing PowerShell agent configuration and telemetry contracts.

### 6.4 SmartLife credentials and device import

- QR generation must support PNG-first output with SVG fallback.
- QR payloads must embed the correct app-visible scheme (for example `smartlife--qrLogin?token=` or `tuyaSmart--qrLogin?token=`).
- The flow must persist session state long enough to match linked devices after scanning.
- The frontend should surface success/error info without blocking the user with browser alerts.

### 6.5 UX requirements

- The device wizard must support scanning, SmartLife login, device matching, and add-switch flows in one interface.
- AJAX responses should allow the UI to render refreshed QR payloads and update state without complete page reloads.
- Toasts should communicate status, warnings, and refresh actions clearly.

## 7. Non-functional requirements

### Security

- Secrets and local keys must be stored outside source control, ideally in environment variables or a local `.env` file.
- The SmartLife session should not be committed to source control.
- The app should not assume network trust beyond the local environment.

### Reliability

- Device discovery and control should be tolerant of missing metadata and transient API issues.
- The QR flow must degrade gracefully when the provider response is partial or expired.
- Telemetry should continue to work even if the battery agent is restarted or the network changes.

### Maintainability

- Core battery logic should remain separate from local-Tuya integration logic.
- SmartLife-specific code should stay isolated in a service layer.
- Dashboard behavior should remain simple enough to reason about without a separate frontend framework.

### Performance and scale

- Capacity goal: 10 million registered endpoints and 1 million active agents.
- The API must acknowledge only after atomically persisting the endpoint
  snapshot and telemetry outbox record; rules and switch work execute
  asynchronously through Kafka consumers.
- Telemetry order is partitioned by endpoint identity; consumers must be
  idempotent under at-least-once delivery.
- Discovery and QR polling are bounded and must not block telemetry workers.
- Capacity is not established until tested on provisioned staging hardware;
  the single-node Compose deployment is for development only.
- Scale validation includes a temporary PostgreSQL dataset above 10 million
  rows and configurable k6 telemetry load; report actual results rather than
  assuming the target has been met.

## 8. Constraints and assumptions

- This is a self-hosted, local-first system rather than a SaaS product.
- LAN access is required for device discovery and state changes.
- Local Tuya control depends on correct device IP, protocol version, and local key metadata.
- SmartLife QR login relies on the mobile app flow and provider TTL values, which can vary by response.
- The API, transactional-outbox relay, and Kafka automation consumer are
  independent deployment roles. They currently share a PostgreSQL schema;
  service-owned databases, sharding, and 10M performance remain future work.

## 9. Success criteria

The product is considered successful when:

- supported devices send telemetry to the app reliably within their platform's
  background execution limits
- the server updates endpoint state and evaluates mappings
- a smart switch toggles according to battery thresholds with hysteresis and cooldown rules
- a user can discover a device locally and add it from the wizard
- a user can log in via SmartLife QR, fetch linked devices, and auto-fill local key and IP values
- future rebuilds can recreate the same architecture without reverse-engineering the app
- telemetry processing is durably decoupled from HTTP acceptance and idempotent
  across worker retries
- the scale harness can construct/query more than 10 million synthetic records
  and a provisioned staging run records reproducible 1M-active throughput

## 10. Key findings captured from the implementation

The current implementation shows that the project has matured from a basic battery rule engine into a hybrid product:

- it is still fundamentally a local battery automation engine
- it now also includes a LAN-discovery and SmartLife metadata onboarding path
- the main risk is device-specific behavior, especially QR expiry, local key extraction, and Tuya protocol variations
- operational UX matters: a user should be able to scan a QR, fetch devices, and auto-match them without manual debugging

This is the product model that future Claude-driven rebuilds should preserve.

## 11. Cross-platform telemetry status

The backend now supports a backward-compatible platform-aware telemetry
schema, tenant-scoped reusable 24-hour enrollment tokens, hash-only
per-install credentials, credential revocation, stale/future timestamp
handling, all-platform automation defaults, and a server freshness gate.
Windows PowerShell and macOS Swift agents are validated;
Android Kotlin/Compose and iOS SwiftUI clients use the same enrollment and
telemetry contract. Tagged GitHub releases publish Windows, Android, iOS, and
macOS installable builds; source archives are not distributed. Each platform
is signed when its complete signing-secret group is configured and otherwise
published unsigned; the release manifest records each platform's signing
status. Existing Windows shared-token agents remain compatible during
migration.

The authenticated **Set up a device** page lists installable binaries served
through the ChargePilot API and gives platform-specific install guidance.
Source projects require repository access. Android has an emulator smoke test,
but still requires
physical-device validation; iOS has a simulator smoke test, but an unsigned
IPA requires signing and provisioning before installation. macOS reports only
while awake and running; no mobile client guarantees a real-time reporting
interval. Automation is enabled by default for all platforms but remains
subject to server-side freshness, tenant, mapping, and platform-policy checks.
Mobile reporting remains best-effort.
