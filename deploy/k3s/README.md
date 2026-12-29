# ChargePilot on k3s: Live Setup and Rebuild Notes

This document describes the ChargePilot k3s deployment for operators and AI
agents that need to rebuild or recover it. It combines the checked-in manifests
with an inspection of the local Colima cluster on 2026-12-29, including the
Sensor Scripts and tenant-branding schema upgrades. Treat live replica counts,
image tags, and Argo CD revision as a dated snapshot; the manifests and GitOps
repository are the desired-state source.

For general deployment workflows, secret creation, upgrades, and safety rules,
see [the deployment guide](../../.github/instructions/DEPLOYMENT.md). Do not
copy credentials from the live cluster into this document or Git.

## Current live cluster snapshot

- Namespaces: `chargepilot` and `chargepilot-docs`.
- Cluster: local Colima profile `default`, Kubernetes context `colima`, one
  Ready ARM64 k3s node running Ubuntu 24.04.4 LTS, kernel `6.8.0-117-generic`,
  k3s `v1.35.0+k3s1`, and Docker `29.5.2`. The Colima profile has 4 CPUs,
  6 GiB memory, and a 100 GiB virtual disk.
- Argo CD Application `argocd/chargepilot` uses
  `https://github.com/jsramitgupta/ChargePilot.git`, branch `main`, and path
  `deploy/k3s`. Argo CD is synced to route commit
  `8164681ee238065266535d163a2a387b7beda41b`; the preceding image-promotion
  revision `bf8b7e46f3520caf8216863e1dd5db5f8d96c6f3` updates the API image
  tag. The API image was built from
  `c4e6cb55493b42ccc427156ca83115c406150551`, the frontend image from
  `3ab2d2af335f601088f225c75e430a2ff1194174`, and the docs-CMS image from
  `67ada711c5bf4dbebc302735f4724d8f4e588cf7`. Later documentation-only commits
  can advance the Argo CD source revision without changing these image tags.
  The checked-in Application uses SSH while the live Application uses HTTPS.
  The GitHub repository is public; configure and verify a read-only Argo CD
  deploy key before making it private.
- API, frontend, outbox relay, and automation consumer are each at one Ready
  replica. All six pods in `chargepilot` and all three pods in
  `chargepilot-docs` were Running and Ready after rollout.
- API-family image:
  `endusercompute/chargepilot-api:sha-0cbb1f28baf921e2b57a2326d2c3dee19d1172bb`.
  The API, relay, and consumer use this same image.
- Frontend image:
  `endusercompute/chargepilot-frontend:sha-3ab2d2af335f601088f225c75e430a2ff1194174`.
- Docs web image:
  `endusercompute/chargepilot-docs-web:sha-7296db79381dc6fa5800b951c509819cf4292280`;
  this image was unchanged by the Smart Groups update.
- Docs CMS image:
  `endusercompute/chargepilot-docs-cms:sha-67ada711c5bf4dbebc302735f4724d8f4e588cf7`.
- Data images: `postgres:16-alpine` and `apache/kafka:4.1.1`.
- PostgreSQL and Kafka are each one Ready StatefulSet replica. Their
  `local-path` claims are 20 GiB and 10 GiB; the docs PostgreSQL claim is
  2 GiB. These volumes are local to the Colima node.
- The Sensor Scripts migration was applied after verifying a private database
  backup and testing the upgrade and rollback against a restored copy. Before
  the tenant-branding migration, a fresh private full backup was restored in
  an isolated PostgreSQL 16 container; the migration passed twice and its
  rollback was verified against a schema-only restore.
- `chargepilot-runtime`, `chargepilot-dockerhub`, `docs-runtime`, and
  `chargepilot-docs-dockerhub` Secrets are present. The optional
  `chargepilot-smtp` and `chargepilot-agent-release` Secrets were absent from
  the inspected namespaces.
- The separately managed Gateway API listener
  `istio-ingress/public-gateway` reports `Accepted` and `Programmed` on HTTPS
  port 443. The ChargePilot Argo CD Application manages its Istio Gateway and
  VirtualServices, plus the docs HTTPRoute; the public Gateway itself is
  managed separately.
- The docs HTTPRoute is `Accepted` with `ResolvedRefs=True`. It sends `/api`
  to `docs-cms:1337` and other paths to `docs-web:3000`. The public docs root
  and `/api/public/guides` both returned HTTP 200 through Cloudflare. Direct
  host access to the Colima load-balancer address timed out.
- The docs PostgreSQL PVC uses node-local `local-path` storage. No independent
  backup/restore destination has been verified, and the first Strapi editor
  account was not checked during this inspection.

The Argo CD Git revision and the immutable application image tags are separate
revision identifiers. Keep both: Argo CD tracks the GitOps source; the tags
identify the built application and documentation images.

### Private repository and image prerequisites

The manifests reference `chargepilot-dockerhub` in `chargepilot` and
`chargepilot-docs-dockerhub` in `chargepilot-docs`; both pull Secrets are
present in the local cluster. Recreate namespace-local pull-only Secrets when
bootstrapping another cluster. `chargepilot-agent-release` is optional and
was absent locally; create it if the API must read private GitHub release
metadata while continuing to serve allow-listed agent binaries publicly.
Before making the GitHub repository private, migrate the live Argo CD
Application from HTTPS to SSH with a registered read-only deploy key. See the
ordered procedure in
[the deployment guide](../../.github/instructions/DEPLOYMENT.md).

## Runtime topology

```text
Local browser
  HTTPS hostnames
    console-chargepilot.endusercompute.in
    api-chargepilot.endusercompute.in
    docs-chargepilot.endusercompute.in
        |
        v
Gateway API: istio-ingress/public-gateway
  TLS listener on 443; generated Service: public-gateway-istio
  console and API HTTPRoutes -> frontend and API ClusterIP Services
  docs HTTPRoute -> /api to docs-cms:1337; other paths to docs-web:3000

ChargePilot Argo CD Application
  Istio Gateway: chargepilot/chargepilot-gateway (HTTP on port 80)
  VirtualServices -> frontend, API, and docs-web ClusterIP Services

chargepilot-api:8000
  |-- PostgreSQL: chargepilot-postgres:5432 (ClusterIP)
  |-- Kafka: chargepilot-kafka:9092 (headless ClusterIP)
  `-- health/readiness endpoint used by dependent workers

chargepilot-outbox-relay -> PostgreSQL + Kafka + API readiness
chargepilot-automation   -> PostgreSQL + Kafka + API readiness
```

The `chargepilot` namespace contains four Deployments and two StatefulSets.
Only the API and frontend have client-facing Services. PostgreSQL and Kafka
have private cluster Services; neither should be published through a public
route, LoadBalancer, or NodePort. The checked-in Istio Gateway accepts HTTP on
port 80. The local HTTPS Gateway API listener is managed separately from the
ChargePilot Argo CD Application; its relationship to the checked-in Istio
Gateway is not fully represented by this repository. The missing docs
HTTPRoute and the failed direct host connection must be resolved before
claiming that all public hostnames work.

There is no site-connector workload in this namespace. Tuya device control
continues to run through separately installed site connectors on the device
LANs, which connect outbound to the ChargePilot API.

## Workloads and runtime settings

All workloads use one replica and `revisionHistoryLimit: 1`. The Deployments
run as UID/GID `10001`, non-root, with `RuntimeDefault` seccomp. Application
containers disallow privilege escalation, use a read-only root filesystem,
and drop all Linux capabilities. The API, relay, and automation containers
mount a 64 MiB `emptyDir` at `/tmp`.

| Workload | Container / command | Requests | Limits | Health / dependencies |
| --- | --- | --- | --- | --- |
| `chargepilot-api` | `api`; listens on 8000 | 250m CPU, 384Mi | 1 CPU, 1Gi | Startup/liveness `/health`; readiness `/ready`; init waits for PostgreSQL |
| `chargepilot-frontend` | `frontend`; listens on 5173 | 50m CPU, 64Mi | 250m CPU, 256Mi | Startup/liveness/readiness `/` |
| `chargepilot-outbox-relay` | `python -m app.workers outbox-relay` | 100m CPU, 128Mi | 500m CPU, 512Mi | Init waits for PostgreSQL, Kafka, and API `/ready` |
| `chargepilot-automation` | `python -m app.workers automation-consumer` | 250m CPU, 256Mi | 1 CPU, 1Gi | Init waits for PostgreSQL, Kafka, and API `/ready` |
| `chargepilot-postgres` | PostgreSQL 16 Alpine | 250m CPU, 512Mi | 1 CPU, 2Gi | `pg_isready` probes |
| `chargepilot-kafka` | Apache Kafka 4.1.1, KRaft broker/controller | 250m CPU, 768Mi | 1 CPU, 2Gi | Kafka topics-list startup/readiness probes; TCP liveness |

All four application Deployments set `CHARGEPILOT_ENVIRONMENT=production`.
The API and worker Deployments also set secure session cookies. The frontend
has the public API and frontend origins wired in its Deployment. It fetches the
public Turnstile site key from the API; no Turnstile key is injected into the
frontend container.

### PostgreSQL

- StatefulSet and private Service: `chargepilot-postgres`.
- One replica; database and user are both `chargepilot`.
- Port 5432; application URL uses the internal service hostname
  `chargepilot-postgres:5432`.
- Password comes from `chargepilot-runtime` key
  `CHARGEPILOT_POSTGRES_PASSWORD`.
- Claim template `data`: 20 GiB, `ReadWriteOnce`.

### Kafka

- Single KRaft broker/controller StatefulSet: `chargepilot-kafka`, node ID 1.
- Headless Service ports 9092 (PLAINTEXT broker) and 9093 (controller).
- Advertised broker: `chargepilot-kafka.chargepilot.svc.cluster.local:9092`.
- Internal PLAINTEXT only; no TLS/SASL is configured for this single-node
  in-cluster topology.
- 24 partitions by default, automatic topic creation enabled, replication
  factors set to 1.
- Claim template `data`: 10 GiB, `ReadWriteOnce`.

## Persistence and recovery constraints

Both PVCs were Bound to the `local-path` StorageClass. It is the default
`rancher.io/local-path` provisioner, with `Delete` reclaim policy, no volume
expansion, and `WaitForFirstConsumer` binding. These are node-local volumes;
they are not replicated or a backup.

This is a single-node deployment, not HA or a demonstrated large-scale
topology. Node or disk failure can make both application data stores
unavailable. No Kubernetes CronJobs or Jobs were present in the `chargepilot`
namespace at inspection time; backups outside the cluster were not checked.
Before rebuilding or replacing the node, arrange and test independent
PostgreSQL and Kafka recovery/backup procedures. Do not
delete, replace, or reinitialize existing PVCs as part of a routine app
rebuild. In particular, preserve `CHARGEPILOT_ENCRYPTION_KEY`: changing it
can make encrypted device local keys unreadable.

## Configuration and Secrets

Secrets are created out of band, are not part of the checked-in Kustomize
resources, and must not be committed or printed. The live inspection exposed
key names only, never secret values.

### `chargepilot-runtime` Secret

The local `chargepilot-runtime` Secret contained these keys:

```text
CHARGEPILOT_ADMIN_PASSWORD
CHARGEPILOT_ADMIN_USERNAME
CHARGEPILOT_API_URL
CHARGEPILOT_DATABASE_URL
CHARGEPILOT_ENCRYPTION_KEY
CHARGEPILOT_FRONTEND_URL
CHARGEPILOT_KAFKA_BOOTSTRAP_SERVERS
CHARGEPILOT_KAFKA_SECURITY_PROTOCOL
CHARGEPILOT_POSTGRES_PASSWORD
CHARGEPILOT_SECRET_KEY
CHARGEPILOT_SESSION_COOKIE_SAMESITE
CHARGEPILOT_SESSION_COOKIE_SECURE
CHARGEPILOT_TELEMETRY_CONSUMER_GROUP
CHARGEPILOT_TELEMETRY_DEAD_LETTER_TOPIC
CHARGEPILOT_TELEMETRY_KAFKA_TOPIC
```

The API and worker Deployments load this Secret with `envFrom`. Turnstile and
support-inbox environment values are optional fallbacks; Super Admins can
configure these in Advanced settings after the initial sign-in. For the
canonical value-generation and Secret-creation procedure, follow the
first-deployment section in [the deployment guide](../../.github/instructions/DEPLOYMENT.md);
never use placeholder credentials or copy a Secret from another environment.

### `chargepilot-smtp` Secret

This optional Secret is loaded into the API container when present. It was not
present in the local cluster during this inspection. Configure it using the
SMTP instructions in [the deployment guide](../../.github/instructions/DEPLOYMENT.md)
without replacing `chargepilot-runtime`.

## GitOps source of truth

- Argo CD Application manifest: `deploy/argocd/chargepilot.yaml`.
- Kustomize root: `deploy/k3s/kustomization.yaml`.
- Resources: `namespace.yaml`, `datastore.yaml`, `workloads.yaml`,
  `istio.yaml`.
- Destination namespace: `chargepilot`.
- Target branch: `main`; automated sync, prune, and self-heal are enabled.
- The kustomization pins the API, frontend, docs web, and docs CMS to immutable
  `sha-<commit>` image tags. The live tags at the snapshot date are listed
  above.
- Runtime and SMTP Secrets are out-of-band prerequisites, not Argo CD-managed
  resources.

Do not manually patch the shared cluster or PVCs to perform a routine app
rebuild. Merge reviewed desired-state changes to `main`, let CI and the
image-publish/GitOps workflows complete, and let Argo CD reconcile. See
[the deployment guide](../../.github/instructions/DEPLOYMENT.md) for workflow
prerequisites and the specific first-deployment process.

## Rebuild and verification checklist

For a fresh installation, follow the deployment guide rather than applying
resources blindly. The high-level dependencies are:

1. Provision a supported k3s cluster and confirm node storage capacity. This
   checked-in configuration expects one node and `local-path`; it does not
   provide HA or a storage migration.
2. Build, scan, and publish the API and frontend images through the approved
   repository workflows. Update only immutable published tags in the GitOps
   source. Do not assume old image tags remain available in a registry.
3. Create namespace `chargepilot` and out-of-band Secrets before workloads
   start. Set the database URL to the in-namespace PostgreSQL Service and
   Kafka bootstrap URL to the in-namespace Kafka Service. Generate new
   credentials for a new environment; preserve keys only when restoring the
   matching database and encrypted device state.
4. Configure a route for every public hostname. If using the checked-in
   HTTP-only Istio Gateway, terminate HTTPS at an edge proxy and connect to its
   HTTP listener. If using a Gateway API HTTPS listener, attach an HTTPRoute
   for every hostname and verify the certificate and backend Service.
5. Install/sync the Argo CD Application and wait for all six workloads and both
   PVCs. Do not claim recovery until API readiness and external HTTPS routes
   have also been verified.
6. Restore data only from a separately verified backup and reviewed
   migration/rollback plan. Database startup `create_all()` is not a
   substitute for reviewed production schema migrations.

Read-only inspection commands for this local Colima cluster are:

```bash
kubectl config current-context
kubectl -n argocd get application chargepilot
kubectl -n chargepilot get deployments,statefulsets,pods,services,pvc -o wide
kubectl -n chargepilot-docs get deployments,statefulsets,pods,services,pvc -o wide
kubectl get gateways.gateway.networking.k8s.io,httproutes.gateway.networking.k8s.io -A
```

Confirm that the current context is `colima` before inspecting this local
cluster. For authorized remote Linux checks, configure and use the SSH alias
described in [the deployment guide](../../.github/instructions/DEPLOYMENT.md).

Do not run `kubectl get secret -o yaml`, print decoded Secret values, restart
production workloads, change image tags, or apply manifests as part of
read-only inspection. Secret key names can be inspected without displaying
values when necessary.

## Architecture limitations to retain

- PostgreSQL and Kafka are single-replica, node-local services with no
  in-cluster backup Jobs or replication observed.
- PostgreSQL is not sharded. The 10M registered / 1M active endpoint figures
  are product targets, not measured capacity claims.
- Kafka is a development/starter single-broker configuration; production
  scaling requires reviewed security, replication, and capacity work.
- API, outbox relay, and automation consumer are separate roles but share the
  same PostgreSQL schema and Kafka cluster.
- Device control is site-local: retain the separately deployed connector
  architecture and do not route cloud pods directly to Tuya LAN devices.

## Documentation site

The Next.js site, Strapi CMS, and dedicated PostgreSQL StatefulSet are deployed
in the `chargepilot-docs` namespace. All three were Ready after the latest
rollout; the docs web Service returned HTTP 200 from inside the cluster. The
`chargepilot-docs` HTTPRoute is managed by Argo CD, attached to
`istio-ingress/public-gateway`, and reports `Accepted` with resolved backend
references. The public docs root and `/api/public/guides` returned HTTP 200
through Cloudflare. The Gateway API Gateway itself remains managed separately
from the ChargePilot Argo CD Application. See
[the docs-site reference](../../.github/instructions/DOCS_SITE.md) for content
ownership and release behavior.

The docs PostgreSQL PVC is node-local `local-path` storage. No independent
backup/restore path has been verified; establish and test one before relying
on this content as the sole copy. The first Strapi editor account was not
checked during this inspection. Create it through an authorized Kubernetes
port-forward, never through the public hostname. For a new environment,
provision the `docs-runtime` Secret out of band before Argo CD starts the
workloads; never commit or print its values. Use the successful CI, image-scan,
and GitOps publisher workflow for upgrades. Do not apply `docs.yaml` or set
image tags by hand.

The CMS pins patched production dependencies and carries a versioned Zod 4
compatibility patch for `koa-session`. CI requires the production npm audit to
have no high or critical findings, and the image scanner remains authoritative
for published containers. Moderate dependency advisories may remain and must
be reviewed during upgrades; do not bypass either gate. The admin bootstrap
route must stay internal: create the first editor account through an
authorized Kubernetes port-forward, never through the public docs hostname.
