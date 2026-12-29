---
name: k3s-validation
description: "Use when validating ChargePilot changes on Linux, Docker, Kubernetes, or the authorized k3s cluster, including local-development integration checks and post-deployment image verification."
---

# ChargePilot k3s Validation

Use the local Colima cluster for the current development deployment and the
authorized Linux host only when Linux-specific or remote-host validation is
needed. The deployed cluster is shared infrastructure, not a disposable test
cluster.

## Host and safety boundaries

- Local cluster: Colima profile `default`, Kubernetes context `colima`.
- Remote Linux host: `chargepilot-k3s` (operator-configured local SSH alias;
  keep the actual host address and identity details out of the repository).
- Confirm `kubectl config current-context` before every cluster operation; do
  not silently switch contexts.
- Connect with the existing SSH configuration/key; never store credentials in
  the repository or print secrets from the host.
- Read `.github/instructions/DEPLOYMENT.md` before remote operations.
- Prefer read-only `kubectl get`, `describe`, `logs`, rollout status, and
  Docker inspection.
- Do not change workloads, persistent data, or cluster configuration unless
  the user explicitly requests that specific operation.
- Never use production data for test fixtures or destructive tests.

## Development and deployment procedure

1. Run the smallest relevant local tests and builds first.
2. Confirm the intended kube context for local checks. For remote checks, use
   SSH with non-interactive existing credentials and bounded commands; the
   configured kubeconfig may require `sudo -n kubectl`.
3. For integration validation, inspect namespace, workload readiness, pod
   status, and the exact image tags before and after a test. Avoid making
   changes to shared workloads for ad-hoc experiments.
4. For a requested application deployment, push the approved change to
   `main` and let the successful CI run trigger the repository's image publish
   and GitOps manifest update workflow. Do not manually change image tags or
   apply manifests unless explicitly requested.
5. Verify the GitHub Actions results, GitOps manifest source-SHA tags, k3s
   rollout status, deployed image tags, and ready pods. Report any delay or
   failure without claiming deployment success.

Example read-only checks:

```sh
kubectl config current-context
kubectl -n argocd get application chargepilot
kubectl -n chargepilot get deployments,statefulsets,pods -o wide
kubectl -n chargepilot-docs get deployments,statefulsets,pods -o wide

ssh -o BatchMode=yes chargepilot-k3s \
  'sudo -n kubectl get deployments -A -o wide'
ssh -o BatchMode=yes chargepilot-k3s \
  'sudo -n kubectl get pods -A -o wide'
```
