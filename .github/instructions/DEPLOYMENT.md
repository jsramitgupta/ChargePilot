# Deployment Guide

## 1. Deployment model

The cloud control plane runs a FastAPI management/API service, a PostgreSQL
transactional store, a Kafka broker, a transactional-outbox relay, and
independent automation consumers. The local Compose broker is a single-node
development configuration. Production requires an appropriately secured and
replicated Kafka service plus a PostgreSQL deployment sized for the measured
workload. Deploy one ChargePilot site connector on an always-on host at each
physical LAN containing Tuya devices.

The connector initiates outbound HTTPS connections to ChargePilot and performs
TinyTuya discovery/control locally. Do not expose a site listener or route the
cloud app directly into the device LAN.

## Local Colima validation cluster

The local development cluster used for the 2026-12-29 validation runs in
Colima's `default` profile with Kubernetes context `colima`. Confirm the active
context before running commands:

```bash
kubectl config current-context
kubectl -n argocd get application chargepilot
kubectl -n chargepilot get deployments,statefulsets,pods,pvc -o wide
```

Do not silently switch contexts. The local Colima Gateway API address may not
be reachable directly from the macOS host; a Kubernetes port-forward can
distinguish host networking from an in-cluster application failure. See
[`deploy/k3s/README.md`](../../deploy/k3s/README.md) for the current local
cluster snapshot and route limitations.

## Remote Linux validation host

For user-authorized validation on the deployed Linux server, configure a
local SSH alias named `chargepilot-k3s` in `~/.ssh/config`. Keep its actual
hostname/IP and identity details out of this repository. When a task requires
checking Linux-specific shell behavior, Docker, or the k3s cluster, connect
with the existing local SSH key or SSH configuration:

```bash
ssh chargepilot-k3s
```

Use the host for task-relevant validation only. Prefer read-only inspection
commands for cluster and deployment checks (for example, `kubectl get`,
`kubectl describe`, `kubectl logs`, and Docker status/image inspection). Do not
print or copy secrets from the host. Never save passwords, private keys, or
tokens in this repository. The deployed k3s cluster may be used for
development integration checks, but it is shared infrastructure, not a
disposable local cluster. Do not use it for destructive tests or modify
workloads, persistent data, or cluster configuration unless the user
explicitly requests that specific operation.

For a requested application update, prefer the established GitHub Actions
image publish and GitOps manifest update workflow. Do not manually set image
tags or apply manifests unless the user specifically requests a direct
operational change. Validate the resulting rollout with read-only status,
image, and pod checks. The standing authorization to validate alone does not
authorize deployments, restarts, data changes, or other operational
mutations.

## 2. Prerequisites

- Python 3.12+ for local installs; production images use Python 3.15, the latest
  stable release (Python does not designate formal LTS releases)
- The frontend image build and CI use Node.js 24.22.1, the latest patch of the
  current LTS line, pinned to the official multi-architecture image digest
- Docker Desktop or Docker Engine with Compose
- local network access from the site connector to the Tuya device
- outbound HTTPS access from each site connector to ChargePilot
- Windows device with a battery capable of running the currently supported
  `agent/BatteryAgent.ps1` agent
- macOS 13+ with Swift 5.9+ for the `agent/macos` menu-bar app and CLI
- Node.js 24.22.1 for frontend local development (see `frontend/.nvmrc`)

## 3. Environment variables

Compose reads the root `.env` file for variable substitution. The app itself reads `CHARGEPILOT_` settings from its process environment.

Required Compose settings:

```env
CHARGEPILOT_SECRET_KEY=<unique-random-secret>
CHARGEPILOT_ENCRYPTION_KEY=<unique-random-value>
CHARGEPILOT_ADMIN_USERNAME=admin
CHARGEPILOT_ADMIN_PASSWORD=<unique-strong-password>
CHARGEPILOT_POSTGRES_DB=chargepilot
CHARGEPILOT_POSTGRES_USER=chargepilot
CHARGEPILOT_POSTGRES_PASSWORD=<url-safe-random-password>
```

Other supported settings include:

```env
CHARGEPILOT_TELEMETRY_RATE_LIMIT_PER_MINUTE=60
CHARGEPILOT_ENDPOINT_OFFLINE_TIMEOUT_SECONDS=600
CHARGEPILOT_TELEMETRY_MAX_AGE_SECONDS=604800
CHARGEPILOT_TELEMETRY_MAX_FUTURE_SKEW_SECONDS=300
CHARGEPILOT_TELEMETRY_AUTOMATION_MAX_AGE_SECONDS=600
CHARGEPILOT_TELEMETRY_ENABLED_PLATFORMS=windows,macos,android,ios
CHARGEPILOT_TELEMETRY_AUTOMATION_ENABLED_PLATFORMS=windows,macos,android,ios
CHARGEPILOT_API_URL=https://api.example.com
CHARGEPILOT_FRONTEND_URL=https://app.example.com
CHARGEPILOT_AGENT_RELEASE_GITHUB_TOKEN=<repository-contents-read-token>
# Optional Turnstile fallback; Super Admins can manage these in Advanced settings.
CHARGEPILOT_TURNSTILE_SITE_KEY=<public-turnstile-site-key>
CHARGEPILOT_TURNSTILE_SECRET_KEY=<private-turnstile-secret-key>
CHARGEPILOT_SESSION_COOKIE_SECURE=true
CHARGEPILOT_SESSION_COOKIE_SAMESITE=lax
CHARGEPILOT_KAFKA_BOOTSTRAP_SERVERS=kafka:9092
CHARGEPILOT_TELEMETRY_KAFKA_TOPIC=chargepilot.telemetry.v1
CHARGEPILOT_TELEMETRY_DEAD_LETTER_TOPIC=chargepilot.telemetry.dlq.v1
CHARGEPILOT_TELEMETRY_CONSUMER_GROUP=chargepilot-automation-v1
CHARGEPILOT_SUPPORT_RECIPIENT=chargepilot.support@endusercompute.in
```

SMTP, the support inbox, and Cloudflare Turnstile are application-level
settings available in the authenticated **Advanced settings** section.
Super Admin changes are stored in the database and override their environment
fallbacks. Keep the database, encryption key, bootstrap credentials, public
origins, session-cookie policy, Kafka configuration, GitHub release token, and
telemetry safety/freshness policies deployment-managed; changing those can
affect service availability or weaken security/business rules.

The application defaults enable enrollment, telemetry, and automation for
Windows, macOS, Android, and iOS. Set
`CHARGEPILOT_TELEMETRY_ENABLED_PLATFORMS` or
`CHARGEPILOT_TELEMETRY_AUTOMATION_ENABLED_PLATFORMS` to a narrower
comma-separated list if policy should restrict a platform. New enrolled
endpoints default to automation enabled, but each event still needs a fresh
sample and tenant-matching enabled mapping to trigger the server-authoritative
battery rules. Android has an emulator smoke test and iOS a simulator smoke
test; physical-device validation remains outstanding, and their background
reporting is best-effort. Keep the ingress limit at seven days unless a
compatibility change is reviewed; the 600-second automation maximum is
intentionally separate.

Production Kafka should use TLS and preferably SASL over TLS. Set
`CHARGEPILOT_KAFKA_SECURITY_PROTOCOL=SASL_SSL`,
`CHARGEPILOT_KAFKA_SASL_MECHANISM`, `CHARGEPILOT_KAFKA_SASL_USERNAME`, and
`CHARGEPILOT_KAFKA_SASL_PASSWORD` through a secret manager; mount a trusted CA
and set `CHARGEPILOT_KAFKA_SSL_CA_FILE` when the cluster uses a private CA.
Compose's local broker uses plaintext only on its private Compose network and
does not publish port 9092.

Generate random values rather than using placeholders. Python's `secrets.token_urlsafe(32)` is suitable for the secret key and PostgreSQL password; keep the PostgreSQL password URL-safe because Compose embeds it in the SQLAlchemy URL. The `.env` file is ignored by Git and must remain private. `CHARGEPILOT_ENCRYPTION_KEY` encrypts device local keys at rest. Preserve and
back up its value; changing it prevents the app from decrypting stored keys.
The name and format of this existing setting are unchanged.
Compose sets `CHARGEPILOT_ENVIRONMENT=production`; startup rejects a non-PostgreSQL URL, default/short secret keys, and short admin passwords.

`CHARGEPILOT_API_URL` and `CHARGEPILOT_FRONTEND_URL` are public browser-facing
HTTP(S) origins, not internal Docker service names. The API URL may be empty
when the reverse proxy serves API paths on the frontend origin. Both values
must be origins without a path, query, or fragment. The frontend origin is
also the sole credentialed CORS origin and the target for authentication
redirects. Agent setup uses `CHARGEPILOT_API_URL` as the server URL embedded
in the Windows install command; set it to the public HTTPS API origin when
agents connect through a TLS-terminating proxy. Session cookies use `Secure` in production; use `SameSite=None`
when the frontend and API are on different registrable domains.

When this repository is private, configure
`CHARGEPILOT_AGENT_RELEASE_GITHUB_TOKEN` as a fine-grained token with only
Contents: read access to `jsramitgupta/ChargePilot`. The API uses it to read
private release metadata and stream installable agent and Windows connector
binaries through public ChargePilot URLs. The token stays server-side and the
binaries are intentionally public; source archives are not served. Do not use
a token with write access.

Public tenant and standard-user signup require Cloudflare Turnstile. Create a
Turnstile widget for the frontend hostname, then use **Advanced settings** >
**Sign-up protection** as a Super Admin to save its public site key and secret.
The secret is encrypted with `CHARGEPILOT_ENCRYPTION_KEY`; it is never returned
by the API. Alternatively, keep a complete pair in the API environment or
secret store as a fallback. The frontend fetches only the public key from
`GET /api/v1/auth/config`; the API validates each single-use token with
Cloudflare, checking both the configured frontend hostname and the
`registration` action. Registration returns HTTP 503 when the effective keys
or frontend origin are not configured, rather than accepting an unverified
signup. Local development also requires a Turnstile widget configured for its
frontend hostname.

The API rejects browser state-changing requests that include an `Origin`
different from `CHARGEPILOT_FRONTEND_URL`. Preserve this exact frontend origin
when changing hostnames. Add Cloudflare rate-limiting rules for POST requests
to `/api/v1/auth/register` and `/api/v1/auth/login` as an additional edge
control; include `/api/v1/auth/resend-verification` and
`/api/v1/support/email` as well and choose
thresholds appropriate for the expected shared-IP traffic.
New public accounts also require email verification. Configure SMTP and the
frontend origin before enabling signups; Turnstile remains independently
required. Existing users created before email verification are not blocked.

## 4. Fresh Docker Compose deployment

From the repository root, create and populate the ignored environment file:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
python -c "import secrets; print('CHARGEPILOT_SECRET_KEY=' + secrets.token_urlsafe(32)); print('CHARGEPILOT_ENCRYPTION_KEY=' + secrets.token_urlsafe(32)); print('CHARGEPILOT_POSTGRES_PASSWORD=' + secrets.token_urlsafe(32)); print('CHARGEPILOT_ADMIN_PASSWORD=' + secrets.token_urlsafe(24))"
```

Copy the generated values into `.env` and set the admin username. Save the admin password securely; it is used to sign in after initialization.

Validate configuration and start the deployment:

```bash
docker compose config
docker compose up --build -d
```

Compose starts PostgreSQL 16, a single-node Kafka broker, separate API and
frontend containers, the outbox relay, and the automation worker. PostgreSQL
and Kafka data use named volumes; only the API/frontend ports are published.
The API and worker
containers run as unprivileged users. Check `docker compose ps` and logs for
`app`, `outbox-relay`, and `automation-worker`. `docker compose down` preserves
database and broker volumes. `docker compose down -v` permanently deletes both
stores and all local data.

`/health` reports process liveness. `/ready` executes a database query and returns HTTP 503 while PostgreSQL is unavailable.

The API image serves FastAPI on container port `8000`; the frontend image
serves the built React application on `5173`. Compose publishes both ports.
Configure the reverse proxy to route the frontend hostname to `5173` and JSON
API calls, authenticated downloads, the public agent installer/binary proxy,
and connector enrollment APIs to `8000`. React is the only browser UI;
legacy page GETs redirect to the configured frontend origin. The frontend
receives only public origin settings through its runtime configuration. It
fetches the Turnstile site key from the API; keep private Turnstile and other
server secrets out of the frontend environment.
Set the public origins in `.env`; the
frontend configuration is injected when the container starts, so changing
these values does not require rebuilding the image:

```env
CHARGEPILOT_API_URL=https://api.example.com
CHARGEPILOT_FRONTEND_URL=https://app.example.com
CHARGEPILOT_SESSION_COOKIE_SECURE=true
CHARGEPILOT_SESSION_COOKIE_SAMESITE=lax
```

TLS should terminate at the reverse proxy. For separate registrable domains,
set `CHARGEPILOT_SESSION_COOKIE_SAMESITE=none`; Secure cookies are required.
For local plain-HTTP development only, set
`CHARGEPILOT_SESSION_COOKIE_SECURE=false`.

Telemetry HTTP success means the endpoint snapshot and outbox event were
committed; rule evaluation and switch commands happen asynchronously. Monitor
outbox age, Kafka consumer lag, dead-letter volume, and connector command
completion before considering telemetry fully processed.

### k3s, Istio, and ArgoCD deployment

The GitOps manifests live in `deploy/k3s/`; `deploy/argocd/chargepilot.yaml`
defines the ArgoCD Application. The deployment exposes the UI at
`https://console-chargepilot.endusercompute.in` and the JSON API and downloads
at `https://api-chargepilot.endusercompute.in`. Create DNS/proxy records for
both hosts that route to the existing public ingress. The checked-in Istio
Gateway accepts HTTP on port 80; public TLS must be terminated by the existing
edge proxy or explicitly configured at the ingress before HTTPS traffic reaches
the cluster. Keep the browser-facing origins HTTPS.

For the dated live-cluster snapshot, workload details, Secret key names
(values excluded), persistence limitations, and an AI-agent rebuild checklist,
see [the k3s live setup and rebuild notes](../../deploy/k3s/README.md).

The checked-in k3s topology is sized for a single-node installation: one API,
one frontend, relay, automation consumer, PostgreSQL StatefulSet, and
single-node Kafka StatefulSet. PostgreSQL and Kafka use private cluster services and
`local-path` persistent volumes. Back up the data and keep the node available;
this is not an HA or 10M-device topology. A node or disk failure can take down
the stateful services. Do not expose PostgreSQL or Kafka through a
LoadBalancer, NodePort, Istio route, or public DNS. For production-scale
availability, replace the single-node stateful services with reviewed
multi-node PostgreSQL and Kafka services before increasing traffic.
Each Deployment and StatefulSet retains at most one prior controller revision
for rollback. Older zero-replica Deployment ReplicaSets are historical
metadata, not extra running pods; each service remains configured for one
replica.

This creates a fresh in-cluster database and does not import or connect to the
existing Docker-host PostgreSQL installation. Keep that deployment and its
data untouched until the k3s instance has been independently validated.

#### One-time GitHub setup

1. Create Docker Hub repositories under `endusercompute`:
   `chargepilot-api`, `chargepilot-frontend`, `chargepilot-connector`,
   `chargepilot-docs-web`, and `chargepilot-docs-cms`.
2. In GitHub **Settings → Secrets and variables → Actions**, add repository
   secret `DOCKERHUB_TOKEN` with permission to push all five images. The
   workflows use Docker Hub username `endusercompute`; never put the token in
   a workflow or repository file.
3. Ensure Actions is allowed to use the repository `GITHUB_TOKEN` with
   **Read and write permissions**. `publish-deploy.yml` needs `contents: write`
   to update the deployed image tag in `deploy/k3s/kustomization.yaml`; the
   agent release job needs it to publish tagged release assets.
4. Keep `main` writable by the workflow bot for that deployment-tag commit.
   The CI workflow ignores commits that only change the generated image tag,
   preventing a publish loop.
5. Before making the repository private, add a read-only SSH deploy key to the
   GitHub repository and register its private key with Argo CD. Apply the
   checked-in `deploy/argocd/chargepilot.yaml` so the live Application uses its
   SSH URL. Verify the repo connection and application sync before changing
   repository visibility. Keep the key out of Git and Actions secrets.
6. For public installable agent updates from a private repository, provision a
   fine-grained GitHub token with only Contents: read access as the
   `CHARGEPILOT_AGENT_RELEASE_GITHUB_TOKEN` key in a separate Kubernetes Secret
   named `chargepilot-agent-release` in the `chargepilot` namespace. The API
   Deployment loads this optional Secret; workers do not. Do not commit or
   print the token. Refresh the API Deployment after provisioning. The API
   intentionally makes supported agent binaries public but does not expose
   release source archives.
7. When Docker Hub repositories are private, provision read-only pull
   credentials as `chargepilot-dockerhub` in `chargepilot` and
   `chargepilot-docs-dockerhub` in `chargepilot-docs`. The pod templates
   reference these namespace-local `kubernetes.io/dockerconfigjson` Secrets.
   Use tokens limited to pulling the corresponding API/frontend or docs
   images, never the CI push token.
8. GitHub Actions checkouts and tagged release publication continue using the
   repository-scoped `GITHUB_TOKEN`; they do not need an Actions PAT.

#### Private visibility preflight

The GitHub repository and all five ChargePilot Docker Hub repositories are
currently public. Do not change either visibility until the preflight below is
complete. Making the GitHub repository private does not make installable
release binaries private: the API release proxy intentionally continues to
serve supported agent binaries publicly.

1. Configure and test the read-only Argo CD SSH deploy key. The live
   Application currently uses `https://github.com/jsramitgupta/ChargePilot.git`,
   but `deploy/argocd/chargepilot.yaml` specifies SSH. Register the key with
   `argocd repo add git@github.com:jsramitgupta/ChargePilot.git --ssh-private-key-path <private-key-file>`,
   then apply the checked-in Application manifest. Verify the live source URL
   is `git@github.com:jsramitgupta/ChargePilot.git` and the application remains
   Synced while the GitHub repository is still public.
2. Create a fine-grained GitHub token with read-only Contents access to
   `jsramitgupta/ChargePilot`, and create/update the `chargepilot-agent-release`
   Secret. Verify `GET /api/v1/agent/releases/latest` through the public API
   returns the latest release and allow-listed assets before switching. To
   create the Secret without putting the token in process arguments or logs:

   ```bash
   set -euo pipefail
   umask 077
   read -rsp 'GitHub Contents: read token: ' GH_RELEASE_TOKEN
   printf '\n'
   TOKEN_FILE="$(mktemp)"
   cleanup_token() {
     unset GH_RELEASE_TOKEN
     if [ -f "$TOKEN_FILE" ]; then
       rm "$TOKEN_FILE"
     fi
   }
   trap cleanup_token EXIT
   printf 'CHARGEPILOT_AGENT_RELEASE_GITHUB_TOKEN=%s\n' \
     "$GH_RELEASE_TOKEN" > "$TOKEN_FILE"
   unset GH_RELEASE_TOKEN
   kubectl create secret generic chargepilot-agent-release \
     --namespace chargepilot \
     --from-env-file="$TOKEN_FILE" \
     --dry-run=client -o yaml |
     ssh -o BatchMode=yes chargepilot-k3s \
       'sudo -n kubectl apply -f -'
   ```
3. Create Docker Hub read-only pull tokens and the
   `chargepilot-dockerhub` and `chargepilot-docs-dockerhub` Secrets. The
   following example creates namespace-scoped credentials without placing the
   token in command-line arguments or printing the generated Secret YAML. Run
   it from a machine with Python, `kubectl`, and SSH access to the k3s host:

   ```bash
   set -euo pipefail
   read -rp 'Docker Hub username: ' DOCKERHUB_USERNAME
   read -rsp 'Docker Hub pull-only token: ' DOCKERHUB_READ_TOKEN
   printf '\n'
   namespace=chargepilot
   secret_name=chargepilot-dockerhub
   DOCKER_CONFIG_DIR=""
   cleanup() {
     unset DOCKERHUB_READ_TOKEN
     if [ -n "$DOCKER_CONFIG_DIR" ]; then
       if [ -f "$DOCKER_CONFIG_DIR/config.json" ]; then
         rm "$DOCKER_CONFIG_DIR/config.json"
       fi
       rmdir "$DOCKER_CONFIG_DIR"
     fi
   }
   trap cleanup EXIT
   DOCKER_CONFIG_DIR="$(mktemp -d)"
   DOCKERHUB_USERNAME="$DOCKERHUB_USERNAME" \
   DOCKERHUB_READ_TOKEN="$DOCKERHUB_READ_TOKEN" \
     python3 - "$DOCKER_CONFIG_DIR/config.json" <<'PY'
   import base64
   import json
   import os
   import sys
   from pathlib import Path

   auth = f"{os.environ['DOCKERHUB_USERNAME']}:{os.environ['DOCKERHUB_READ_TOKEN']}"
   config = {
       "auths": {
           "https://index.docker.io/v1/": {
               "auth": base64.b64encode(auth.encode()).decode("ascii")
           }
       }
   }
   Path(sys.argv[1]).write_text(json.dumps(config), encoding="utf-8")
   PY
   chmod 600 "$DOCKER_CONFIG_DIR/config.json"
   unset DOCKERHUB_READ_TOKEN
   kubectl create secret generic "$secret_name" \
     --namespace "$namespace" \
     --type=kubernetes.io/dockerconfigjson \
     --from-file=.dockerconfigjson="$DOCKER_CONFIG_DIR/config.json" \
     --dry-run=client -o yaml |
     ssh -o BatchMode=yes chargepilot-k3s \
       'sudo -n kubectl apply -f -'
   ```

   Repeat the block for `namespace=chargepilot-docs` and
   `secret_name=chargepilot-docs-dockerhub`, using a separate token with
   read-only access to the docs images. Connector hosts are outside these
   Kubernetes namespaces; each authorized connector operator needs their own
   read-only Docker Hub access before pulling a private connector image. Never
   give customers the CI push token.
4. Confirm `DOCKERHUB_TOKEN` can push all five private repositories,
   `GITHUB_TOKEN` can update `main`, and branch protection permits the
   deployment workflow's GitOps tag commit.
5. Only after these checks, change the GitHub repository and Docker Hub
   repositories to private. Then verify GitHub Actions publishing, Argo CD,
   workload rollouts, public docs/console/API endpoints, and authorized
   connector image pulls.

#### Workflow security and build best practices

The GitHub Actions pipeline keeps routine validation separate from publishing:

- `ci.yml` always reports a PR check, then runs Python tests/lint, frontend
  lint/build, and container builds only for affected server components. This
  avoids path-filtered workflow skips leaving required branch-protection checks
  pending.
- `publish-deploy.yml` runs only after successful CI for the latest `main`
  commit from this repository. It compares API/frontend source files with the
  source revision recorded in their deployed image tags, so stale CI runs and
  unchanged images are skipped. Changed API and frontend images build and scan
  in parallel, then a separate least-privilege job updates only their tags.
  Newer main publications supersede in-progress stale builds.
- `connector-multiarch.yml` builds only for connector-related changes or an
  explicit manual rebuild.
- Trivy scans each created image for OS/library vulnerabilities and secrets.
  Published multi-platform images are scanned by digest for AMD64 and ARM64.
  High and critical findings with fixes available fail the workflow before the
  image tag is promoted to the k3s manifests. Images include BuildKit
  provenance and SBOM attestations. BuildKit caches are scoped per image and
  workflow so independent builds can reuse layers without overwriting one
  another; the API image installs project dependencies before copying changing
  source files to preserve its dependency layer.
- Python runtime images remove package-installer tooling and copy the final
  filesystem into a `scratch` stage so scanners do not report vulnerable
  bundled packages left in upstream image layers.
- Workflows grant read-only repository permissions by default; only the
  deployment workflow and tagged agent release job receive the narrowly
  scoped `contents: write` permission. Third-party actions are pinned to full
  commit SHAs, registry credentials stay in Actions secrets, and generated
  manifest-only commits do not start another CI run.

Agent source is not copied into the API image except for the small Windows
bootstrap installer script. `build-agent-artifacts.yml`
builds only the affected platform on branch and PR changes; shared version or
workflow changes and manual runs build all platforms. Tagged releases always
build the complete Windows service executable, APK, IPA, and DMG set. The
Windows x64 executable is built on a Windows runner; its .NET 10 project can
also be cross-published from macOS with the .NET 10 SDK. Android Gradle
dependencies/build outputs and Windows NuGet packages use runner caches keyed
by their build definitions. Superseded branch builds are canceled, while
tagged releases remain non-cancelable. An
`agents-v*` tag publishes those binaries and a signing manifest as a GitHub
Release. Platform artifacts are signed and
verified when each complete secret group is configured, and are otherwise
published unsigned; release notes and `agent-release-manifest.json` identify
the status. Partial secret groups or failed signature checks fail publication.
The Windows executable installs a background Windows service and provides a
separate administrator UI and CLI; it does not conceal its source. The public
API streams only allow-listed installable binaries from the latest stable
release. Private repositories require the read-only API runtime token described
above; source archives are not included in tagged releases.

Use short-lived branches named `server/<change>`, `agents/<change>`, or
`connector/<change>` and merge them into protected `main` through pull
requests. The names make work easy to identify; the workflows enforce
component boundaries by changed files:

- Agent-only changes run the agent artifact workflow and do not run server
  tests, build server images, or trigger a deployment.
- API/frontend changes run the corresponding CI checks and publish only the
  changed images after merge to `main`.
- Connector changes validate and publish the connector image. Connector
  source is not bundled or downloaded through the API image.

The image workflow updates immutable image tags in the GitOps manifest, and
Argo CD reconciles those workload changes. Routine application deployments do
not rebuild the k3s cluster or its control plane. Protect `main` with required
CI checks and review before merging workflow or Dockerfile changes. Review
Trivy reports and update vulnerable dependencies or base-image pins rather
than bypassing scans.

#### First deployment

First merge the CI/CD and manifest changes to `main`. Each main commit runs
`ci.yml` (Python lint/tests and frontend lint/build). After successful CI,
`publish-deploy.yml` builds, scans, and pushes only changed API/frontend
multi-platform images to Docker Hub as
`endusercompute/chargepilot-api:sha-<full-commit-sha>` and
`endusercompute/chargepilot-frontend:sha-<full-commit-sha>`, then commits only
the corresponding changed tag into the kustomization. Connector images are
published by `connector-multiarch.yml` after their own multi-platform build
and security scans. CI-only commits do not publish images.

Before syncing the ArgoCD Application, create the namespace secrets out of
band. Use a private environment file `.env.k3s` (do not commit it) with these
entries:

```env
CHARGEPILOT_DATABASE_URL=postgresql+psycopg://chargepilot:<URL_SAFE_DB_PASSWORD>@chargepilot-postgres:5432/chargepilot
CHARGEPILOT_POSTGRES_PASSWORD=<same_URL_SAFE_DB_PASSWORD>
CHARGEPILOT_SECRET_KEY=<unique_random_secret_at_least_32_characters>
CHARGEPILOT_ENCRYPTION_KEY=<unique_random_value_at_least_32_characters>
CHARGEPILOT_ADMIN_USERNAME=admin
CHARGEPILOT_ADMIN_PASSWORD=<unique_strong_password>
CHARGEPILOT_API_URL=https://api-chargepilot.endusercompute.in
CHARGEPILOT_FRONTEND_URL=https://console-chargepilot.endusercompute.in
CHARGEPILOT_TURNSTILE_SITE_KEY=<public-turnstile-site-key>
CHARGEPILOT_TURNSTILE_SECRET_KEY=<private-turnstile-secret-key>
CHARGEPILOT_SESSION_COOKIE_SECURE=true
CHARGEPILOT_SESSION_COOKIE_SAMESITE=lax
CHARGEPILOT_KAFKA_BOOTSTRAP_SERVERS=chargepilot-kafka.chargepilot.svc.cluster.local:9092
CHARGEPILOT_KAFKA_SECURITY_PROTOCOL=PLAINTEXT
CHARGEPILOT_KAFKA_SASL_MECHANISM=
CHARGEPILOT_KAFKA_SASL_USERNAME=
CHARGEPILOT_KAFKA_SASL_PASSWORD=
CHARGEPILOT_KAFKA_SSL_CA_FILE=
CHARGEPILOT_TELEMETRY_KAFKA_TOPIC=chargepilot.telemetry.v1
CHARGEPILOT_TELEMETRY_DEAD_LETTER_TOPIC=chargepilot.telemetry.dlq.v1
CHARGEPILOT_TELEMETRY_CONSUMER_GROUP=chargepilot-automation-v1
```

Generate unique values locally; use URL-safe characters for the PostgreSQL
password because it appears in the SQLAlchemy URL. Keep `.env.k3s` mode `0600`.
Create the runtime secret without printing its values:

```bash
chmod 600 .env.k3s
sudo kubectl create namespace chargepilot \
  --dry-run=client -o yaml | sudo kubectl apply -f -
sudo kubectl -n chargepilot create secret generic chargepilot-runtime \
  --from-env-file=.env.k3s --dry-run=client -o yaml | sudo kubectl apply -f -
```

Configure the DNS provider or edge proxy for both hostnames and ensure its TLS
mode matches the origin connection. The current Istio Gateway manifest accepts
HTTP only; do not select strict HTTPS-to-origin validation unless TLS is
configured on the ingress with a matching certificate.

Only after the first successful Docker publish has updated the image tag, add
the ArgoCD Application:

```bash
sudo kubectl apply -f deploy/argocd/chargepilot.yaml
sudo kubectl -n argocd get applications.argoproj.io chargepilot -w
sudo kubectl -n chargepilot get pods,pvc,services
sudo kubectl -n chargepilot rollout status statefulset/chargepilot-postgres
sudo kubectl -n chargepilot rollout status statefulset/chargepilot-kafka
sudo kubectl -n chargepilot rollout status deployment/chargepilot-api
sudo kubectl -n chargepilot rollout status deployment/chargepilot-frontend
sudo kubectl -n chargepilot rollout status deployment/chargepilot-outbox-relay
sudo kubectl -n chargepilot rollout status deployment/chargepilot-automation
```

For an existing local k3s installation, retain its PostgreSQL and Kafka PVCs.
Build local images and import them into the k3s containerd image store:

```bash
sudo docker build -t chargepilot-api:local -f docker/Dockerfile .
sudo docker build -t chargepilot-frontend:local -f frontend/Dockerfile .
sudo docker save chargepilot-api:local chargepilot-frontend:local \
  | sudo k3s ctr images import -
```

To apply the checked-in manifests using those local tags, render the
kustomization and replace only the two published image references:

```bash
sudo kubectl kustomize deploy/k3s \
  | sed -E 's#endusercompute/chargepilot-api:[^[:space:]]+#chargepilot-api:local#g; s#endusercompute/chargepilot-frontend:[^[:space:]]+#chargepilot-frontend:local#g' \
  | sudo kubectl apply -f -
sudo kubectl -n chargepilot rollout status deployment/chargepilot-api
sudo kubectl -n chargepilot rollout status deployment/chargepilot-frontend
sudo kubectl -n chargepilot rollout status deployment/chargepilot-outbox-relay
sudo kubectl -n chargepilot rollout status deployment/chargepilot-automation
sudo kubectl -n chargepilot get pods,services
```

The local image override is not GitOps state: after a successful publish,
ArgoCD should reconcile to the immutable Docker Hub tags. Keep automated sync
disabled during an image bootstrap if either repository/tag is not available.

In Cloudflare, create proxied DNS records for both hostnames to the public
address that forwards TCP 443 to the k3s Istio ingress gateway. Set SSL/TLS
encryption to **Full (strict)** for a Cloudflare Origin Certificate. Do not
publish internal service addresses or the PostgreSQL/Kafka ports.

#### Configure SMTP for email verification on k3s

The API optionally loads SMTP credentials from a separate
`chargepilot-smtp` Secret. Create or update it without replacing
`chargepilot-runtime`; the secret below prompts for the SMTP password without
echoing it, stores the temporary environment file in `/dev/shm`, and removes
it on exit. For Gmail, use `smtp.gmail.com`, port `587`, STARTTLS, and a
Google App Password (not the account password). `SMTP_FROM_EMAIL` must be the
authenticated Gmail address or a verified Gmail send-as alias. You can use
`chargepilot.support@endusercompute.in` as the sender if that address is
configured as the authenticated mailbox or an authorized send-as alias.
Support requests are sent to `CHARGEPILOT_SUPPORT_RECIPIENT`, which defaults
to `chargepilot.support@endusercompute.in`. A Super Admin can set a saved
support inbox in **Advanced settings** > **Email delivery**; it takes
precedence over the environment fallback. To set the fallback during initial
provisioning or recovery, include
`CHARGEPILOT_SUPPORT_RECIPIENT=your-support-inbox@example.com` in the
`chargepilot-smtp` Secret values.

Run this on the k3s control-plane host:

```bash
sudo bash <<'SH'
set -eu
umask 077
secret_file="$(mktemp /dev/shm/chargepilot-smtp.XXXXXX)"
trap 'rm -f "$secret_file"' EXIT
read -r -p "SMTP username/email: " smtp_username </dev/tty
read -r -p "Verified sender email: " smtp_from_email </dev/tty
read -r -s -p "SMTP app password: " smtp_password </dev/tty
printf '\n'
{
  printf 'CHARGEPILOT_SMTP_HOST=%s\n' 'smtp.gmail.com'
  printf 'CHARGEPILOT_SMTP_PORT=%s\n' '587'
  printf 'CHARGEPILOT_SMTP_USERNAME=%s\n' "$smtp_username"
  printf 'CHARGEPILOT_SMTP_PASSWORD=%s\n' "$smtp_password"
  printf 'CHARGEPILOT_SMTP_FROM_EMAIL=%s\n' "$smtp_from_email"
  printf 'CHARGEPILOT_SMTP_FROM_NAME=%s\n' 'ChargePilot'
  printf 'CHARGEPILOT_SMTP_USE_STARTTLS=%s\n' 'true'
  printf 'CHARGEPILOT_SMTP_USE_SSL=%s\n' 'false'
  printf 'CHARGEPILOT_SUPPORT_RECIPIENT=%s\n' 'chargepilot.support@endusercompute.in'
} > "$secret_file"
sudo kubectl -n chargepilot create secret generic chargepilot-smtp \
  --from-env-file="$secret_file" --dry-run=client -o yaml | sudo kubectl apply -f -
sudo kubectl -n chargepilot rollout restart deployment/chargepilot-api
sudo kubectl -n chargepilot rollout status deployment/chargepilot-api
SH
```

For another SMTP provider, change the host, port, and TLS values to match its
documented configuration. If signup remains unavailable after the API
rollout, confirm the saved Turnstile pair in **Advanced settings** or verify
that `chargepilot-runtime` contains both
`CHARGEPILOT_TURNSTILE_SITE_KEY` and `CHARGEPILOT_TURNSTILE_SECRET_KEY` as a
fallback, and that `CHARGEPILOT_FRONTEND_URL` is the exact public frontend
origin. Check API logs for mail-delivery errors without printing Secret
contents. Never include SMTP credentials in shell history, manifests, or
support output.
To list runtime Secret key names without showing their values:

```bash
sudo kubectl -n chargepilot get secret chargepilot-runtime \
  -o go-template='{{range $key, $value := .data}}{{$key}}{{"\n"}}{{end}}'
```

#### Upgrade for console-managed SMTP settings

Before deploying an application version that includes console-managed SMTP,
take and verify a PostgreSQL backup. Apply
`deploy/migrations/20261229_smtp_configurations.sql` using the approved
database migration procedure before the application rollout; startup
`create_all()` is not a production schema upgrade procedure. Confirm the
`smtp_configurations` table exists without selecting or printing any stored
password values. The application preserves the existing
`CHARGEPILOT_ENCRYPTION_KEY`; changing it makes saved SMTP passwords
undecryptable. To roll back the schema, first remove the new feature from the
application rollout and confirm no saved SMTP configuration is needed, then
apply `deploy/migrations/20261229_smtp_configurations_rollback.sql`. That
rollback drops all saved global and tenant SMTP settings. Keep the existing
`chargepilot-smtp` environment Secret as the fallback during the upgrade and
rollback.

For subsequent `main` commits, the successful image publish updates the
kustomization, which ArgoCD syncs automatically. Watch the GitHub Actions
summary for the immutable tag and digest, and ArgoCD for sync/health status.
If `main` branch protections prevent GitHub Actions from pushing the
deployment-tag commit, configure an approved bot bypass or change the workflow
to open a deployment PR; do not disable branch protections blindly.

Kafka is plaintext only on the private in-cluster network in this starter
topology. The Kafka StatefulSet has one replica and 24 partitions; it is not a
production broker cluster. Configure TLS/SASL and replicated brokers before
using a remote or production Kafka service.

The current services share PostgreSQL and are not yet database-sharded.
`scripts/scale_test.py` can verify a temporary synthetic dataset above 10
million rows on a dedicated PostgreSQL database with a `_scale_test` suffix.
`tests/scale_telemetry.js` drives configurable HTTP load from k6. These tools
do not establish 10M-device capacity by themselves. Benchmark 1M active agents
at the selected reporting cadence on provisioned staging hardware, recording
the database topology, Kafka partitioning, event latency percentiles, error
rates, queue age, consumer lag, and connector outcomes. Never point scale
tools at production.

### Portainer deployments split across stacks

The Compose file's implicit default network is shared only by services in that
same Compose project. If Portainer deploys the app and PostgreSQL as separate
stacks, create one private user-defined bridge network once:

```sh
docker network create chargepilot-private
```

Declare that network as external in both stack files. Attach the database with
the stable `db` alias:

```yaml
services:
  db:
    networks:
      chargepilot-private:
        aliases:
          - db

networks:
  chargepilot-private:
    external: true
    name: chargepilot-private
```

Attach the app stack to the same network:

```yaml
services:
  app:
    networks:
      - chargepilot-private

networks:
  chargepilot-private:
    external: true
    name: chargepilot-private
```

Keep `CHARGEPILOT_DATABASE_URL` on host `db`, port `5432`, and do not add a
PostgreSQL `ports:` mapping. Start PostgreSQL first and verify it is healthy
before deploying the app; `depends_on` does not coordinate services across
separate Compose projects.

## 5. Local Python deployment

Install dependencies:

```bash
python -m pip install -e .[dev]
```

Configure `CHARGEPILOT_DATABASE_URL` to a reachable, existing PostgreSQL database, set strong secret/admin values, then run:

```bash
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

The app creates its schema and initial admin account at startup. The database role must own the application tables or have privileges to create and alter them.

## 6. Database initialization and upgrades

On a genuinely empty database, startup uses SQLAlchemy `Base.metadata.create_all()` followed by the compatibility column and foreign-key adjustments in `app/core/database.py`. The `users.created_at` column is PostgreSQL `TIMESTAMPTZ`, matching its server-side `now()` default.

Email verification adds nullable `users.email`, `users.email_verified` (legacy
rows default to verified), a unique index for non-null email addresses, and the
`email_verifications` token table. Startup creates the token table and applies
the user-column compatibility additions; back up an existing database before
upgrading and check for duplicate non-null email values before applying the
unique index.

The repository does not currently contain Alembic revision files. `create_all()` is not a versioned migration system and does not safely upgrade arbitrary existing schemas. Back up existing data and run the reviewed SQL migrations before deploying schema-changing updates to an existing installation.

Cross-platform telemetry adds `endpoints.installation_id`, `platform`,
`device_class`, and `automation_enabled`, makes `ac_connected` nullable, adds
unique partial indexes for per-install identity/credential hashes, and creates
`endpoint_enrollments`. For existing PostgreSQL deployments:

1. Take and verify a database backup.
2. Stop API, outbox-relay, and automation-consumer processes.
3. Apply `deploy/migrations/20261020_cross_platform_telemetry.sql` through a
   private database connection, not a published database port.
4. Deploy the new application and run Windows regression tests before enabling
   macOS enrollment.

Rollback is in `deploy/migrations/20261020_cross_platform_telemetry_rollback.sql`.
It removes enrollment rows and platform identity/eligibility data and converts
unknown AC values to `false`; only use it after disabling new clients and
accepting that data loss. Test both scripts against a backup before production.

Universal endpoint enrollment adds a nullable enrollment platform and
`enrollment_count` / `last_used_at` metadata so one hash-only token can enroll
multiple devices across platforms for 24 hours. For existing PostgreSQL
deployments, back up and verify the database, then apply
`deploy/migrations/20261020_universal_endpoint_enrollment.sql` through the
private database service before deploying the application. Its rollback
invalidates all universal tokens and converts them to expired Windows-scoped
records; already enrolled endpoint credentials remain intact.

Enrollment-token reveal adds the nullable `endpoint_enrollments.encrypted_code`
column. New tokens retain their verifier as a SHA-256 hash and a separately
encrypted reveal value protected by the existing `CHARGEPILOT_ENCRYPTION_KEY`.
The key must remain stable and available to every API process. For an existing
PostgreSQL deployment:

1. Take and verify a database backup.
2. Apply `deploy/migrations/20261021_endpoint_enrollment_reveal.sql` through
   the private database service before deploying the updated API.
3. Deploy the API and verify token creation, reveal, and revocation.

The rollback file drops only the encrypted reveal column; token hashes,
exchange behavior, and enrollment rows remain. Roll back the API before
applying `deploy/migrations/20261021_endpoint_enrollment_reveal_rollback.sql`.
After rollback, reveal is unavailable. Existing tokens created before this
migration have no encrypted value and cannot be revealed; they remain usable
until expiry or revocation, after which an administrator can create a new
token. On a genuinely empty database, `create_all()` creates the column from
the current model, but does not add it to an existing table.

All-platform automation defaults enable every existing endpoint that is
currently paused and make future enrollments eligible by default. Before
deploying this behavior to an existing PostgreSQL installation:

1. Take and verify a database backup.
2. Apply `deploy/migrations/20261021_enable_all_platform_automation.sql`
   through the private database service.
3. Deploy the API and worker with
   `CHARGEPILOT_TELEMETRY_AUTOMATION_ENABLED_PLATFORMS=windows,macos,android,ios`
   (or an intentionally narrower policy).
4. Verify fresh telemetry, tenant ownership, enabled mappings, and automation
   worker freshness checks before expecting a switch command.

The migration snapshots each endpoint's prior automation flag in
`endpoint_automation_20261021_backup`. To roll back, first restore the prior
application and platform allow-list, then apply
`deploy/migrations/20261021_enable_all_platform_automation_rollback.sql`.
It restores all pre-migration flags, pauses newly enrolled endpoints created
since the migration, and removes the backup table. Test both scripts against a
backup before production.

Tuya energy monitoring adds per-device datapoint configuration and collected
meter samples. For an existing PostgreSQL deployment:

1. Take and verify a database backup.
2. Apply `deploy/migrations/20261022_tuya_energy_monitoring.sql` through the
   private database service using the established secure connection method.
   Do not publish the PostgreSQL port or place credentials in command-line
   arguments.
3. Deploy the API/frontend and upgrade each site connector that should collect
   meter data to connector version 0.1.3 or later. Guided meter discovery
   requires connector version 0.1.4 or later. WebSocket command notifications
   require connector version 0.1.5 or later; older connector versions continue
   using HTTPS polling.
4. Use the Switches page to find readings and select the matching power and
   energy values and units, then verify sample times and values before relying
   on Overview aggregates.

The application bootstrap can add missing columns on new/compatible installs,
but it does not replace this reviewed migration on an existing PostgreSQL
schema. The rollback script drops all meter settings and collected samples;
first stop the new feature version and preserve any needed data from backup.
Test both migration scripts against a restored backup before production.

Tenant-configured agent reporting and system-resource history add
`tenants.telemetry_interval_minutes`, `battery_readings.system_metrics_json`,
and an endpoint/timestamp history index. For an existing PostgreSQL deployment:

1. Take and verify a database backup.
2. Stop API, outbox-relay, and automation-consumer processes.
3. Apply `deploy/migrations/20261024_tenant_reporting_and_system_metrics.sql`
   through the private database service. The migration is safe to re-run for
   its added columns, index, and named check constraint.
4. Deploy the backend and frontend, then verify tenant schedule reads/writes,
   accepted telemetry responses, endpoint detail history, and the 30-day
   retention job.
5. Update platform agents. Windows and macOS adopt the server interval after
   an accepted report; Android remains subject to WorkManager's 15-minute
   minimum, and iOS reporting remains best-effort.

Do not rely on startup `create_all()` to update an existing production schema.
The rollback migration drops the configured tenant cadence and all stored
system metrics; take a backup and confirm that data loss is acceptable before
using it. Test upgrade and rollback against a restored backup before
production.

Automation-map use cases add `mappings.use_case` with a
`battery_cycle` default for existing rows and a check constraint allowing
`battery_cycle` or `switch_off_only`. Before deploying the updated API to an
existing PostgreSQL installation:

1. Take and verify a database backup.
2. Apply `deploy/migrations/20261028_mapping_use_case.sql` through the private
   database service.
3. Deploy the backend and frontend, then verify creating and editing both
   supported mapping use cases.

The rollback script is
`deploy/migrations/20261028_mapping_use_case_rollback.sql`. Roll back the
application first; the script removes the use-case selection from mappings,
so preserve the database backup and confirm that loss is acceptable. Test the
upgrade and rollback scripts against a restored backup before production.

The opt-in endpoint shutdown flow adds a command table and expands the
`mappings.use_case` constraint. Before deploying its API:

1. Back up PostgreSQL and test both scripts against a restored copy.
2. Apply `deploy/migrations/20261028_endpoint_shutdown_commands.sql`.
3. Deploy the backend and frontend, then release updated Windows/macOS agents.
4. Verify a switch-off command is acknowledged before allowing shutdown
   mappings in production.

The matching rollback script removes queued command/audit state and converts
`switch_and_shutdown` mappings to `battery_cycle`; stop using the feature and
back up first. Do not rely on startup `create_all()` to expand the existing
PostgreSQL mapping constraint.

The original Smart Groups migration adds the `smart_groups`,
`sensor_assignments`, and `sensor_executions` tables. Those tables remain for
compatibility and history; the fixed sensor catalog and run workflow are
retired. New typed device attributes use Sensor Scripts and require the
separate migration below. For an existing PostgreSQL deployment, apply the
dynamic Smart Groups migration after the remote-script migration:

1. Back up PostgreSQL and test both scripts against a restored copy.
2. Apply `deploy/migrations/20261230_dynamic_smart_groups.sql` through the
   private database service before deploying the updated API. It adds endpoint
   OS-version fields and group-targeted script task fields, changes the active
   run index to task-plus-endpoint, disables sensor assignments, and cancels
   queued/claimed sensor executions without deleting their history.
3. Deploy the API and frontend. Release updated endpoint agents so their
   telemetry includes numeric OS-version values; devices without that optional
   field cannot match OS-version criteria.

The rollback script is
`deploy/migrations/20261230_dynamic_smart_groups_rollback.sql`. Before
rollback, delete group-targeted script tasks and new Smart Groups that have no
legacy sensor assignments. The script restores assignment and queued/claimed
execution state from migration backup tables, then removes the dynamic
columns. Preserve the database backup and test both directions against a
restored copy. Do not rely on startup `create_all()` to upgrade an existing
PostgreSQL schema.

Remote script tasks add `remote_script_tasks`, `remote_script_runs`, and
`remote_script_outputs`. For an existing PostgreSQL deployment:

1. Take and verify a database backup; test the migration and rollback against
   a restored copy.
2. Preserve the existing `CHARGEPILOT_ENCRYPTION_KEY`; stored task source is
   encrypted with it and cannot be recovered after the key changes.
3. Apply `deploy/migrations/20261229_remote_script_tasks.sql` through the
   private database service before deploying the updated API.
4. Deploy the API and frontend, then release Windows/macOS agents as
   `agents-v0.1.10` or later. Verify an enrolled test endpoint can claim, run,
   report output, and complete a task before enabling the workflow broadly.

The rollback file is
`deploy/migrations/20261229_remote_script_tasks_rollback.sql`; it deletes all
script task definitions, run status, and stored output. Stop scheduling tasks
and preserve a backup before applying it. Startup `create_all()` creates these
tables only for a fresh database and does not replace the migration for an
existing schema.

Sensor Scripts extend `remote_script_tasks` with a task type and typed sensor
metadata, and add the per-endpoint `endpoint_sensor_values` table. Apply them
only after the remote-script and dynamic Smart Groups migrations:

1. Take and verify a PostgreSQL backup; test upgrade and rollback against a
   restored copy.
2. Apply `deploy/migrations/20261231_sensor_scripts.sql` through the private
   database service before deploying the updated API.
3. Deploy the API and frontend. No agent release is required: Sensor Scripts
   reuse the existing endpoint-script-run claim, output, and completion
   contract supported by agent version 0.1.10 or later.
4. Verify that a test Sensor Script creates a typed endpoint value and that a
   Smart Group preview matches only fresh values.

The rollback file is
`deploy/migrations/20261231_sensor_scripts_rollback.sql`. It refuses to run
while Sensor Scripts or Smart Group sensor criteria remain. Remove those
references and preserve a backup before rollback; the migration does not
replace startup `create_all()` as an upgrade path for existing PostgreSQL
schemas.

If the updated API starts before this migration, `create_all()` may create
`endpoint_sensor_values` but will not add Sensor Script columns to an existing
`remote_script_tasks` table. The forward migration is safe to run after that
bootstrap-created table; it adds the missing columns and constraints before
Sensor Scripts are used.

Tenant workspace branding adds nullable light-mode primary and text color
columns to `tenants`. For an existing PostgreSQL installation:

1. Take and verify a database backup; test the migration and rollback against a
   restored copy.
2. Apply `deploy/migrations/20261231_tenant_branding.sql` through the private
   database service before deploying the updated API and frontend.
3. Verify tenant-scoped reads and administrator-only writes through the
   branding API, and confirm custom colors are limited to light mode.

Null color values retain the ChargePilot defaults. The rollback migration
`deploy/migrations/20261231_tenant_branding_rollback.sql` removes configured
colors and both columns; roll back the application first and confirm that
losing saved branding is acceptable. Startup `create_all()` does not upgrade
an existing `tenants` table.

Legacy Windows endpoints are identified by the
`Win32_ComputerSystemProduct.UUID`; hostname remains mutable display and
diagnostic data. The endpoint `hardware_uuid` column is nullable for existing
rows, and a unique index permits those unassigned legacy rows while preventing
duplicate hardware identities. Startup adds the nullable column and index.
For a large PostgreSQL database, apply the additive change before rollout to
avoid building the unique index during API startup:

```sql
ALTER TABLE endpoints ADD COLUMN IF NOT EXISTS hardware_uuid VARCHAR(36);
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS ix_endpoints_hardware_uuid
    ON endpoints (hardware_uuid);
```

`CREATE INDEX CONCURRENTLY` must run outside a transaction. Existing endpoint
rows keep their IDs and mappings; the first UUID-bearing telemetry from the
same tenant and hostname attaches the UUID to an unassigned legacy row. No
hardware identity is guessed during migration. New endpoint registrations
require an updated agent that sends a valid hardware UUID. Install the current
agent package after upgrading the API.

The telemetry lookup path now uses the composite
`ix_endpoints_tenant_hostname` index. `create_all()` creates it for a new
database, but does not add it to an already-existing `endpoints` table. For
large PostgreSQL deployments, create it outside a transaction before scaling
telemetry traffic:

```sql
CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_endpoints_tenant_hostname
    ON endpoints (tenant_id, hostname);
```

The transactional outbox and automation cursor tables are created at startup;
review their storage/retention needs and PostgreSQL capacity before a high-rate
production rollout.

## 7. Site connector deployment

Create a one-time enrollment code in **Connectors** for the correct tenant.
Choose Docker Compose on Linux or the self-contained Windows executable; both
use the same connector enrollment API. The deployment page supplies the
configured public API origin.

### Docker Compose on Linux

Save this as `docker-compose.yml`. The image is published for amd64 and arm64;
Compose pulls it when starting and creates a persistent Docker-managed volume
for the connector credential.

```yaml
services:
  chargepilot-connector:
    image: endusercompute/chargepilot-connector:sha-f9c01a016d3a2e706c8a50a12c3aa5ae73da38b2
    container_name: chargepilot-connector
    network_mode: host
    restart: unless-stopped
    read_only: true
    tmpfs:
      - /tmp:rw,noexec,nosuid,size=16m
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    environment:
      CHARGEPILOT_CONNECTOR_SERVER_URL: https://api-chargepilot.endusercompute.in
      CHARGEPILOT_CONNECTOR_ENROLLMENT_CODE: ${CHARGEPILOT_CONNECTOR_ENROLLMENT_CODE:-}
      CHARGEPILOT_CONNECTOR_CONFIG: /data/connector-config.json
    volumes:
      - connector-data:/data

volumes:
  connector-data:
```

Pass the one-time code as an environment variable when starting it for the
first time:

```sh
read -rsp 'One-time ChargePilot code: ' CHARGEPILOT_CONNECTOR_ENROLLMENT_CODE && echo && export CHARGEPILOT_CONNECTOR_ENROLLMENT_CODE && docker compose up -d && unset CHARGEPILOT_CONNECTOR_ENROLLMENT_CODE
```

This prompts without recording the code in shell history. It is still visible
in Docker container metadata while configured. Once the connector is online,
run `docker compose up -d --force-recreate` without setting the variable to
remove the code from the container; the permanent credential remains in the
Docker-managed volume. No `connector-data` directory, enrollment-code file, or
ownership commands are needed.

### Windows executable

The Site Connectors page also provides `ChargePilotConnector.exe`. Open an
elevated PowerShell window in the download folder and run:

```powershell
.\ChargePilotConnector.exe install --server-url "https://api.example.com"
```

The executable requests administrator permission, securely prompts for the
one-time code, and installs an automatically starting Windows service under
the restricted LocalService account. It stores its connector credential in
`%ProgramData%\ChargePilot\connector-config.json`, with the directory ACL
limited to SYSTEM, Administrators, and the service identity. Rotating logs are
stored under `%ProgramData%\ChargePilot\logs`. The binary is unsigned;
Windows SmartScreen may display an unknown-publisher warning. Service controls
are available through `ChargePilotConnector.exe status`, `start`, `stop`, and
`uninstall`.
Updates are manual: stop the service, replace
`%ProgramFiles%\ChargePilot\Connector\ChargePilotConnector.exe`, then start
the service again. Uninstall deletes the local credential but does not revoke
the server-side connector; revoke it in ChargePilot before removing a host.

The API does not serve the connector source archive or source-based Python
installer. Use an authorized repository checkout for source builds.

### Windows agent

On **Set up a device**, select the workspace, create an enrollment token, and
run the generated PowerShell bootstrap on the Windows device. It downloads the
self-contained executable over HTTPS and opens its configuration UI with an
administrator prompt. Enter the enrollment token in the UI, select the device
name and class, set the reporting interval, and choose **Save and start
service**. The token is not passed as a process argument. The agent runs as
the built-in LocalSystem service account, so it reports without a user logged
in. Its encrypted configuration is stored at
`%ProgramData%\ChargePilot\Agent\config.json`; the credential is protected by
machine-scoped DPAPI and the directory ACL allows only SYSTEM and
Administrators. Setup migrates the existing Windows user-scoped DPAPI
configuration when available and removes the legacy scheduled task after the
service starts. The service does not use Task Scheduler.

For command-line setup and operations, open an elevated PowerShell window in
the executable directory:

```powershell
.\ChargePilotAgent.exe install --class laptop --interval-minutes 5
.\ChargePilotAgent.exe status
.\ChargePilotAgent.exe start
.\ChargePilotAgent.exe stop
.\ChargePilotAgent.exe send-once
.\ChargePilotAgent.exe uninstall
```

`install` and `configure` prompt for the enrollment token without showing it;
never put a token on the command line. `uninstall` removes the service and
legacy task but keeps local config for reinstall. Use
`uninstall --purge-config` to also delete the saved enrollment. Uninstalling
does not delete the executable from Program Files. The executable is unsigned,
so Windows may show a SmartScreen warning. Public release assets contain no
credentials.
Setup APIs and token management remain authenticated. Existing Windows agents
using the legacy shared-token protocol must use their assigned tenant's token;
the global token is only for unassigned endpoints.

### macOS agent

On **Set up a device**, choose the correct tenant and create a reusable
24-hour enrollment token. The same token can enroll multiple devices across
enabled platforms until it expires or is revoked. Each admin may have up to
five active tokens across workspaces; the creator can reveal or hide each
active token until it expires. Expired and revoked tokens are hidden.
Download the macOS DMG from ChargePilot **Set up a device**, move the app to
Applications, and enter the enrollment token in the menu-bar app. The API origin is fixed,
the Mac computer name is used automatically, and serial numbers are not
collected. The per-install credential is stored in the user's Keychain. The
development DMG is unsigned and not notarized; follow the macOS approval
prompt if needed. The app reports only while running and the Mac is awake.
The source project requires an authorized checkout of the private repository.
Revoke a token to prevent new enrollments and revoke individual endpoint
credentials from the **Endpoints** page to stop already-enrolled devices. New
endpoints have automation enabled by default; the worker only
acts on fresh samples from an allow-listed platform when an enabled,
tenant-matching mapping exists.

Keep the connector on the switch LAN and allow outbound HTTPS plus local Tuya
traffic (UDP 6666, 6667, 7000 and TCP 6668). Assign switches to the enrolled
connector on the **Switches** page.

## 9. Device and mapping workflow

1. Enroll a connector on the LAN where the Tuya device is located.
2. Discover the device through that connector, or add it manually.
3. Save its device ID, local key, IP, protocol version, and device type.
4. Assign the device to the correct connector.
5. Enroll supported devices using a workspace enrollment token. If a legacy
   Windows device was registered with the global token, assign it to the tenant
   from the Super Admin Endpoints page, then re-run its installer using the
   tenant-specific command.
6. Create a mapping only when the endpoint and switch belong to the same tenant.
   Tenant ownership is visible on the dashboard, endpoint/switch lists, and
   mapping form.
7. Confirm the channel index and thresholds before enabling automation.

The default thresholds are `on_threshold = 79`, `off_threshold = 99`, and `minimum_state_change_interval = 300` seconds.

## 10. Operational checklist

- Keep `.env` and database backups private; do not commit secrets.
- Confirm `docker compose ps` shows both services healthy.
- Keep PostgreSQL storage in the named volume and back it up before updates.
- Verify the connector is online and the Tuya device is reachable from its LAN.
- Confirm device protocol version and channel index.
- Inspect automation events after failed or unexpected state changes.

## 11. Validation commands

```bash
pytest tests/unit/test_rule_engine.py -q
pytest tests/api/test_device_mapping_crud.py -q
```

## 12. Important cautions

- The current authentication flow is intentionally simple and should not be treated as a complete production security boundary.
- Local keys are encrypted at rest using `CHARGEPILOT_ENCRYPTION_KEY`; backups
  must preserve the matching key setting.
- `TinyTuya` payloads vary by device family; do not assume a flat boolean status.
- Commands are desired-state, leased, and expire; inspect the command row and
  resulting event when troubleshooting delayed or failed work.
- The cloud app cannot control a device whose LAN has no active connector.
