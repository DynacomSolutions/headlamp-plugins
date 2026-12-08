/** Pure logic: settings, GPU node discovery, active holder extraction, FIFO queue and formatting. */

export const CONFIG_KEY = 'gpu-queue';

export const GPU_RESOURCES = ['nvidia.com/gpu', 'amd.com/gpu'] as const;
export type GpuResource = (typeof GPU_RESOURCES)[number];

export interface Settings {
  /** API group of AgentSession custom resources. */
  sessionGroup: string;
  /** API version of AgentSession custom resources. */
  sessionVersion: string;
  /** Namespace that holds AgentSession objects. */
  sessionNamespace: string;
  /** Domain suffix for custom pod and session labels and annotations. */
  labelDomain: string;
  /** Auto-refresh interval in seconds (2 to 300). */
  refreshSeconds: number;
}

export const DEFAULT_SETTINGS: Settings = {
  sessionGroup: 'agents.example.com',
  sessionVersion: 'v1alpha1',
  sessionNamespace: 'agents',
  labelDomain: 'example.com',
  refreshSeconds: 10,
};

export function clampRefreshSeconds(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim());
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_SETTINGS.refreshSeconds;
  return Math.max(2, Math.min(300, Math.round(n)));
}

export function sanitiseSettings(raw: unknown): Partial<Settings> {
  const out: Partial<Settings> = {};
  if (!raw || typeof raw !== 'object') return out;
  const obj = raw as Record<string, unknown>;
  for (const key of ['sessionGroup', 'sessionVersion', 'sessionNamespace', 'labelDomain'] as const) {
    if (typeof obj[key] === 'string' && obj[key].trim() !== '') {
      out[key] = obj[key].trim();
    }
  }
  if (obj.refreshSeconds !== undefined && obj.refreshSeconds !== '') {
    const n = Number(String(obj.refreshSeconds).trim());
    if (Number.isFinite(n) && n > 0) {
      out.refreshSeconds = clampRefreshSeconds(n);
    }
  }
  return out;
}

/**
 * Layer settings from lowest to highest priority:
 * built-in defaults, deployment defaults (defaults.json), browser-local overrides.
 */
export function resolveSettings(
  stored: Partial<Settings> | undefined | null,
  deployment?: Partial<Settings> | null
): Settings {
  return {
    ...DEFAULT_SETTINGS,
    ...sanitiseSettings(deployment),
    ...sanitiseSettings(stored),
  };
}

export type RawObject = Record<string, any>;

export type GpuNodeStatus = 'Free' | 'Active' | 'Yieldable' | 'Queued';

export interface LeaseInfo {
  maxSeconds: number;
  remainingSeconds: number;
  source: 'detached-max-seconds' | 'activeDeadlineSeconds';
}

export interface GpuHolder {
  podName: string;
  namespace: string;
  nodeName: string;
  phase: string;
  gpuResource: GpuResource;
  gpuCount: number;
  workloadLabel: string;
  toolset: string;
  appName: string;
  sessionName: string;
  repo: string;
  model: string;
  command: string;
  priorityClassName: string;
  yieldable: boolean;
  startedAtMs: number | null;
  ageSeconds: number | null;
  lease: LeaseInfo | null;
  threadId: string;
}

export interface QueuedSession {
  position: number;
  name: string;
  namespace: string;
  targetNode: string;
  toolset: string;
  repo: string;
  provider: string;
  command: string;
  workloadLabel: string;
  threadId: string;
  createdAtMs: number | null;
  waitSeconds: number | null;
  message: string;
}

export interface GpuNodeSummary {
  id: string;
  nodeName: string;
  gpuResource: GpuResource;
  allocatable: number;
  inUse: number;
  ready: boolean;
  status: GpuNodeStatus;
  hasYieldable: boolean;
  holders: GpuHolder[];
  queuedCount: number;
}

export interface GpuQueueSnapshot {
  nodes: GpuNodeSummary[];
  holders: GpuHolder[];
  queued: QueuedSession[];
  totalAllocatable: number;
  totalInUse: number;
  totalYieldable: number;
  totalQueued: number;
}

/** Parse a Kubernetes GPU quantity string or number into a non-negative integer. */
export function parseGpuQuantity(value: unknown): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  }
  if (typeof value !== 'string') return 0;
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return 0;
  return parseInt(trimmed, 10);
}

/** Parse an ISO timestamp into epoch milliseconds, or null when missing or invalid. */
export function parseTimestampMs(ts: unknown): number | null {
  if (typeof ts !== 'string' || !ts.trim()) return null;
  const ms = Date.parse(ts);
  return Number.isFinite(ms) ? ms : null;
}

/** Look up a key in a label or annotation map by exact preferred keys, then by "/suffix" fallback. */
export function lookupMeta(
  map: Record<string, string> | undefined | null,
  preferredKeys: string[],
  suffix?: string
): string {
  if (!map || typeof map !== 'object') return '';
  for (const key of preferredKeys) {
    const val = map[key];
    if (typeof val === 'string' && val.trim() !== '') return val.trim();
  }
  if (suffix) {
    const slashSuffix = `/${suffix}`;
    const keys = Object.keys(map).sort();
    for (const key of keys) {
      if (key === suffix || key.endsWith(slashSuffix)) {
        const val = map[key];
        if (typeof val === 'string' && val.trim() !== '') return val.trim();
      }
    }
  }
  return '';
}

function lookupPodMeta(
  pod: RawObject,
  preferredKeys: string[],
  suffix: string,
  annotationsFirst = false
): string {
  const labels = pod?.metadata?.labels as Record<string, string> | undefined;
  const annotations = pod?.metadata?.annotations as Record<string, string> | undefined;
  if (annotationsFirst) {
    return lookupMeta(annotations, preferredKeys, suffix) || lookupMeta(labels, preferredKeys, suffix);
  }
  return lookupMeta(labels, preferredKeys, suffix) || lookupMeta(annotations, preferredKeys, suffix);
}

/** True when a pod carries the gpu-yieldable=true label or annotation. */
export function isPodYieldable(pod: RawObject, labelDomain: string): boolean {
  const val = lookupPodMeta(pod, [`${labelDomain}/gpu-yieldable`], 'gpu-yieldable');
  return val.toLowerCase() === 'true';
}

function extractEnvValue(containers: RawObject[], envName: string): string {
  for (const c of containers) {
    const envList = Array.isArray(c?.env) ? c.env : [];
    for (const entry of envList) {
      if (entry?.name === envName && typeof entry?.value === 'string' && entry.value.trim()) {
        return entry.value.trim();
      }
    }
  }
  return '';
}

const MODEL_ENV_KEYS = ['MODEL', 'OLLAMA_MODEL', 'VLLM_MODEL', 'MODEL_NAME', 'MODEL_ID', 'HF_MODEL'];

function extractModelFromContainers(containers: RawObject[]): string {
  for (const envKey of MODEL_ENV_KEYS) {
    const v = extractEnvValue(containers, envKey);
    if (v) return v;
  }
  for (const c of containers) {
    const tokens = [
      ...(Array.isArray(c?.command) ? c.command : []),
      ...(Array.isArray(c?.args) ? c.args : []),
    ].map(String);
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if ((tok === '--model' || tok === '-m' || tok === '--served-model-name') && tokens[i + 1]) {
        return tokens[i + 1].trim();
      }
      if (tok.startsWith('--model=')) {
        const val = tok.slice('--model='.length).trim();
        if (val) return val;
      }
    }
  }
  return '';
}

function extractCommandSummary(containers: RawObject[]): string {
  for (const c of containers) {
    const parts = [
      ...(Array.isArray(c?.command) ? c.command : []),
      ...(Array.isArray(c?.args) ? c.args : []),
    ]
      .map(String)
      .filter(Boolean);
    if (parts.length > 0) {
      const joined = parts.join(' ');
      return joined.length > 80 ? `${joined.slice(0, 77)}...` : joined;
    }
  }
  return '';
}

/** Extract the GPU count requested or limited by a pod for one GPU resource. */
export function podGpuCount(pod: RawObject, resource: GpuResource): number {
  const containers: RawObject[] = Array.isArray(pod?.spec?.containers) ? pod.spec.containers : [];
  const initContainers: RawObject[] = Array.isArray(pod?.spec?.initContainers)
    ? pod.spec.initContainers
    : [];
  const countOf = (c: RawObject) =>
    Math.max(
      parseGpuQuantity(c?.resources?.requests?.[resource]),
      parseGpuQuantity(c?.resources?.limits?.[resource])
    );

  let steadySum = 0;
  for (const c of containers) steadySum += countOf(c);

  let maxInit = 0;
  for (const c of initContainers) {
    const n = countOf(c);
    if (c?.restartPolicy === 'Always') {
      steadySum += n;
    } else if (n > maxInit) {
      maxInit = n;
    }
  }
  return Math.max(steadySum, maxInit);
}

/** Extract lease or TTL remaining for a pod, or null when no deadline is set. */
export function extractPodLease(
  pod: RawObject,
  labelDomain: string,
  nowMs: number
): LeaseInfo | null {
  const detachedRaw = lookupPodMeta(
    pod,
    [`agent-runtime.${labelDomain}/detached-max-seconds`, `agents.${labelDomain}/detached-max-seconds`],
    'detached-max-seconds',
    true
  );
  let maxSeconds = 0;
  let source: LeaseInfo['source'] | null = null;
  if (detachedRaw) {
    const parsed = Number(detachedRaw);
    if (Number.isFinite(parsed) && parsed > 0) {
      maxSeconds = Math.floor(parsed);
      source = 'detached-max-seconds';
    }
  }
  if (!source) {
    const deadline = pod?.spec?.activeDeadlineSeconds;
    if (typeof deadline === 'number' && Number.isFinite(deadline) && deadline > 0) {
      maxSeconds = Math.floor(deadline);
      source = 'activeDeadlineSeconds';
    }
  }
  if (!source) return null;

  const startMs =
    parseTimestampMs(pod?.status?.startTime) ?? parseTimestampMs(pod?.metadata?.creationTimestamp);
  if (startMs === null) {
    return { maxSeconds, remainingSeconds: maxSeconds, source };
  }
  const elapsedSeconds = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  return {
    maxSeconds,
    remainingSeconds: maxSeconds - elapsedSeconds,
    source,
  };
}

/** Extract AgentSession name from pod labels or ownerReferences. */
export function extractPodSessionName(pod: RawObject, labelDomain: string): string {
  const fromLabel = lookupPodMeta(
    pod,
    [`agents.${labelDomain}/session`, `agent-runtime.${labelDomain}/session`],
    'session'
  );
  if (fromLabel) return fromLabel;
  const owners: RawObject[] = Array.isArray(pod?.metadata?.ownerReferences)
    ? pod.metadata.ownerReferences
    : [];
  const owner = owners.find(o => o?.kind === 'AgentSession' && typeof o?.name === 'string');
  return owner ? owner.name : '';
}

/** Extract T3 thread ID from pod labels, annotations or container environment. */
export function extractPodThreadId(pod: RawObject, labelDomain: string): string {
  const fromMeta = lookupPodMeta(
    pod,
    [`agent-runtime.${labelDomain}/owner-thread-id`, `agents.${labelDomain}/owner-thread-id`],
    'owner-thread-id'
  );
  if (fromMeta) return fromMeta;
  const containers: RawObject[] = [
    ...(Array.isArray(pod?.spec?.containers) ? pod.spec.containers : []),
    ...(Array.isArray(pod?.spec?.initContainers) ? pod.spec.initContainers : []),
  ];
  return extractEnvValue(containers, 'T3CODE_THREAD_ID');
}

/** Extract active GPU holders from non-terminal pods. */
export function extractGpuHolders(
  pods: RawObject[],
  labelDomain: string,
  nowMs: number
): GpuHolder[] {
  const holders: GpuHolder[] = [];
  for (const pod of pods) {
    const phase = String(pod?.status?.phase || 'Pending');
    if (phase === 'Succeeded' || phase === 'Failed') continue;

    const containers: RawObject[] = Array.isArray(pod?.spec?.containers) ? pod.spec.containers : [];
    for (const resource of GPU_RESOURCES) {
      const gpuCount = podGpuCount(pod, resource);
      if (gpuCount <= 0) continue;

      const podName = String(pod?.metadata?.name || '');
      const namespace = String(pod?.metadata?.namespace || 'default');
      const nodeName = String(pod?.spec?.nodeName || '');
      const toolset = lookupPodMeta(
        pod,
        [`agent-runtime.${labelDomain}/toolset`, `agents.${labelDomain}/toolset`],
        'toolset'
      );
      const appName = lookupMeta(pod?.metadata?.labels, ['app.kubernetes.io/name', 'app']);
      const sessionName = extractPodSessionName(pod, labelDomain);
      const repo = lookupPodMeta(
        pod,
        ['repo', `agents.${labelDomain}/repo`, `agent-runtime.${labelDomain}/repo`],
        'repo'
      );
      const model = extractModelFromContainers(containers);
      const command = extractCommandSummary(containers);
      const workloadLabel =
        [toolset, model, appName, repo, sessionName].filter(Boolean).join(' · ') ||
        command ||
        podName;
      const priorityClassName = String(pod?.spec?.priorityClassName || '');
      const yieldable = isPodYieldable(pod, labelDomain);
      const startedAtMs =
        parseTimestampMs(pod?.status?.startTime) ??
        parseTimestampMs(pod?.metadata?.creationTimestamp);
      const ageSeconds =
        startedAtMs !== null ? Math.max(0, Math.floor((nowMs - startedAtMs) / 1000)) : null;
      const lease = extractPodLease(pod, labelDomain, nowMs);
      const threadId = extractPodThreadId(pod, labelDomain);

      holders.push({
        podName,
        namespace,
        nodeName,
        phase,
        gpuResource: resource,
        gpuCount,
        workloadLabel,
        toolset,
        appName,
        sessionName,
        repo,
        model,
        command,
        priorityClassName,
        yieldable,
        startedAtMs,
        ageSeconds,
        lease,
        threadId,
      });
    }
  }

  holders.sort((a, b) => {
    const byNode = (a.nodeName || '~').localeCompare(b.nodeName || '~');
    if (byNode !== 0) return byNode;
    const byStart = (a.startedAtMs ?? Number.MAX_SAFE_INTEGER) - (b.startedAtMs ?? Number.MAX_SAFE_INTEGER);
    if (byStart !== 0) return byStart;
    return a.podName.localeCompare(b.podName);
  });

  return holders;
}

/** Extract queued GPU AgentSessions (Pending + GPUBusy), ordered FIFO by creationTimestamp. */
export function extractQueuedSessions(
  sessions: RawObject[],
  settings: Pick<Settings, 'labelDomain' | 'sessionNamespace'>,
  nowMs: number
): QueuedSession[] {
  const pending = sessions.filter(
    s => s?.status?.phase === 'Pending' && s?.status?.reason === 'GPUBusy'
  );

  const items = pending.map(s => {
    const name = String(s?.metadata?.name || '');
    const namespace = String(s?.metadata?.namespace || settings.sessionNamespace);
    const targetNode =
      typeof s?.spec?.node === 'string' && s.spec.node.trim() ? s.spec.node.trim() : 'any';
    const toolset = typeof s?.spec?.toolset === 'string' ? s.spec.toolset.trim() : '';
    const repo = typeof s?.spec?.repo === 'string' ? s.spec.repo.trim() : '';
    const provider = typeof s?.spec?.provider === 'string' ? s.spec.provider.trim() : '';
    const command = Array.isArray(s?.spec?.command) ? s.spec.command.map(String).join(' ') : '';
    const workloadLabel =
      [toolset, repo, provider || command].filter(Boolean).join(' · ') || name;
    const threadId =
      lookupPodMeta(
        s,
        [
          `agent-runtime.${settings.labelDomain}/owner-thread-id`,
          `agents.${settings.labelDomain}/owner-thread-id`,
        ],
        'owner-thread-id'
      ) ||
      (typeof s?.spec?.env?.T3CODE_THREAD_ID === 'string'
        ? s.spec.env.T3CODE_THREAD_ID.trim()
        : '');
    const createdAtMs = parseTimestampMs(s?.metadata?.creationTimestamp);
    const waitSeconds =
      createdAtMs !== null ? Math.max(0, Math.floor((nowMs - createdAtMs) / 1000)) : null;
    const message =
      typeof s?.status?.message === 'string' && s.status.message.trim()
        ? s.status.message.trim()
        : 'GPUBusy';

    return {
      position: 0,
      name,
      namespace,
      targetNode,
      toolset,
      repo,
      provider,
      command,
      workloadLabel,
      threadId,
      createdAtMs,
      waitSeconds,
      message,
    };
  });

  items.sort((a, b) => {
    const ta = a.createdAtMs ?? Number.MAX_SAFE_INTEGER;
    const tb = b.createdAtMs ?? Number.MAX_SAFE_INTEGER;
    if (ta !== tb) return ta - tb;
    return a.name.localeCompare(b.name);
  });

  return items.map((item, idx) => ({ ...item, position: idx + 1 }));
}

function isNodeReady(node: RawObject): boolean {
  const conditions: RawObject[] = Array.isArray(node?.status?.conditions)
    ? node.status.conditions
    : [];
  const ready = conditions.find(c => c?.type === 'Ready');
  return ready?.status === 'True';
}

export function deriveNodeStatus(
  inUse: number,
  hasYieldable: boolean,
  queuedCount: number
): GpuNodeStatus {
  if (queuedCount > 0) return 'Queued';
  if (inUse > 0 && hasYieldable) return 'Yieldable';
  if (inUse > 0) return 'Active';
  return 'Free';
}

/** Build the complete GPU Queue view model from raw Nodes, Pods and AgentSessions. */
export function buildGpuQueueSnapshot(
  rawNodes: RawObject[],
  rawPods: RawObject[],
  rawSessions: RawObject[],
  settings: Pick<Settings, 'labelDomain' | 'sessionNamespace'>,
  nowMs: number
): GpuQueueSnapshot {
  const holders = extractGpuHolders(rawPods, settings.labelDomain, nowMs);
  const queued = extractQueuedSessions(rawSessions, settings, nowMs);

  const nodes: GpuNodeSummary[] = [];
  for (const node of rawNodes) {
    const nodeName = String(node?.metadata?.name || '');
    if (!nodeName) continue;
    const allocatableMap = node?.status?.allocatable as Record<string, unknown> | undefined;
    if (!allocatableMap) continue;
    const ready = isNodeReady(node);

    for (const resource of GPU_RESOURCES) {
      const allocatable = parseGpuQuantity(allocatableMap[resource]);
      if (allocatable <= 0) continue;

      const nodeHolders = holders.filter(
        h => h.nodeName === nodeName && h.gpuResource === resource
      );
      const inUse = nodeHolders.reduce((sum, h) => sum + h.gpuCount, 0);
      const hasYieldable = nodeHolders.some(h => h.yieldable);
      const queuedCount = queued.filter(q => q.targetNode === nodeName).length;
      const status = deriveNodeStatus(inUse, hasYieldable, queuedCount);

      nodes.push({
        id: `${nodeName}:${resource}`,
        nodeName,
        gpuResource: resource,
        allocatable,
        inUse,
        ready,
        status,
        hasYieldable,
        holders: nodeHolders,
        queuedCount,
      });
    }
  }

  nodes.sort((a, b) => {
    const byName = a.nodeName.localeCompare(b.nodeName);
    if (byName !== 0) return byName;
    return a.gpuResource.localeCompare(b.gpuResource);
  });

  const totalAllocatable = nodes.reduce((sum, n) => sum + n.allocatable, 0);
  const totalInUse = holders.reduce((sum, h) => sum + h.gpuCount, 0);
  const totalYieldable = holders.filter(h => h.yieldable).length;
  const totalQueued = queued.length;

  return {
    nodes,
    holders,
    queued,
    totalAllocatable,
    totalInUse,
    totalYieldable,
    totalQueued,
  };
}

/** Format a non-negative duration in seconds as a short human-readable string. */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '-';
  const total = Math.max(0, Math.floor(seconds));
  if (total < 60) return `${total}s`;
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

/** Format remaining lease or TTL time for display. */
export function formatLeaseRemaining(lease: LeaseInfo | null | undefined): string {
  if (!lease) return '-';
  if (lease.remainingSeconds > 0) return `${formatDuration(lease.remainingSeconds)} left`;
  if (lease.remainingSeconds === 0) return 'Expiring';
  return `Expired ${formatDuration(-lease.remainingSeconds)} ago`;
}
