/**
 * The three sources of the "work in flight" panel and the cache around them. Each source is read
 * on its own: a source that fails gives `null` (the panel shows "No data") unless an older good
 * answer is still held, which is then kept. The whole result is cached for `cacheSeconds`.
 */
import type { BoardRec, CiState, PrRec, ThreadRec, ThreadState, WorkInput } from './model.js';
import { blockedTitles } from './model.js';
import { GithubClient } from './github.js';

export interface WorkConfig {
  /** GitHub users or organisations whose repositories are read. */
  owners: string[];
  /** URL (in-cluster Service) of a JSON list of agent threads. Empty: the threads section has no data. */
  threadsUrl: string;
  cacheSeconds: number;
}

export interface WorkSourceDeps {
  config: WorkConfig;
  /** Null when no token is configured: the GitHub sections have no data. */
  github: GithubClient | null;
  serviceGet(url: string, options?: { maxBytes?: number }): Promise<unknown>;
  now?: () => number;
}

interface RepoRec {
  full_name: string;
  archived?: boolean;
  disabled?: boolean;
  open_issues_count?: number;
  default_branch?: string;
}

const THREAD_STATES: ThreadState[] = ['running', 'waiting', 'failed', 'idle'];

/** Reads `{threads: [{id, title, state, reason?, since?}]}`. A record in a wrong shape is dropped. */
export function parseThreads(json: unknown): ThreadRec[] {
  const list = (json as { threads?: unknown } | null)?.threads;
  if (!Array.isArray(list)) throw new Error('The thread source sent no thread list');
  const out: ThreadRec[] = [];
  for (const raw of list) {
    const t = raw as Record<string, unknown> | null;
    if (!t || typeof t !== 'object') continue;
    const state = THREAD_STATES.find(s => s === t.state);
    if (!state) continue;
    out.push({
      id: String(t.id ?? ''),
      title: typeof t.title === 'string' ? t.title : '',
      state,
      reason: typeof t.reason === 'string' ? t.reason : '',
      since: typeof t.since === 'string' ? t.since : '',
    });
  }
  return out;
}

interface Run {
  status?: string;
  conclusion?: string | null;
}

/** Folds the check runs and the commit status of one head commit into one CI state. */
export function ciState(runs: Run[], status: { state?: string; total_count?: number } | null): CiState {
  const bad = new Set(['failure', 'timed_out', 'action_required', 'startup_failure']);
  const counted = runs.filter(r => r.conclusion !== 'cancelled' && r.conclusion !== 'skipped' && r.conclusion !== 'neutral');
  const hasStatuses = (status?.total_count ?? 0) > 0;
  if (runs.some(r => r.conclusion && bad.has(r.conclusion)) || (hasStatuses && (status?.state === 'failure' || status?.state === 'error'))) return 'failing';
  if (runs.some(r => r.status !== 'completed') || (hasStatuses && status?.state === 'pending')) return 'pending';
  if (counted.length > 0 || (hasStatuses && status?.state === 'success')) return 'green';
  return 'none';
}

async function pool<T, R>(items: T[], size: number, fn: (i: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  const worker = async (): Promise<void> => {
    while (i < items.length) {
      const at = i;
      i += 1;
      out[at] = await fn(items[at]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  return out;
}

export class WorkSource {
  private last: WorkInput | null = null;
  private at = 0;
  private inflight: Promise<WorkInput> | null = null;
  private readonly now: () => number;

  constructor(private readonly deps: WorkSourceDeps) {
    this.now = deps.now ?? Date.now;
  }

  /** The data, from the cache when it is fresh. The first call waits at most `waitMs` for a cold read. */
  async get(waitMs = 25_000): Promise<WorkInput> {
    const ttl = this.deps.config.cacheSeconds * 1000;
    if (this.last && this.now() - this.at < ttl) return this.last;
    if (!this.inflight) {
      this.inflight = this.refresh().finally(() => {
        this.inflight = null;
      });
    }
    // With an older answer the caller gets it at once and the refresh goes on in the background.
    if (this.last) return this.last;
    const slow = new Promise<WorkInput>(resolve => setTimeout(() => resolve({ threads: null, prs: null, boards: null }), waitMs).unref());
    return Promise.race([this.inflight, slow]);
  }

  private async refresh(): Promise<WorkInput> {
    const prev = this.last;
    const [threads, repos] = await Promise.all([this.threads().catch(() => null), this.repos().catch(() => null)]);
    const [prs, boards] = repos ? await Promise.all([this.prs(repos).catch(() => null), this.boards(repos).catch(() => null)]) : [null, null];
    const next: WorkInput = { threads: threads ?? prev?.threads ?? null, prs: prs ?? prev?.prs ?? null, boards: boards ?? prev?.boards ?? null };
    this.last = next;
    this.at = this.now();
    return next;
  }

  private async threads(): Promise<ThreadRec[]> {
    const { threadsUrl } = this.deps.config;
    if (!threadsUrl) throw new Error('No thread source is configured');
    return parseThreads(await this.deps.serviceGet(threadsUrl));
  }

  private async repos(): Promise<RepoRec[]> {
    const gh = this.deps.github;
    if (!gh || this.deps.config.owners.length === 0) throw new Error('GitHub is not configured');
    const all: RepoRec[] = [];
    for (const owner of this.deps.config.owners) {
      const o = encodeURIComponent(owner);
      let list: RepoRec[];
      try {
        list = await gh.list<RepoRec>(`/orgs/${o}/repos?type=all&per_page=100`);
      } catch (error) {
        if ((error as { status?: number }).status !== 404) throw error;
        list = await gh.list<RepoRec>(`/users/${o}/repos?type=owner&per_page=100`);
      }
      all.push(...list);
    }
    return all.filter(r => !r.archived && !r.disabled);
  }

  private async prs(repos: RepoRec[]): Promise<PrRec[]> {
    const gh = this.deps.github!;
    const withPrs = repos.filter(r => (r.open_issues_count ?? 1) > 0);
    const lists = await pool(withPrs, 6, r => gh.list<any>(`/repos/${r.full_name}/pulls?state=open&per_page=100`).then(l => l.map(p => ({ repo: r.full_name, p }))));
    const open = lists.flat();
    return pool(open, 6, async ({ repo, p }): Promise<PrRec> => {
      const sha = String(p.head?.sha ?? '');
      let ci: CiState = 'none';
      if (!p.draft && sha) {
        const [runs, status] = await Promise.all([
          gh.json<{ check_runs?: Run[] }>(`/repos/${repo}/commits/${sha}/check-runs?per_page=100`),
          gh.json<{ state?: string; total_count?: number }>(`/repos/${repo}/commits/${sha}/status`),
        ]);
        ci = ciState(runs.check_runs ?? [], status);
      }
      return { repo, number: Number(p.number), title: String(p.title ?? ''), createdAt: String(p.created_at ?? ''), draft: Boolean(p.draft), ci };
    });
  }

  private async boards(repos: RepoRec[]): Promise<BoardRec[]> {
    const gh = this.deps.github!;
    const out = await pool(repos, 6, async r => {
      const text = await gh.file(r.full_name, 'TASKS.md');
      return text === null ? null : { repo: r.full_name, blocked: blockedTitles(text) };
    });
    return out.filter((b): b is BoardRec => b !== null);
  }
}
