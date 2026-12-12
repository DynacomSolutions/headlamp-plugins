/**
 * The pure part of the "work in flight" panel: records from three sources go in, the counts and the
 * ordered rows come out. No network and no clock here, so the tests are plain data in, data out.
 * A source that failed is `null`: its section shows "No data" and its counts are never 0.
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
}

export type CiState = 'green' | 'failing' | 'pending' | 'none';

export interface PrRec {
  /** `owner/name`. */
  repo: string;
  number: number;
  title: string;
  createdAt: string;
  draft: boolean;
  ci: CiState;
}

export interface BoardRec {
  repo: string;
  /** The titles of the rows with the status `blocked_on_owner`. */
  blocked: string[];
}

export type Section = 'threads' | 'prs' | 'boards';

/** One row of the panel. Header rows have `kind: section`, item rows have `kind: item`. */
export interface WorkRow {
  label: string;
  detail: string;
  value: string;
  status: 'ok' | 'warn' | 'crit' | 'unknown';
  meta: Record<string, string>;
}

export interface SectionOut {
  header: WorkRow;
  rows: WorkRow[];
}

const time = (iso: string): number => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY;
};

/** Oldest first. A record with no valid time goes last. Ties keep a stable order by key. */
function oldestFirst<T>(items: T[], at: (i: T) => string, key: (i: T) => string): T[] {
  return items.slice().sort((a, b) => time(at(a)) - time(at(b)) || key(a).localeCompare(key(b)));
}

const header = (section: Section, label: string, counts: Array<number | null>, state: 'ok' | 'nodata', status: WorkRow['status']): WorkRow => ({
  label,
  detail: '',
  value: '',
  status,
  meta: { kind: 'section', section, state, counts: counts.map(c => (c === null ? '' : String(c))).join('|') },
});

const item = (section: Section, state: string, label: string, detail: string, since: string, status: WorkRow['status'], extra: Record<string, string> = {}): WorkRow => ({
  label,
  detail,
  value: '',
  status,
  meta: { kind: 'item', section, state, since, ...extra },
});

export function threadSection(threads: ThreadRec[] | null): SectionOut {
  if (threads === null) return { header: header('threads', 'Agent threads', [null, null, null], 'nodata', 'unknown'), rows: [] };
  const count = (s: ThreadState): number => threads.filter(t => t.state === s).length;
  const running = count('running');
  const waiting = count('waiting');
  const failed = count('failed');
  const rows = oldestFirst(
    threads.filter(t => t.state === 'waiting' || t.state === 'failed'),
    t => t.since,
    t => t.id
  ).map(t => item('threads', t.state, t.title || t.id, t.reason || t.state, t.since, t.state === 'failed' ? 'crit' : 'warn'));
  return { header: header('threads', 'Agent threads', [running, waiting, failed], 'ok', failed > 0 ? 'crit' : waiting > 0 ? 'warn' : 'ok'), rows };
}

const shortRepo = (full: string): string => full.slice(full.indexOf('/') + 1);

export function prSection(prs: PrRec[] | null): SectionOut {
  if (prs === null) return { header: header('prs', 'Pull requests', [null, null, null], 'nodata', 'unknown'), rows: [] };
  const live = prs.filter(p => !p.draft);
  const green = live.filter(p => p.ci === 'green');
  const failing = live.filter(p => p.ci === 'failing');
  const rows = oldestFirst([...green, ...failing], p => p.createdAt, p => `${p.repo}#${p.number}`).map(p =>
    item('prs', p.ci, `${shortRepo(p.repo)} #${p.number}`, p.ci === 'green' ? 'green, not merged' : 'CI failing', p.createdAt, p.ci === 'green' ? 'warn' : 'crit', { title: p.title })
  );
  return { header: header('prs', 'Pull requests', [prs.length, green.length, failing.length], 'ok', failing.length > 0 ? 'crit' : green.length > 0 ? 'warn' : 'ok'), rows };
}

const TITLE_MAX = 48;
const clip = (s: string): string => (s.length > TITLE_MAX ? `${s.slice(0, TITLE_MAX - 1)}…` : s);

/** "first, second, +170": the first titles, then how many more there are. */
export function titleList(titles: string[], shown = 2): string {
  const first = titles.slice(0, shown).map(clip);
  const rest = titles.length - first.length;
  return rest > 0 ? `${first.join(', ')}, +${rest}` : first.join(', ');
}

export function boardSection(boards: BoardRec[] | null): SectionOut {
  if (boards === null) return { header: header('boards', 'Board rows blocked on you', [null, null], 'nodata', 'unknown'), rows: [] };
  const withRows = boards.filter(b => b.blocked.length > 0);
  const total = withRows.reduce((n, b) => n + b.blocked.length, 0);
  const rows = withRows
    .slice()
    .sort((a, b) => b.blocked.length - a.blocked.length || a.repo.localeCompare(b.repo))
    .map(b => ({ ...item('boards', 'blocked', shortRepo(b.repo), titleList(b.blocked), '', 'warn', { count: String(b.blocked.length) }), value: String(b.blocked.length) }));
  return { header: header('boards', 'Board rows blocked on you', [total, withRows.length], 'ok', total > 0 ? 'warn' : 'ok'), rows };
}

/** The TASKS.md table rows with the status `blocked_on_owner`. The columns come from the header row. */
export function blockedTitles(markdown: string): string[] {
  const out: string[] = [];
  let task = -1;
  let status = -1;
  const cells = (line: string): string[] => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(c => c.trim());
  for (const line of markdown.split('\n')) {
    if (!line.trim().startsWith('|')) {
      task = -1;
      status = -1;
      continue;
    }
    const c = cells(line);
    if (c.every(x => /^:?-{2,}:?$/.test(x))) continue;
    const lower = c.map(x => x.toLowerCase());
    if (lower.includes('status') && lower.includes('task')) {
      task = lower.indexOf('task');
      status = lower.indexOf('status');
      continue;
    }
    if (task < 0 || status < 0) continue;
    if ((c[status] ?? '').replace(/[`*\s]/g, '').toLowerCase() === 'blocked_on_owner') {
      out.push((c[task] ?? '').replace(/\\\|/g, '|'));
    }
  }
  return out;
}

export interface WorkInput {
  threads: ThreadRec[] | null;
  prs: PrRec[] | null;
  boards: BoardRec[] | null;
}

export interface WorkBody {
  status: WorkRow['status'];
  summary: string;
  stats: Array<{ label: string; value: string; status: WorkRow['status'] }>;
  rows: WorkRow[];
}

const NO_DATA = 'No data';

/** The four tiles and all rows. A missing source gives "No data" and never 0. */
export function workBody(input: WorkInput): WorkBody {
  const t = threadSection(input.threads);
  const p = prSection(input.prs);
  const b = boardSection(input.boards);
  const tile = (label: string, value: number | null, status: WorkRow['status']): WorkBody['stats'][number] =>
    value === null ? { label, value: NO_DATA, status: 'unknown' } : { label, value: String(value), status: value === 0 ? 'ok' : status };
  const waiting = input.threads ? input.threads.filter(x => x.state === 'waiting').length : null;
  const failed = input.threads ? input.threads.filter(x => x.state === 'failed').length : null;
  const green = input.prs ? input.prs.filter(x => !x.draft && x.ci === 'green').length : null;
  const onYou = input.boards ? input.boards.reduce((n, x) => n + x.blocked.length, 0) : null;
  const sections = [t, p, b];
  const missing = sections.filter(s => s.header.meta.state === 'nodata').length;
  const rank = { crit: 3, warn: 2, unknown: 1, ok: 0 } as const;
  const status = sections.reduce<WorkRow['status']>((s, x) => (rank[x.header.status] > rank[s] ? x.header.status : s), 'ok');
  return {
    status,
    summary: missing === 0 ? 'T3 threads, GitHub PRs and TASKS.md boards; oldest first' : `No data from ${missing} of 3 sources; oldest first`,
    stats: [tile('Waiting', waiting, 'warn'), tile('Failed', failed, 'crit'), tile('Green PRs', green, 'warn'), tile('On you', onYou, 'warn')],
    rows: sections.flatMap(s => [s.header, ...s.rows]),
  };
}
