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
}

/** One row of the panel. */
export interface WorkRow {
  label: string;
  detail: string;
  value: string;
  status: 'ok' | 'warn' | 'crit' | 'unknown';
  meta: Record<string, string>;
}

export interface WorkInput {
  /** The answers of the sources, in the order of the configured URLs. `null` is a source that failed. */
  sources: Array<ThreadRec[] | null>;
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

/** All threads of the sources that answered, or `null` when no source answered. */
export function mergeSources(sources: Array<ThreadRec[] | null>): ThreadRec[] | null {
  const ok = sources.filter((s): s is ThreadRec[] => s !== null);
  return ok.length === 0 ? null : ok.flat();
}

const rowOf = (t: ThreadRec): WorkRow => ({
  label: t.title || t.id,
  detail: t.reason,
  value: '',
  status: t.state === 'failed' ? 'crit' : t.state === 'waiting' ? 'warn' : 'ok',
  meta: { kind: 'item', state: t.state, node: t.node, since: t.since },
});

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
