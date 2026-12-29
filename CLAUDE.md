# ChargePilot AI coding context

This is a short product entrypoint for Claude and other coding agents, not a
from-scratch build plan. Keep implementation details in the referenced
documents so agent guidance does not drift from the shipped product.

## Read first

1. [Repository-wide Copilot instructions](.github/copilot-instructions.md)
2. [Project reference index](.github/instructions/README.md)
3. [Current implementation state](.github/instructions/CURRENT_STATE.md)
4. The specific [architecture](.github/instructions/ARCHITECTURE.md),
   [API](.github/instructions/API_SPEC.md),
   [deployment](.github/instructions/DEPLOYMENT.md), or
   [frontend design](.github/instructions/FRONTEND_DESIGN.md) reference for
   the files being changed
5. The relevant workflow in [.github/skills/](.github/skills/) when the task
   concerns frontend design, documentation, or k3s validation

For the documentation site, also follow
[DOCS_SITE.instructions.md](.github/instructions/DOCS_SITE.instructions.md)
and its framework-specific
[web agent rules](docs-site/web/AGENTS.md).

## Product and architecture

ChargePilot is a local-first, cloud-capable endpoint and battery automation
platform. FastAPI exposes the JSON API; the React, TypeScript, and Tailwind
console is the only management UI. A site connector on each Tuya LAN handles
local discovery and device control. The API, transactional-outbox relay, and
Kafka automation consumer use the shared PostgreSQL schema; this deployment
has not demonstrated the 10-million-endpoint or 1-million-active scale
targets.

The product includes tenant-scoped dynamic Smart Groups, remote PowerShell and
Python Scripts, typed Sensor Scripts, platform-aware endpoint enrollment,
connector-routed switch control, and tenant-scoped light-mode branding. Read
the current-state and API references for their permissions, eligibility,
freshness, output, and retention rules rather than duplicating those contracts
here.

## Invariants to preserve

- Keep battery hysteresis, cooldown, sample freshness, platform eligibility,
  and automation decisions server-authoritative.
- Enforce tenant ownership in APIs and workers; hiding a UI control is not
  authorization.
- Cloud-hosted Tuya operations go through the endpoint's assigned site
  connector. SmartLife pairing supplies local keys for matching only; device
  identity and network/protocol metadata come from LAN discovery or explicit
  manual entry.
- Remote scripts are unsandboxed and run with the agent account's privileges.
  Preserve existing role checks, platform/version eligibility, bounded
  fan-out, run status, and output rules.
- Preserve the Windows legacy telemetry compatibility path and the current
  per-install enrollment contract for all four platforms. Windows/macOS are
  device-validated; Android/iOS builds have emulator/simulator checks but
  physical-device validation and signed store distribution remain outstanding.
- Never commit credentials, local keys, SmartLife sessions, or customer data.
  Preserve `CHARGEPILOT_ENCRYPTION_KEY`.
- Schema changes need a reviewed backup, upgrade, and rollback path. Startup
  `create_all()` and compatibility SQL are not production migrations.

## Repository map

- `app/` — FastAPI APIs, models, services, and workers
- `frontend/src/app/` and `frontend/src/features/` — console shell and pages
- `agent/` — Windows, macOS, Android, and iOS endpoint clients
- `connector/` — site-side TinyTuya runtime and packaging
- `docs-site/` — separate Next.js/Strapi public help site
- `deploy/` — database migrations, k3s manifests, and Argo CD application
- `.github/instructions/` — authoritative product, architecture, API, design,
  deployment, and runbook references

## Validation and cleanup

- Run focused Python tests with the isolated database configured by
  `tests/conftest.py`; do not let tests inherit a developer or production
  database URL.
- For frontend changes, use `npm --prefix frontend run test`,
  `npm --prefix frontend run lint`, and `npm --prefix frontend run build`.
- For documentation-site changes, use the commands in `docs-site/README.md`.
- For requested local-cluster validation, follow
  `.github/skills/k3s-validation/SKILL.md`, confirm the current context, and
  prefer the CI/GitOps image-promotion path.
- Do not delete or refactor code based only on age or naming. Verify references,
  tests, compatibility routes, and migration behavior first; retain intentional
  legacy paths unless their removal is explicitly reviewed.
