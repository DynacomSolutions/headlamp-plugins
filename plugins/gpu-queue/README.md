# gpu-queue

A [Headlamp](https://headlamp.dev/) plugin that inspects cluster GPU nodes, active GPU holders,
and queued `AgentSession` jobs, with confirmation dialogs to cancel sessions or yield preemptible
pods. It adds a **GPU Queue** sidebar entry at `/gpu-queue`.

## What the page shows

- **GPU nodes**: auto-discovered from `Nodes` with allocatable `nvidia.com/gpu` or `amd.com/gpu`.
  Each card shows the node name, GPU resource, in-use versus allocatable count, and a status badge
  (`Free`, `Active`, `Yieldable`, or `Queued`). Clicking a node card filters the tables below.
- **Active GPU holders**: non-terminal pods requesting `nvidia.com/gpu` or `amd.com/gpu`, with
  pod link, node and GPU count, workload metadata (toolset, model, app name, session, repo or
  command), `priorityClassName`, a `Yieldable` badge when `<domain>/gpu-yieldable=true`, running
  duration, lease or TTL remaining (`detached-max-seconds` or `activeDeadlineSeconds`), and the T3
  thread ID.
- **Queued GPU jobs**: `AgentSession` objects in `Pending` phase with reason `GPUBusy`, sorted
  FIFO by `metadata.creationTimestamp`, showing queue position, session name, target node,
  workload, T3 thread ID, wait duration, and status message.
- **Operator actions**:
  - **Cancel** deletes a queued or running `AgentSession` after confirmation.
  - **Yield** deletes a pod marked `gpu-yieldable=true` after confirmation so Kubernetes can
    recreate it after higher-priority GPU work finishes.

## Configuration

Settings are layered: browser-local plugin settings override an optional `defaults.json` placed
next to `main.js`, which overrides the built-in defaults.

| Key | Default | Meaning |
| --- | --- | --- |
| `sessionGroup` | `agents.example.com` | API group of `AgentSession` custom resources |
| `sessionVersion` | `v1alpha1` | API version of `AgentSession` custom resources |
| `sessionNamespace` | `agents` | Namespace holding `AgentSession` objects |
| `labelDomain` | `example.com` | Domain suffix for custom pod and session labels and annotations |
| `refreshSeconds` | `10` | Auto-refresh interval, between 2 and 300 seconds |

Example `defaults.json`:

```json
{
  "sessionGroup": "agents.example.com",
  "sessionVersion": "v1alpha1",
  "sessionNamespace": "agents",
  "labelDomain": "example.com",
  "refreshSeconds": 10
}
```

## Development

```bash
npm ci
npm run tsc
npm run lint
npm test
npm run build
```
