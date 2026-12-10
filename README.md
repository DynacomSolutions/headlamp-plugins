# headlamp-plugins

Fourteen plugins that bring everyday cluster operations into [Headlamp](https://headlamp.dev/):
spot slow disks, see where CI jobs are running, find application URLs, manage
notifications, understand agent memory pressure, track component updates, browse container registry contents, track VM images, watch server temperatures and power, see where CPU, memory, disk and network go, check uptime from several sites, watch the check-in of every recurring job, read incident diagnoses, and build dashboards of widgets.

Built with `@kinvolk/headlamp-plugin` (TypeScript + React). Install the plugins
you need; each has its own release archive and configuration.

| Plugin | Use it to… | Setup guide |
| --- | --- | --- |
| [Disk health](#disk-health) | Compare SMART health, free space and disk performance across nodes | [Configuration and metrics](plugins/disk-health/README.md) |
| [GitHub Runners](#github-runners) | See runner capacity, active jobs and ARC resources together | [Resources and optional enrichment](plugins/github-runners/README.md) |
| [GPU Queue](plugins/gpu-queue/README.md) | Inspect GPU nodes, active GPU pods and queued AgentSessions, with cancel and yield actions | [Settings and actions](plugins/gpu-queue/README.md) |
| [Browser Profiles](plugins/browser-profiles/README.md) | Manage on-demand browser profiles, VPN exits, active leases, human-attention prompts and live VNC sessions | [Settings, API and VNC](plugins/browser-profiles/README.md) |
| [Sites](#sites) | Find an application's URL and the Mappings behind it | [Hostname suffixes and access](plugins/sites/README.md) |
| [Alerting](#alerting) | Configure notification channels, routes and test delivery | [CRDs, web push and GitOps](plugins/alerting/README.md) |
| [Agent resources](#agent-resources) | Inspect and set T3 agent memory limits, pressure and recent kernel events | [Backend and permissions](plugins/agent-resource/README.md) |
| [Updates](#updates) | See which components have updates and what blocks them | [Data source and URLs](plugins/updates/README.md) |
| [Registry](#registry) | Browse registry repositories, tags, digests and sizes | [Backend and settings](plugins/registry/README.md) |
| [VM images](#vm-images) | See KubeVirt disks, VM images in the registry and what uses them | [Backend, settings and RBAC](plugins/vm-images/README.md) |
| [Node hardware](#node-hardware) | See server temperatures and estimated power draw per node | [Queries and metrics](plugins/node-hardware/README.md) |
| [Usage](#usage) | Break down CPU, memory, disk and network usage by namespace, workload, Service, node or label | [Queries and the label join](plugins/usage/README.md) |
| [Uptime](#uptime) | Check HTTP, TCP, TLS, DNS and ICMP targets from several sites, with history | [Labels and scrape config](plugins/uptime/README.md) |
| [Workflows](#workflows) | Watch every recurring job of an app and its CronJobs and workloads: status, last success, failures, next due | [Contract, settings and RBAC](plugins/workflows/README.md) |
| [Incidents](#incidents) | Read the agent's alert diagnoses, rendered from A2UI | [Settings, RBAC and the renderer](plugins/incidents/README.md) |
| [Dashboards](#dashboards) | Build, save and view dashboards of widgets in tabs and sections | [Storage, URLs and the widget contract](plugins/dashboards/README.md) |

## Agent layer

[`agent/`](agent/README.md) is a read-only MCP server (spec 2026-07-28, stateless)
over everything these plugins and Headlamp see, with an incident-diagnosis agent
for MCP and ACP hosts and a vmalert webhook. Plugins add their own typed data
providers in `plugins/<plugin>/agent/provider.ts`. Tool results and diagnoses
carry A2UI v1.0, which the Incidents plugin renders.

An Android app, [Headlamps](android/README.md), shows per-node CPU and memory widgets and a usage dashboard of CPU and memory rings from your Headlamp instances.

## A tour of the plugins

These are screenshots of the running plugins, with names and identifying
content replaced in the browser before capture. They show real layouts and
status indicators with illustrative identities. Click an image to view it at
full size.

### Disk health

A disk can pass SMART checks and still be the reason a workload feels slow.
The **Disks** page brings capacity, SMART health and performance into one place;
node details and the Nodes list also expose disk health.

![Disk performance table showing per-worker latency, IOPS, throughput and utilisation, with high latency highlighted in red](docs/screenshots/disk-performance.png)

**Example:** a workload is taking longer on `worker-1`. Open **Disks →
Performance**, compare its write latency and utilisation with the other nodes,
then check capacity and SMART counters. The screenshot shows how elevated
latency stands out alongside throughput and I/O pressure, rather than being
hidden behind a healthy SMART result.

Performance values use five-minute rates. The plugin needs a
Prometheus-compatible query endpoint and the relevant disk metrics; the
[setup guide](plugins/disk-health/README.md) lists the queries and settings.

### GitHub Runners

Follow a job from available capacity to its runner, scale set and Kubernetes
pod. **Overview**, **Capacity**, **Scale sets**, **Runners**, **Listeners** and
**History** provide different views of the same runner fleet.

![GitHub Runners overview with readiness counters, pool filters and cards for Linux workers and external builders](docs/screenshots/github-runners.png)

**Example:** a workflow is queued. Check pending runners and node readiness,
filter to its pool, then open the scale set and listener views to see whether
ARC is provisioning a runner. The overview also distinguishes Kubernetes nodes
from registered external builders, including standby and best-effort capacity
when that information is supplied.

The core dashboard watches ARC and Kubernetes resources. Optional backend
enrichment adds job details and history; the browser does not need a GitHub
token or make GitHub API calls. See the
[resource and enrichment guide](plugins/github-runners/README.md).

### Sites

Turn Emissary `Mapping` resources into a searchable application directory.
Mappings for paths and host aliases are grouped into one site, with links to
the application and the resources that route to it.

![Sites directory showing example application URLs, namespaces, backing services and Mapping links](docs/screenshots/sites.png)

**Example:** someone asks where the team portal is deployed. Search for
`team-portal`, narrow the namespace, open the site, or follow its Mapping links
to inspect the backing service. Multiple paths and aliases stay together
instead of appearing as unrelated applications.

Needs read access to `mappings.getambassador.io`. Configure the hostname
suffixes to match your deployment; the default view selects tailnet sites.
See the [Sites guide](plugins/sites/README.md).

### Alerting

Manage **Channels**, **Routes** and **Status** from Headlamp. Channels support
email, ntfy, Pushover, webhooks and web push; routes select which notifications
go to which channels.

![Notification channels with enabled state, alert kinds, delivery results and test actions, plus a browser device subscription](docs/screenshots/alerting-channels.png)

**Example:** send daily summaries to email and outages to browser
notifications. Choose the alert kinds on each channel, configure the route,
then use **Send test** and inspect the last result. Web push subscriptions
appear below the channels so you can see which devices receive notifications.

A simple route to an existing `browser-alerts` channel looks like this:

```yaml
apiVersion: alerting.example.com/v1alpha1
kind: AlertRoute
metadata:
  name: web-alerts
  namespace: monitoring
spec:
  channels: [browser-alerts]
  match:
    targets: [web]
    kinds: [urgent, recovery]
```

Needs the alerting CRDs and a backend that processes them and delivers
notifications. UI saves change the cluster live. **Copy YAML** and **Download
YAML** let you carry configuration into Git yourself; for resources already
managed by GitOps, follow the [field ownership guidance](plugins/alerting/README.md#git-and-the-ui).
Secret references are shown by name and key, without displaying their values.

### Agent resources

See the T3 Code agents slice and each agent session's scope alongside their
soft and hard memory limits, the default limit for every agent, and the node's
pod memory by QoS class. Usage bars, swap, recent kernel events and pressure stall information
help explain whether a task is merely using memory or being throttled.

![Agent resources dashboard with host headroom, anonymised task warnings, usage bars, memory limits and recent event counters](docs/screenshots/agent-resource.png)

**Example:** an agent slows down during a build. Filter by directory, session
or command and compare usage and peak with `memory.high` and `memory.max`.
Check recent `high`, `max`, `oom` and `oom kill` events together with stall
time. The amber marker is the soft limit; the red marker is the hard limit.

With write access, **Edit** changes the limit for all agents (saved
persistently) or for one agent (until it ends), and **Edit default** changes
the default for every agent. This plugin requires the separate agent-resource backend;
it does not derive host cgroup data from Kubernetes metrics. See the
[backend setup and access guide](plugins/agent-resource/README.md).

### Updates

See which cluster components have a newer release, which updates are blocked
and by what, and whether any node runs a different Kubernetes version from the
server.

**Example:** a new k3s release is out but marked **Blocked**. Open the component
to see that a dependency does not yet support it, which version it needs, and a
link to the source. Filters and sorting live in the URL, so a view can be shared.

Needs read access to the `version-tracker-report` ConfigMap. See the
[data source guide](plugins/updates/README.md).

### Registry

List the repositories in a container registry with their tags, short digests
(with a copy button), sizes, creation times and platforms. Search by name and
sort by name, size or last created.

**Example:** find out how large a build image has grown. Search for the
repository, sort by size, expand the row and compare the tags.

Needs a read-only catalogue backend, reached through the Kubernetes service
proxy. See the [backend and settings guide](plugins/registry/README.md).

### VM images

KubeVirt disks (DataSources, DataImportCrons, DataVolumes and each VM's
volumes), the VM images in the registry, and which pods on virtual-kubelet
nodes and which KubeVirt VMs use each image.

**Example:** before pruning an old image, expand its repository to see the
**In use by** count, then check the **In use** table for the pods or VMs and
nodes that still run it.

Needs read access to the KubeVirt and CDI CRDs, PVCs, pods and nodes; the
registry sections also need the catalogue backend. See the
[setup guide](plugins/vm-images/README.md).

### Node hardware

CPU temperature and estimated power draw for every node in the Nodes list,
with every temperature sensor and a power breakdown on the node details page.

**Example:** `worker-1` feels slow under load. In the Nodes list, check
whether its **Temp** is amber or red compared with the other nodes, then open
it to see which sensor is hot and how much power the CPU and GPU draw.

Needs a Prometheus-compatible query endpoint with node-exporter hwmon (and
optionally RAPL) metrics. Power is an estimate, not wall power. See the
[setup guide](plugins/node-hardware/README.md).

### Usage

A dashboard of donut charts, one per resource (CPU, memory, disk read and
write, network in and out), showing who uses what over the last hour, 6 hours,
day, week or month. Group by namespace, workload, Service, node, pod or any pod
label; filter by namespace and node; include or exclude specific groups; click
a slice to drill down. A sortable table below lists every group.

**Example:** the cluster feels full. Open **Usage**, group by namespace over 7
days, and see which namespace holds most of the memory. Click its slice to see
its workloads, then a workload to see its pods. Every control is in the URL, so
you can share the exact view.

Needs a Prometheus-compatible query endpoint with cAdvisor metrics (and
kube-state-metrics for workload grouping), plus permission to list Pods and
Services. See the [setup guide](plugins/usage/README.md).

### Uptime

One row per uptime check (HTTP status and keyword, TCP, TLS, DNS, ICMP), with
a column per probe site, TLS days left, 24-hour and 7-day uptime and a 24-hour
history strip. Expand a row for a latency chart per site. A check with policy
`all` is down only when every site fails (degraded when some do); with `any`
one failing site is enough, the same rule the alerts use.

**Example:** a site feels slow from one office. Open **Uptime**, find its row,
compare the two site columns, then expand it to see when latency rose at one
site but not the other.

Needs blackbox_exporter probe series with `target`, `location`, `type` and
`policy` labels in a Prometheus-compatible query endpoint. See the
[setup guide](plugins/uptime/README.md).

### Workflows

A summary bar counts failing workflows, overdue workflows, failing CronJobs and
unhealthy workloads. One table lists every recurring job of an app, grouped by
app, with its status, last run, last success, failures in a row, expected
interval and next due. CronJobs from kube-state-metrics sit in the same table. A
second table lists the Deployments and StatefulSets of the same namespaces, with
ready replicas, restarts in 24 hours, the last exit code and crash loops. Failing
rows sort first. A Dashboards widget shows the same bar and the failing rows.

**Example:** a service restarts in a loop for days and nothing tells you. Open
**Workflows**: the summary bar is red, the workload shows `crash loop` with its
last exit code, and every job that depends on it is `overdue`.

Needs `<prefix>_workflow_*` series that the app exports, kube-state-metrics, and a
Prometheus-compatible query endpoint. See the [setup guide](plugins/workflows/README.md).

### Incidents

List the alert diagnoses made by the read-only headlamp-agent, newest first,
with severity, status, likely cause, confidence and source. Open one to see the
full report, which is an A2UI surface rendered in the page and refreshed while
the diagnosis is still running.

**Example:** an alert fired overnight. Open **Incidents**, click the diagnosis
and read the likely cause, the evidence and the suggested read-only checks.

Needs the headlamp-agent Service, reached through the Kubernetes service proxy.
See the [settings and RBAC guide](plugins/incidents/README.md).

### Dashboards

Build your own dashboards, like the Salesforce Lightning App Builder. Drag widgets onto a grid,
resize them, group them in sections (normal, sticky or self-scrolling) and tabs, and save the
result. A dashboard has dashboard-level filters, saved views, a refresh button with an
automatic interval, and a full screen kiosk view. Other plugins supply widgets (tables, charts,
status cards) through a small contract. The plugin itself ships a clock, a Markdown note and a
header or divider.

**Example:** make a wall display. Create a dashboard, add a clock and a header in a sticky
section, then add widgets in a self-scrolling section below. Set the refresh to 30 s and open
it with `?kiosk=1`.

Each dashboard is one ConfigMap, so you can keep them in Git. Needs permission to read
ConfigMaps in the dashboards namespace, and to change them to edit. See the
[storage, URL and widget contract guide](plugins/dashboards/README.md).

Each plugin is distributed as a versioned GitHub Release archive containing
the built `main.js`, its `package.json`, and any plugin assets. The alerting
archive also includes its service worker.
The release contains fourteen plugin archives and fourteen checksum lines.

## Creating a release

Push a strict semantic-version tag such as `v1.2.3` or `v1.2.3-rc.1` to
create a release. The workflow stages the tag version in each plugin's
`package.json` and `package-lock.json` in its job workspace without committing
those changes, then creates and uploads fourteen plugin archives plus
`SHA256SUMS`. Tags containing a hyphen publish as prereleases.

## Installing a release

Download the archive for the plugin and the matching `SHA256SUMS` file from a
GitHub Release, verify the checksum, and extract the archive into Headlamp's
plugins directory (replace the example version with the release you downloaded):

```bash
sha256sum -c SHA256SUMS --ignore-missing
mkdir -p /path/to/headlamp/plugins
tar -xzf disk-health-0.1.0.tar.gz -C /path/to/headlamp/plugins
```

## Public-repo rules and local checks

This repository is public. It must never contain hostnames, domains, internal
IPs, secrets, tokens, emails, usernames or organisation-internal identities;
use placeholders such as `example.com`. See [AGENTS.md](AGENTS.md).

Enforced by deterministic checks:

- **gitleaks** (pinned rev) on commit, push and in CI.
- **`scripts/check-identifiers.sh`** fails on private IPs, `*.local` /
  `*.internal` names, and emails other than `@example.com` / `noreply`.
- **`scripts/check-bundle.sh`** runs the deny-list (the union of the two repository secrets `IDENTIFIERS_DENYLIST` and `IDENTIFIERS_DENYLIST_EXTRA`) over each built plugin and
  its release archive, including file names, so a name cannot reach a bundle.
- A **private deny-list** (`.identifiers-denylist`, gitignored, or the path in
  `$IDENTIFIERS_DENYLIST`) with one regex per line for real domains and names.
  It is never committed. CI requires its repository secret and fails closed
  when it is unavailable. Fork pull requests cannot read repository secrets,
  so a maintainer must run the private check locally for them; generic checks
  still run in CI.

```bash
pipx install pre-commit     # once
make hooks                  # installs pre-commit and pre-push hooks
make check                  # identifiers + gitleaks over the tree and history
make check-plugins          # tsc, lint, build for each plugin, sequentially
```
