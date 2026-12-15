/**
 * The thread sources of the "work in flight" panel and the cache around them. Every URL is read in
 * parallel. A URL that fails gives `null` and the others still show. The result is cached for
 * `cacheSeconds`.
 */
import type { ThreadRec, ThreadState, WorkInput } from './model.js';

export interface WorkConfig {
  /** In-cluster URLs (Services), one for each node. Empty: the panel has no data. */
  threadsUrls: string[];
  cacheSeconds: number;
}

export interface WorkSourceDeps {
  config: WorkConfig;
  serviceGet(url: string, options?: { maxBytes?: number }): Promise<unknown>;
  now?: () => number;
}

const THREAD_STATES: ThreadState[] = ['running', 'waiting', 'failed', 'idle'];

/** Reads `{node, threads: [{id, title, state, reason?, since?}]}`. A record in a wrong shape is dropped. */
export function parseThreads(json: unknown, fallbackNode = ''): ThreadRec[] {
  const doc = json as { node?: unknown; threads?: unknown } | null;
  if (!Array.isArray(doc?.threads)) throw new Error('The thread source sent no thread list');
  const node = typeof doc.node === 'string' && doc.node ? doc.node : fallbackNode;
  const out: ThreadRec[] = [];
  for (const raw of doc.threads) {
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
      node,
    });
  }
  return out;
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};

export class WorkSource {
  private last: WorkInput | null = null;
  private at = 0;
  private inflight: Promise<WorkInput> | null = null;
  private readonly now: () => number;

  constructor(private readonly deps: WorkSourceDeps) {
    this.now = deps.now ?? Date.now;
  }

  /** The data, from the cache when it is fresh. A cold read waits at most `waitMs`. */
  async get(waitMs = 25_000): Promise<WorkInput> {
    const urls = this.deps.config.threadsUrls;
    if (urls.length === 0) return { sources: [] };
    const ttl = this.deps.config.cacheSeconds * 1000;
    if (this.last && this.now() - this.at < ttl) return this.last;
    if (!this.inflight) {
      this.inflight = this.refresh().finally(() => {
        this.inflight = null;
      });
    }
    // With an older answer the caller gets it at once and the refresh goes on in the background.
    if (this.last) return this.last;
    const slow = new Promise<WorkInput>(resolve => setTimeout(() => resolve({ sources: urls.map(() => null) }), waitMs).unref());
    return Promise.race([this.inflight, slow]);
  }

  private async refresh(): Promise<WorkInput> {
    const sources = await Promise.all(
      this.deps.config.threadsUrls.map(url =>
        this.deps
          .serviceGet(url)
          .then(json => parseThreads(json, hostOf(url)))
          .catch(() => null)
      )
    );
    this.last = { sources };
    this.at = this.now();
    return this.last;
  }
}
