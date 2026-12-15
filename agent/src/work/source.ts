/**
 * The thread sources of the "work in flight" panel and the cache around them. Every URL is read in
 * parallel. A URL that fails gives `null` and the others still show. The result is cached for
 * `cacheSeconds`.
 */
import { parseIconPath, type ThreadRec, type ThreadState, type WorkInput } from './model.js';

export interface WorkConfig {
  /** In-cluster URLs (Services), one for each node. Empty: the panel has no data. */
  threadsUrls: string[];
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

/** Reads `{node, threads: [{id, title, state, reason?, since?, projectId?, projectTitle?, parentThreadId?}]}`. A record in a wrong shape is dropped. */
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
      projectId: typeof t.projectId === 'string' ? t.projectId : '',
      projectTitle: typeof t.projectTitle === 'string' ? t.projectTitle : '',
      parentThreadId: typeof t.parentThreadId === 'string' ? t.parentThreadId : '',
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

/** The icon types that the dashboard draws. Any other answer of a node gives no icon. */
const ICON_TYPES = ['image/svg+xml', 'image/png'];

export interface IconAnswer {
  type: string;
  body: Buffer;
}

/** The address of the icon of a project: the node address with the path `/projects/<id>/icon`. */
export const iconUrlOf = (threadsUrl: string, projectId: string): string => new URL(`/projects/${encodeURIComponent(projectId)}/icon`, threadsUrl).toString();

export class WorkSource {
  private last: WorkInput | null = null;
  private readonly nodeUrls = new Map<string, string>();
  private readonly icons = new Map<string, { at: number; answer: IconAnswer | null }>();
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

  /**
   * The icon of a project for an icon path (see `iconPath`), or `null` when there is none. The path
   * names the node, so the agent only calls an address that it knows from the configured URLs.
   * Answers, also the empty ones, are kept for `cacheSeconds`.
   */
  async icon(path: string): Promise<IconAnswer | null> {
    const key = parseIconPath(path);
    const get = this.deps.serviceGetBytes;
    if (!key || !get) return null;
    const base = this.nodeUrls.get(key.node);
    if (!base) {
      // A node that is not known yet: read the lists once, so a cold agent can answer a first request.
      await this.get().catch(() => undefined);
      if (!this.nodeUrls.has(key.node)) return null;
    }
    const url = iconUrlOf(this.nodeUrls.get(key.node)!, key.projectId);
    const ttl = this.deps.config.cacheSeconds * 1000;
    const hit = this.icons.get(url);
    if (hit && this.now() - hit.at < ttl) return hit.answer;
    let answer: IconAnswer | null = null;
    try {
      const got = await get(url);
      const type = got.type.split(';')[0]!.trim().toLowerCase();
      if (ICON_TYPES.includes(type) && got.body.length > 0) answer = { type, body: got.body };
    } catch {
      answer = null;
    }
    this.icons.set(url, { at: this.now(), answer });
    return answer;
  }

  private async refresh(): Promise<WorkInput> {
    const sources = await Promise.all(
      this.deps.config.threadsUrls.map(url =>
        this.deps
          .serviceGet(url)
          .then(json => {
            const threads = parseThreads(json, hostOf(url));
            const doc = json as { node?: unknown };
            const node = typeof doc.node === 'string' && doc.node ? doc.node : hostOf(url);
            if (node) this.nodeUrls.set(node, url);
            return threads;
          })
          .catch(() => null)
      )
    );
    this.last = { sources };
    this.at = this.now();
    return this.last;
  }
}
