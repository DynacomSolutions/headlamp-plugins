/**
 * The thread sources of the "work in flight" panel and the cache around them. Every URL is read in
 * parallel. A URL that fails gives `null` and the others still show. The result is cached for
 * `cacheSeconds`, and it carries the time of the read.
 */
import { iconPath, parseIconPath, type ThreadRec, type ThreadState, type WorkInput } from './model.js';

export interface WorkConfig {
  /** In-cluster URLs (Services), one for each node. Empty: the panel has no data. */
  threadsUrls: string[];
  /** Optional in-cluster URLs of AIS Console endpoints (`/api/processes` or `/api/widgets/agents`). */
  gatewayUrls?: string[];
  cacheSeconds: number;
}

export interface WorkSourceDeps {
  config: WorkConfig;
  serviceGet(url: string, options?: { maxBytes?: number }): Promise<unknown>;
  /** The same rules as `serviceGet`, for a file: the media type and the bytes. Absent: the panel has no icons. */
  serviceGetBytes?(url: string): Promise<{ type: string; body: Buffer }>;
  now?: () => number;
}

const THREAD_STATES: ThreadState[] = ['running', 'waiting', 'failed', 'idle'];

const WAITING_STATE_REASONS: Record<string, string> = {
  waiting: 'waiting',
  'idle-waiting': 'idle waiting',
  idle_waiting: 'idle waiting',
  'background-job': 'waiting on background job',
  background_job: 'waiting on background job',
  'delegated-wait': 'waiting on delegated task',
  delegated_wait: 'waiting on delegated task',
  'pending-request': 'waiting on pending request',
  pending_request: 'waiting on pending request',
  queued: 'queued',
  blocked: 'waiting',
};

const SNOOZED_STATES = new Set(['snoozed', 'snoozed-waiting', 'snoozed_waiting']);

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

const stringList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map(x => x.trim()) : [];

function collectSessionIds(t: Record<string, unknown>): string[] {
  const out = new Set<string>();
  for (const key of ['sessionId', 'gatewaySessionId', 'providerSessionId']) {
    const val = str(t[key]);
    if (val) out.add(val);
  }
  for (const key of ['sessionIds', 'providerSessionIds']) {
    for (const val of stringList(t[key])) out.add(val);
  }
  return [...out];
}

/**
 * Normalises a raw state and reason into `ThreadState` + `reason`.
 * Snoozed records are excluded (`null`).
 * Waiting sub-states (idle-waiting, background-job, delegated-wait, pending-request)
 * and idle records carrying explicit active waiting indicators map to `waiting` with a non-empty reason.
 * Truly idle records stay `idle`.
 */
export function normalizeState(rawState: unknown, rawReason: unknown, raw: Record<string, unknown> = {}): { state: ThreadState; reason: string } | null {
  const key = str(rawState).toLowerCase();
  const reason = str(rawReason);
  if (!key) return null;

  if (
    raw.snoozed === true ||
    raw.snoozedWaiting === true ||
    SNOOZED_STATES.has(key) ||
    reason.toLowerCase().startsWith('snoozed')
  ) {
    return null;
  }

  if (key in WAITING_STATE_REASONS) {
    return { state: 'waiting', reason: reason || WAITING_STATE_REASONS[key]! };
  }
  if (key === 'active' || key === 'working' || key === 'starting' || key === 'preparing') {
    return { state: 'running', reason };
  }
  if (key === 'error') {
    return { state: 'failed', reason: reason || 'failed' };
  }
  const direct = THREAD_STATES.find(s => s === key);
  if (!direct) return null;

  if (direct === 'idle') {
    if (raw.waiting === true) return { state: 'waiting', reason: reason || 'waiting' };
    if (raw.hasBackgroundWork === true || (typeof raw.pendingBackgroundTasks === 'number' && raw.pendingBackgroundTasks > 0)) {
      return { state: 'waiting', reason: reason || 'waiting on background job' };
    }
    if (raw.delegatedWait === true || (typeof raw.pendingDelegations === 'number' && raw.pendingDelegations > 0)) {
      return { state: 'waiting', reason: reason || 'waiting on delegated task' };
    }
    if (raw.pendingRequest === true || (typeof raw.pendingRequests === 'number' && raw.pendingRequests > 0)) {
      return { state: 'waiting', reason: reason || 'waiting on pending request' };
    }
    const waitKind = str(raw.waitingKind ?? raw.waitKind ?? raw.waitingReason).toLowerCase();
    if (waitKind) {
      if (waitKind.startsWith('snoozed')) return null;
      return { state: 'waiting', reason: reason || WAITING_STATE_REASONS[waitKind] || waitKind };
    }
  }
  return { state: direct, reason };
}

/** Reads `{node, threads: [{id, title, state, reason?, since?, projectId?, projectTitle?, parentThreadId?}]}`. A record in a wrong shape is dropped. */
export function parseThreads(json: unknown, fallbackNode = ''): ThreadRec[] {
  const doc = json as { node?: unknown; threads?: unknown } | null;
  if (!Array.isArray(doc?.threads)) throw new Error('The thread source sent no thread list');
  const node = typeof doc.node === 'string' && doc.node ? doc.node : fallbackNode;
  const out: ThreadRec[] = [];
  for (const raw of doc.threads) {
    const t = raw as Record<string, unknown> | null;
    if (!t || typeof t !== 'object') continue;
    const norm = normalizeState(t.state, t.reason, t);
    if (!norm) continue;
    const sessionIds = collectSessionIds(t);
    out.push({
      id: String(t.id ?? ''),
      title: typeof t.title === 'string' ? t.title : '',
      state: norm.state,
      reason: norm.reason,
      since: typeof t.since === 'string' ? t.since : '',
      node,
      projectId: typeof t.projectId === 'string' ? t.projectId : '',
      projectTitle: typeof t.projectTitle === 'string' ? t.projectTitle : '',
      parentThreadId: typeof t.parentThreadId === 'string' ? t.parentThreadId : '',
      source: 't3',
      ...(sessionIds.length > 0 ? { sessionIds } : {}),
    });
  }
  return out;
}

function gatewayTitle(r: Record<string, unknown>, id: string): string {
  const explicit = str(r.title) || str(r.name);
  if (explicit) return explicit;
  const app = str(r.app);
  const provider = str(r.provider) || str(r.tool) || str(r.label);
  const identity = str(r.identity) || str(r.activeIdentity);
  const pool = str(r.pool);
  const head = [app, provider].filter(Boolean).join(' · ') || provider || app || id;
  const route = pool && identity ? `${pool} / ${identity}` : identity || pool;
  return route && !head.includes(route) ? `${head} (${route})` : head;
}

function gatewayRecordFromEntry(r: Record<string, unknown>, fallbackNode: string): ThreadRec | null {
  const identitySource = str(r.identitySource).toLowerCase();
  if (identitySource === 'gateway-truncated') return null;

  const panelStatuses = new Set(['ok', 'warn', 'crit', 'unknown']);
  const statusCandidate = str(r.status);
  const workloadStatus = statusCandidate && !panelStatuses.has(statusCandidate.toLowerCase()) ? statusCandidate : '';
  const rawState = str(r.state) || workloadStatus || (identitySource === 'pod-idle' ? 'idle' : 'running');
  const rawReason = str(r.reason) || str(r.waitingReason) || str(r.waitReason);
  const norm = normalizeState(rawState, rawReason, r);
  if (!norm) return null;
  if (norm.state === 'idle') return null;

  const sessionId = str(r.sessionId);
  const threadId = str(r.threadId) || str(r.t3ThreadId);
  const app = str(r.app);
  const provider = str(r.provider) || str(r.tool) || str(r.label);
  const identity = str(r.identity) || str(r.activeIdentity);
  const id = str(r.id) || sessionId || threadId || [app, provider, identity].filter(Boolean).join(':');
  if (!id) return null;

  const sessionIds = collectSessionIds(r);
  if (sessionId && !sessionIds.includes(sessionId)) sessionIds.push(sessionId);

  const kind = str(r.kind) || str(r.workloadKind);
  const detail =
    norm.reason ||
    (norm.state === 'waiting'
      ? kind
        ? `waiting (${kind})`
        : 'waiting'
      : str(r.detail) || [kind, str(r.pool), identity].filter(Boolean).join(' · '));

  return {
    id,
    title: gatewayTitle(r, id),
    state: norm.state,
    reason: detail,
    since: str(r.since) || str(r.lastRequestAt) || str(r.startedAt),
    node: str(r.node) || fallbackNode || 'gateway',
    projectId: str(r.projectId),
    projectTitle: str(r.projectTitle) || (app ? `Gateway: ${app}` : 'Gateway'),
    parentThreadId: str(r.parentThreadId) || str(r.parentSessionId),
    source: 'gateway',
    ...(sessionIds.length > 0 ? { sessionIds } : {}),
    ...(threadId ? { threadId } : {}),
  };
}

/**
 * Reads active and waiting non-T3 workloads from an AIS Console endpoint:
 * - `/api/processes` (`{ gateway: { total, sessions, workloads?, idle?, error? } }`)
 * - `/api/widgets/agents` (`{ id: 'agents', rows: [...] }`)
 * - Direct list (`{ sessions: [...] }` or `{ workloads: [...] }`)
 * Throws when the gateway reports an error so the source counts as failed, never as 0.
 */
export function parseGatewayWorkloads(json: unknown, fallbackNode = 'gateway'): ThreadRec[] {
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    throw new Error('The gateway source sent an invalid document');
  }
  const doc = json as Record<string, unknown>;
  const gw = doc.gateway && typeof doc.gateway === 'object' && !Array.isArray(doc.gateway) ? (doc.gateway as Record<string, unknown>) : null;

  if (gw) {
    if (gw.total === null || (typeof gw.error === 'string' && gw.error.trim() !== '')) {
      throw new Error(typeof gw.error === 'string' && gw.error.trim() ? gw.error : 'gateway sessions unreadable');
    }
    const items = [
      ...(Array.isArray(gw.sessions) ? gw.sessions : []),
      ...(Array.isArray(gw.workloads) ? gw.workloads : []),
      ...(Array.isArray(gw.waiting) ? gw.waiting : []),
      ...(Array.isArray(gw.backgroundJobs) ? gw.backgroundJobs : []),
      ...(Array.isArray(gw.idle) ? gw.idle : []),
    ];
    return items
      .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x))
      .map(x => gatewayRecordFromEntry(x, fallbackNode))
      .filter((x): x is ThreadRec => x !== null);
  }

  if (Array.isArray(doc.rows)) {
    if (doc.status === 'crit' && doc.rows.some(r => r && typeof r === 'object' && (r as Record<string, unknown>).value === 'error')) {
      throw new Error(typeof doc.summary === 'string' && doc.summary ? doc.summary : 'gateway agents unavailable');
    }
    return doc.rows
      .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x))
      .map(r => {
        const meta = r.meta && typeof r.meta === 'object' && !Array.isArray(r.meta) ? (r.meta as Record<string, unknown>) : {};
        const merged: Record<string, unknown> = { ...meta, ...r };
        // Widget panel row `status` is 'ok'|'warn'|'crit'|'unknown', not a workload state.
        if (!str(meta.state) && !str(r.state)) {
          merged.state = str(r.identitySource).toLowerCase() === 'pod-idle' ? 'idle' : 'running';
        }
        return gatewayRecordFromEntry(merged, fallbackNode);
      })
      .filter((x): x is ThreadRec => x !== null);
  }

  const directList = Array.isArray(doc.workloads)
    ? doc.workloads
    : Array.isArray(doc.sessions)
      ? doc.sessions
      : null;
  if (directList) {
    return directList
      .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x))
      .map(x => gatewayRecordFromEntry(x, fallbackNode))
      .filter((x): x is ThreadRec => x !== null);
  }

  throw new Error('The gateway source sent no sessions or rows');
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};

/** The icon types that the dashboard draws. Any other answer of a node gives no icon. */
export const ICON_TYPES = [
  'image/svg+xml',
  'image/png',
  'image/x-icon',
  'image/vnd.microsoft.icon',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
];

export interface IconAnswer {
  type: string;
  body: Buffer;
}

/**
 * After `cacheSeconds` a caller gets the older data at once and the next caller gets the new data. That suits a page that
 * polls. Data older than this many cache times is from before a quiet time, so the caller waits for the new data.
 */
const MAX_AGE_CACHE_TIMES = 4;

/** The bytes that all kept icons may use together. The icon that nobody asked for the longest goes first, and a later request reads it again. */
export const ICON_CACHE_BYTES = 16 * 1024 * 1024;
/** What an entry counts on top of its body, so empty answers also use up the limit. */
const ICON_ENTRY_BYTES = 512;

interface IconEntry {
  at: number;
  answer: IconAnswer | null;
}

const iconBytes = (entry: IconEntry): number => ICON_ENTRY_BYTES + (entry.answer?.body.length ?? 0);

/** The address of the icon of a project: the node address with the path `/projects/<id>/icon`. */
export const iconUrlOf = (threadsUrl: string, projectId: string): string => new URL(`/projects/${encodeURIComponent(projectId)}/icon`, threadsUrl).toString();

export class WorkSource {
  private last: WorkInput | null = null;
  /** The node name that each configured URL gave last. */
  private readonly nodeNames = new Map<string, string>();
  /** The icon paths of the projects in the last good answer of each source, in the order of the sources. */
  private readonly projects: Array<Set<string>> = [];
  /** In the order of use: the first entry is the one that nobody asked for the longest. */
  private readonly icons = new Map<string, IconEntry>();
  private iconsSize = 0;
  private readonly iconLoads = new Map<string, Promise<IconAnswer | null>>();
  private at = 0;
  private inflight: Promise<WorkInput> | null = null;
  private readonly now: () => number;

  constructor(private readonly deps: WorkSourceDeps) {
    this.now = deps.now ?? Date.now;
  }

  /** The data, at most `MAX_AGE_CACHE_TIMES` cache times old. A read that the caller must wait for takes `waitMs` at most. */
  async get(waitMs = 25_000): Promise<WorkInput> {
    const threadsUrls = this.deps.config.threadsUrls;
    const gatewayUrls = this.deps.config.gatewayUrls ?? [];
    const totalSources = threadsUrls.length + gatewayUrls.length;
    if (totalSources === 0) return { sources: [] };
    const next = this.fresh();
    // The refresh goes on in the background.
    if (this.last && this.now() - this.at < this.ttl * MAX_AGE_CACHE_TIMES) return this.last;
    let timer: NodeJS.Timeout | undefined;
    const slow = new Promise<WorkInput>(resolve => {
      timer = setTimeout(() => resolve({ sources: Array.from({ length: totalSources }, () => null) }), waitMs);
      timer.unref();
    });
    return Promise.race([next, slow]).finally(() => clearTimeout(timer));
  }

  private get ttl(): number {
    return this.deps.config.cacheSeconds * 1000;
  }

  /** The data, never older than `cacheSeconds`. Callers at the same time share one read. */
  private fresh(): Promise<WorkInput> {
    if (this.last && this.now() - this.at < this.ttl) return Promise.resolve(this.last);
    this.inflight ??= this.refresh().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  /**
   * The icon of a project for an icon path (see `iconPath`), or `null` when there is none. Only a project
   * that a thread list names has an icon, so a caller cannot make the agent read or keep anything else.
   * Answers, also the empty ones, are kept for `cacheSeconds` and share `ICON_CACHE_BYTES`.
   */
  async icon(path: string): Promise<IconAnswer | null> {
    const key = parseIconPath(path);
    if (!key || !this.deps.serviceGetBytes) return null;
    if (!this.knowsIcon(path)) {
      // A cold agent, or a project that is newer than the lists. All such requests share one read for each cache time.
      await this.fresh();
      if (!this.knowsIcon(path)) return null;
    }
    const base = this.deps.config.threadsUrls.find(u => this.nodeNames.get(u) === key.node);
    if (!base) return null;
    const url = iconUrlOf(base, key.projectId);
    const hit = this.icons.get(url);
    if (hit && this.now() - hit.at < this.ttl) {
      this.icons.delete(url);
      this.icons.set(url, hit);
      return hit.answer;
    }
    let load = this.iconLoads.get(url);
    if (!load) {
      load = this.loadIcon(url).finally(() => this.iconLoads.delete(url));
      this.iconLoads.set(url, load);
    }
    return load;
  }

  private knowsIcon(path: string): boolean {
    return this.projects.some(paths => paths.has(path));
  }

  private async loadIcon(url: string): Promise<IconAnswer | null> {
    let answer: IconAnswer | null = null;
    try {
      const got = await this.deps.serviceGetBytes!(url);
      const type = got.type.split(';')[0]!.trim().toLowerCase();
      if (ICON_TYPES.includes(type) && got.body.length > 0) answer = { type, body: got.body };
    } catch {
      answer = null;
    }
    this.keepIcon(url, { at: this.now(), answer });
    return answer;
  }

  /** Stores an entry, then drops what is too old and what is over the limit. */
  private keepIcon(url: string, entry: IconEntry): void {
    this.dropIcon(url);
    if (iconBytes(entry) > ICON_CACHE_BYTES) return;
    this.icons.set(url, entry);
    this.iconsSize += iconBytes(entry);
    for (const [key, e] of this.icons) if (this.now() - e.at >= this.ttl) this.dropIcon(key);
    for (const key of this.icons.keys()) {
      if (this.iconsSize <= ICON_CACHE_BYTES) break;
      this.dropIcon(key);
    }
  }

  private dropIcon(url: string): void {
    const entry = this.icons.get(url);
    if (!entry) return;
    this.icons.delete(url);
    this.iconsSize -= iconBytes(entry);
  }

  /** How much the icon cache holds now, for tests. */
  iconCacheStats(): { entries: number; bytes: number } {
    return { entries: this.icons.size, bytes: this.iconsSize };
  }

  private async refresh(): Promise<WorkInput> {
    const threadFetches = this.deps.config.threadsUrls.map(url =>
      this.deps
        .serviceGet(url)
        .then(json => {
          const doc = json as { node?: unknown; threads?: unknown } | null;
          if (Array.isArray(doc?.threads)) {
            const threads = parseThreads(json, hostOf(url));
            const node = typeof doc.node === 'string' && doc.node ? doc.node : hostOf(url);
            if (node) this.nodeNames.set(url, node);
            return threads;
          }
          return parseGatewayWorkloads(json, 'gateway');
        })
        .catch(() => null)
    );
    const gatewayFetches = (this.deps.config.gatewayUrls ?? []).map(url =>
      this.deps
        .serviceGet(url)
        .then(json => parseGatewayWorkloads(json, 'gateway'))
        .catch(() => null)
    );
    const sources = await Promise.all([...threadFetches, ...gatewayFetches]);
    sources.forEach((threads, i) => {
      // A source that failed keeps its last projects: a page can still show rows from before.
      if (threads || !this.projects[i]) this.projects[i] = new Set((threads ?? []).flatMap(t => iconPath(t.node, t.projectId) ?? []));
    });
    this.at = this.now();
    this.last = { sources, readAt: this.at };
    return this.last;
  }
}
