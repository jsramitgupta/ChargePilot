---
name: chargepilot-development
description: Required implementation, validation, and delivery workflow for every ChargePilot development task.
---

# ChargePilot Development

Use this workflow for every ChargePilot feature, bug fix, refactor, test,
documentation, configuration, or deployment change. This baseline is mandatory
even when another domain-specific skill also applies.

## Before editing

1. Read `.github/copilot-instructions.md`, `.github/instructions/README.md`,
   `.github/instructions/CURRENT_STATE.md`, and only the architecture, API,
   deployment, or frontend references relevant to the requested files.
2. Load and follow the applicable focused workflow as well: frontend design,
   docs content maintenance, or k3s validation.
3. Inspect the worktree and nearby implementation/tests. Preserve user changes,
   compatibility paths, tenant boundaries, and server-authoritative behavior.
   Make the smallest complete change; do not remove code based on age or naming.

## Implementation and validation

- Implement the requested behavior at its authoritative layer. Keep API
  authorization in the backend, UI state/errors explicit, and secrets out of
  browser configuration, logs, and diagnostics.
- For Python changes, run the focused tests with
  `.venv/bin/python -m pytest -q <relevant-tests>` and lint with
  `.venv/bin/ruff check app tests`. Tests must use the isolated SQLite
  configuration in `tests/conftest.py`.
- For frontend changes, run `npm --prefix frontend run test`,
  `npm --prefix frontend run lint`, and `npm --prefix frontend run build`.
- For documentation-site changes, run the docs frontend lint and build plus
  the CMS build documented in `docs-site/README.md`. Restore locked
  dependencies with `npm ci` only when needed; do not change manifests merely
  to work around a local dependency problem.
- For Kubernetes manifest changes, render with
  `kubectl kustomize deploy/k3s`. Before any live cluster operation, read
  `.github/instructions/DEPLOYMENT.md` and the k3s validation skill, confirm
  the current context, and stay within the user's explicit authorization.
- Finish with `git diff --check`, review the final diff and status, and report
  exact validation commands/results and anything not run. Do not claim that a
  deployment or Argo CD rollout succeeded without checking it.

## Delivery boundaries

Do not commit, push, deploy, mutate shared infrastructure, or change live
images unless the user explicitly requests that action. For requested
production updates, use the repository's CI image-publish and GitOps path;
never apply manifests or edit deployed image tags as a shortcut. Preserve
existing secrets and encryption keys. Treat schema changes as migrations with
a reviewed backup, upgrade, and rollback path.

## Example

For a frontend settings change, read the current state and frontend design
reference, follow the frontend design skill, implement the route and API-backed
behavior, add a focused regression test, then run the frontend test, lint, and
build commands above. If the task also requests deployment, use the k3s
validation skill and verify the CI/GitOps rollout before reporting success.
