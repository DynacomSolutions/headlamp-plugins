/**
 * The pure part of the "work in flight" panel: agent threads from one or more nodes go in, the
 * counts and the ordered rows come out. No network and no clock here, so the tests are plain data
 * in, data out. A source that failed is `null`: it never counts as 0.
 */

export type ThreadState = 'running' | 'waiting' | 'failed' | 'idle';

export interface ThreadRec {
  id: string;
  title: string;
  state: ThreadState;
  /** Why the thread waits or failed, for example "waiting on 2 background tasks". */
  reason: string;
  /** ISO time since the thread is in this state. Empty when unknown. */
  since: string;
  /** The node that reported the thread. */
  node: string;
  /** The T3 project of the thread and its title. Empty when the node does not tell. */
  projectId: string;
  projectTitle: string;
  /** The thread that started this one as a delegated child. Empty for a top-level thread. */
  parentThreadId: string;
  /** Origin of the record (`t3` or `gateway`). Absent means `t3`. */
  source?: 't3' | 'gateway';
  /** Gateway or provider session ids associated with this workload, used for deduplication. */
  sessionIds?: string[];
  /** T3 thread id carried by a gateway record, used for deduplication. */
  threadId?: string;
}

/** One row of the panel. */
export interface WorkRow {
  /** The panel row icon: a path under `/api/widgets/` that the agent serves (see `iconPath`). */
  icon?: { src: string; alt: string };
  label: string;
  detail: string;
  value: string;
  status: 'ok' | 'warn' | 'crit' | 'unknown';
  meta: Record<string, string>;
}

export interface WorkInput {
  /** The answers of the sources, in the order of the configured URLs. `null` is a source that failed. */
  sources: Array<ThreadRec[] | null>;
  /** When the agent read the sources, in milliseconds. Absent when nothing was read. */
  readAt?: number;
}

export interface WorkBody {
  status: WorkRow['status'];
  summary: string;
  stats: Array<{ label: string; value: string; status: WorkRow['status'] }>;
  rows: WorkRow[];
}

const NO_DATA = 'No data';

const time = (iso: string): number => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY;
};

const GROUP: Record<ThreadState, number> = { failed: 0, waiting: 1, running: 2, idle: 3 };

/** Failed first, then waiting, then running. In a group the longest first. No valid time goes last. */
export function sortThreads(threads: ThreadRec[]): ThreadRec[] {
  return threads
    .filter(t => t.state !== 'idle')
    .sort((a, b) => GROUP[a.state] - GROUP[b.state] || time(a.since) - time(b.since) || a.node.localeCompare(b.node) || a.id.localeCompare(b.id));
}

const stripT3Prefix = (id: string): string => (id.startsWith('t3:') ? id.slice(3) : id);

/**
 * All threads of the sources that answered, or `null` when no source answered.
 * Gateway records that correspond to a T3 thread (by thread id or session id) are dropped so T3
 * threads are never double-counted or re-shown when T3 marks them idle. Duplicate gateway ids
 * collapse to the highest-severity state.
 */
export function mergeSources(sources: Array<ThreadRec[] | null>): ThreadRec[] | null {
  const ok = sources.filter((s): s is ThreadRec[] => s !== null);
  if (ok.length === 0) return null;
  const all = ok.flat();
  const t3: ThreadRec[] = [];
  const gateway: ThreadRec[] = [];
  for (const rec of all) {
    if (rec.source === 'gateway') gateway.push(rec);
    else t3.push(rec);
  }
  if (gateway.length === 0) return t3;

  const t3Ids = new Set<string>();
  const t3Sessions = new Set<string>();
  for (const t of t3) {
    if (t.id) t3Ids.add(t.id);
    if (t.threadId) t3Ids.add(t.threadId);
    for (const sid of t.sessionIds ?? []) {
      if (sid) t3Sessions.add(sid);
    }
  }

  const matchesT3 = (g: ThreadRec): boolean => {
    const keys = [g.id, g.threadId ?? '', ...(g.sessionIds ?? [])];
    for (const raw of keys) {
      if (!raw) continue;
      if (t3Ids.has(raw) || t3Sessions.has(raw)) return true;
      const stripped = stripT3Prefix(raw);
      if (stripped !== raw && (t3Ids.has(stripped) || t3Sessions.has(stripped))) return true;
    }
    return false;
  };

  const dedupedGateway: ThreadRec[] = [];
  const gwById = new Map<string, number>();
  for (const g of gateway) {
    if (matchesT3(g)) continue;
    if (!g.id) {
      dedupedGateway.push(g);
      continue;
    }
    const existingIdx = gwById.get(g.id);
    if (existingIdx === undefined) {
      gwById.set(g.id, dedupedGateway.length);
      dedupedGateway.push(g);
    } else {
      const prev = dedupedGateway[existingIdx]!;
      const better = GROUP[g.state] < GROUP[prev.state] || (GROUP[g.state] === GROUP[prev.state] && time(g.since) < time(prev.since));
      if (better) dedupedGateway[existingIdx] = g;
    }
  }
  return [...t3, ...dedupedGateway];
}

/** The URL-safe form that an icon path and the icon route accept for a node name or a project id. */
export const SAFE_SEGMENT = /^[A-Za-z0-9._~-]+$/;

const ICON_PREFIX = 'icons/work/';

/** The icon path of a project on a node: `icons/work/<node>/<projectId>.svg`, or `undefined` when a part is not URL-safe. */
export function iconPath(node: string, projectId: string): string | undefined {
  if (!SAFE_SEGMENT.test(node) || !SAFE_SEGMENT.test(projectId) || node === '.' || node === '..' || projectId === '.' || projectId === '..') return undefined;
  return `${ICON_PREFIX}${node}/${projectId}.svg`;
}

/** The node and the project id of an icon path made by `iconPath`, or `null` for any other path. */
export function parseIconPath(path: string): { node: string; projectId: string } | null {
  if (!path.startsWith(ICON_PREFIX) || !path.endsWith('.svg')) return null;
  const parts = path.slice(ICON_PREFIX.length, -'.svg'.length).split('/');
  if (parts.length !== 2) return null;
  const [node, projectId] = parts as [string, string];
  return iconPath(node, projectId) === path ? { node, projectId } : null;
}

const rowOf = (t: ThreadRec): WorkRow => {
  const icon = iconPath(t.node, t.projectId);
  return {
    ...(icon ? { icon: { src: icon, alt: t.projectTitle || t.projectId } } : {}),
    label: t.title || t.id,
    detail: t.reason || (t.state === 'waiting' ? 'waiting' : ''),
    value: '',
    status: t.state === 'failed' ? 'crit' : t.state === 'waiting' ? 'warn' : 'ok',
    meta: {
      kind: 'item',
      state: t.state,
      node: t.node,
      since: t.since,
      threadId: t.id,
      projectId: t.projectId,
      projectTitle: t.projectTitle,
      parentId: t.parentThreadId,
    },
  };
};

/** The three tiles and all rows. No source gives "No data" and never 0. */
export function workBody(input: WorkInput): WorkBody {
  const total = input.sources.length;
  const failedSources = input.sources.filter(s => s === null).length;
  const threads = mergeSources(input.sources);
  if (threads === null) {
    const none = (label: string): WorkBody['stats'][number] => ({ label, value: NO_DATA, status: 'unknown' });
    return { status: 'unknown', summary: NO_DATA, stats: [none('Running'), none('Waiting'), none('Failed')], rows: [] };
  }
  const count = (s: ThreadState): number => threads.filter(t => t.state === s).length;
  const running = count('running');
  const waiting = count('waiting');
  const failed = count('failed');
  return {
    status: failed > 0 ? 'crit' : waiting > 0 ? 'warn' : 'ok',
    summary: failedSources > 0 ? `${failedSources} of ${total} sources failed` : 'Agent threads',
    stats: [
      { label: 'Running', value: String(running), status: 'ok' },
      { label: 'Waiting', value: String(waiting), status: waiting > 0 ? 'warn' : 'ok' },
      { label: 'Failed', value: String(failed), status: failed > 0 ? 'crit' : 'ok' },
    ],
    rows: sortThreads(threads).map(rowOf),
  };
}
