# ChargePilot Project Reference Pack

This directory is the project reference pack. It records implemented behavior
and approved design constraints; future work is labeled so it is not mistaken
for an existing API or runtime feature.

## Included reference documents

- [Repository-wide Copilot instructions](../copilot-instructions.md) — shared
  coding, product-safety, testing, and deployment guardrails.
- [Generic agent instructions](../../AGENTS.md) — entrypoint for coding agents
  that use the `AGENTS.md` convention.
- [Claude and coding-agent context](../../CLAUDE.md) — concise product summary
  and links to the current source-of-truth documents.
- [Mandatory ChargePilot Development workflow](../skills/chargepilot-development/SKILL.md)
  — required for every implementation, validation, and delivery task.
- [Task workflows](../skills/) — frontend design, documentation maintenance,
  and k3s validation procedures.
- [CURRENT_STATE.md](CURRENT_STATE.md) — current implementation and persistent project guidance.
- [ARCHITECTURE.md](ARCHITECTURE.md) — architecture, runtime boundaries, and current module layout.
- [FRONTEND_DESIGN.md](FRONTEND_DESIGN.md) — browser routes, visual decisions, typography, theme behavior, and UI change checklist.
- [DOCS_SITE.md](DOCS_SITE.md) — separate Next.js/Strapi help site, content rules, release synchronization, and deployment prerequisites.
- [CLOUD_CONNECTOR_ARCHITECTURE.md](CLOUD_CONNECTOR_ARCHITECTURE.md) — canonical cloud-to-site control architecture and rollout design.
- [PRD.md](PRD.md) — core product intent and requirements; later shipped scope is
  indexed in `CURRENT_STATE.md` and specified in `API_SPEC.md`.
- [TLD.md](TLD.md) — foundational technical design; current runtime details
  and later capabilities are in `ARCHITECTURE.md` and `CURRENT_STATE.md`.
- [API_SPEC.md](API_SPEC.md) — the current API surface and payload contracts.
- [DEPLOYMENT.md](DEPLOYMENT.md) — environment, Docker, and runtime setup notes.
- [DOCS_SITE.instructions.md](DOCS_SITE.instructions.md) — automatically
  applies to documentation site implementation files.
- [k3s live setup and rebuild notes](../../deploy/k3s/README.md) — dated live
  ChargePilot cluster snapshot, Kubernetes topology, and AI-agent recovery guide.
- [RUNBOOK.md](RUNBOOK.md) — debugging, validation, and operational checklist.
- [platform-agents/README.md](platform-agents/README.md) — cross-platform
  telemetry status and remaining native client streams.
- [platform-agents/SERVER_SIDE_CONFIG.md](platform-agents/SERVER_SIDE_CONFIG.md)
  — implemented enrollment/telemetry contract and remaining rollout work.

## What this codebase does now

The implemented product is a cloud-capable, local-first battery automation
platform. Windows PowerShell and macOS agents are device-validated; Android
and iOS source projects are implemented. The artifact workflow builds a
self-contained .NET Windows service executable with setup UI/CLI, Android
APK, iOS IPA, and macOS DMG. An `agents-v*` tag publishes the builds to a
GitHub Release; each platform is signed when its complete signing-secret group
is configured, and is identified as unsigned otherwise. The Windows executable
supports cross-publishing from macOS; Windows service runtime validation
remains pending.
Android has an emulator smoke test; iOS has a simulator smoke test. Physical-device
validation and signed store distribution remain pending. The current product
includes:

- Battery telemetry from Windows, macOS, Android, and iOS endpoint agents
- enrolled macOS battery telemetry via a SwiftUI menu-bar app and CLI, with
  per-install credentials, explicit user labels, and an optional login item
- Android Kotlin/Compose and iOS SwiftUI telemetry apps with secure per-install
  credential storage; development builds are published, while signed store
  releases and physical-device validation remain outstanding
- platform-aware telemetry, endpoint enrollment, credential revocation, and
  server-enforced all-platform automation defaults with freshness gates
- endpoint-to-device mappings and automation rules
- connector-based Tuya discovery and state control over the LAN
- opt-in Tuya meter telemetry; other IoT telemetry sources and control
  platforms are not yet implemented
- PostgreSQL transactional outbox and command delivery, Kafka telemetry events,
  and tenant-scoped connector enrollment
- a SmartLife/Tuya QR login flow for linked-device recovery and local key matching
- tenant-scoped dynamic Smart Groups that match endpoint characteristics and
  fresh typed Sensor Script values
- administrator-authorized (tenant admins and Super Admins), scheduled
  PowerShell/Python tasks for enrolled Windows/macOS agents, with captured run
  status and bounded output; typed Sensor Scripts use the same authorized
  runner for device attributes
- tenant-scoped light-mode branding controls, with the editor usable in both
  app themes
- a wizard-based device onboarding flow using AJAX and local session state
- SSE-driven UI updates and current-state refreshes

Installable agent binaries are streamed through the ChargePilot API when
requested. A private repository requires a server-side, contents-read GitHub
token. Site connectors are available as a multi-architecture Linux Docker
image and a self-contained Windows executable installed as a Windows service.
Windows builds are published to commit-addressed GitHub Releases and streamed
through the ChargePilot API. Connector and agent source archives are not
distributed.

## Reading guidance

Start with [CURRENT_STATE.md](CURRENT_STATE.md), then read only the relevant
reference for the files being changed. Use [API_SPEC.md](API_SPEC.md) for the
live HTTP contract and [CLOUD_CONNECTOR_ARCHITECTURE.md](CLOUD_CONNECTOR_ARCHITECTURE.md)
for the authoritative cloud-to-LAN control boundary and the clearly labeled
proposal for future multi-provider telemetry/control. Platform-agent documents
include both implemented status/contract references and platform-specific
design proposals. Use `platform-agents/README.md` and
`platform-agents/SERVER_SIDE_CONFIG.md` for shipped status; do not treat
proposals in platform PRD, architecture, or TLD documents as permission to
change the current server contract without a separately reviewed backend
change.

## Current implementation facts captured from the repo

- Runtime stack: Python 3.15 production image (Python 3.12+ supported for local
  development), FastAPI, SQLAlchemy 2.x, PostgreSQL, Kafka/aiokafka,
  TinyTuya, tuya-device-sharing-sdk, pytest.
- App entrypoint: `app/main.py` registers JSON APIs, proxies allow-listed
  installable agent binaries, serves the small Windows installer, and
  redirects legacy page paths to React routes.
- Settings prefix: `CHARGEPILOT_` via `app/core/config.py`.
- Database bootstrap: `create_db_and_tables()` runs on startup and ensures missing columns are added.
- Telemetry auth: the current bearer token remains available for backward-compatible Windows telemetry; enrolled
platforms use tenant-bound, hash-only per-install credentials. Accepted
events use a PostgreSQL outbox and Kafka before asynchronous rule processing.
- API, outbox relay, and automation consumer are separate deployment roles but
  still share the PostgreSQL schema; database sharding is not implemented.
- Scale target: 10 million registered and 1 million active telemetry sources.
  `scripts/scale_test.py` and `tests/scale_telemetry.js` are test harnesses, not
  proof of target-scale throughput.
- SmartLife flow: `app/services/smartlife_service.py` generates QR images, polls login results, saves session state, and refreshes QR on immediate expiry.
- Rule defaults: `on_threshold=79`, `off_threshold=99`, `minimum_state_change_interval=300`.
- Device discovery: the wizard can scan on the ChargePilot server network or delegate discovery to an online site connector; both paths omit local keys.
- Connector deployment: the authenticated Site Connectors page offers Docker
  Compose (Linux amd64/arm64) and a self-contained Windows executable/service;
  source archives and the Python installer are not distributed.
- UI pattern: React, TypeScript, and Tailwind provide the full browser UI; FastAPI exposes JSON APIs and file downloads. Frontend design and theme decisions are documented in [FRONTEND_DESIGN.md](FRONTEND_DESIGN.md).
- The separate public help site is built with Next.js and Strapi in
  `docs-site/`; it is not the ChargePilot management console. Its initial
  deployment is live in the separate `chargepilot-docs` namespace.

## File map relevant to AI understanding

```text
app/main.py                  # API bootstrap, router registration, downloads, SPA routing
app/api/                     # JSON API routers
app/core/                    # settings, database, authorization, and security
app/models/                  # SQLAlchemy persistence models
app/schemas/                 # Pydantic request/response schemas
app/services/                # automation, connector, Tuya, SmartLife, and support logic
app/workers.py               # telemetry outbox relay and Kafka automation consumer
connector/                   # site-LAN connector runtime and packaging
agent/                       # Windows, macOS, Android, and iOS telemetry agents
frontend/src/app/            # React routes, authenticated shell, and theme
frontend/src/features/       # feature-owned pages and components
frontend/src/shared/         # shared API, types, hooks, and UI
frontend/src/App.tsx         # compatibility application entry point
frontend/src/main.tsx        # frontend bootstrap
frontend/src/index.css       # shared/light theme and layout styles
frontend/src/theme.css       # dark theme overrides
tests/                       # Python unit and API tests
deploy/k3s/                  # Kubernetes, PostgreSQL, Kafka, and Istio resources
deploy/argocd/               # ArgoCD application
.github/workflows/           # CI, image publishing/scanning, and GitOps updates
scripts/                     # scale and operational scripts
tests/scale_telemetry.js     # configurable k6 live-ingestion scenario
```

## Current status

The repository is a local-first product with an event-driven telemetry path,
separate API/relay/automation deployment roles, and expanded onboarding.
Compose is a development topology; production scale requires a secured
multi-node Kafka deployment and horizontally scalable PostgreSQL design
validated by staging benchmarks. The connector architecture document is the
authority for cloud-to-site connectivity.

## Clean-room rebuild guidance

No rebuild is implied. If a clean-room rebuild is explicitly requested, use the
current source and references above to reconstruct the implemented contract,
including tenant isolation, all four enrollment platforms, asynchronous
automation, connector-routed Tuya control, SmartLife/LAN identity boundaries,
dynamic Smart Groups, Scripts and Sensor Scripts, workspace branding, and the
documented migration/deployment process. Do not treat old phased build plans
as a feature roadmap or as evidence that shipped capabilities are missing.
