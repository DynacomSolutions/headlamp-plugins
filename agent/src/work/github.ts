/**
 * A small read-only GitHub REST client for the "work in flight" panel. REST only, GET only.
 * It keeps the ETag and the body of every answer, and sends `If-None-Match` on the next call. A
 * `304` answer does not count against the rate limit, so a refresh every few minutes stays cheap.
 * When the rate limit is nearly used up the client stops and throws, and the caller keeps its last
 * good data.
 */
import { readFileSync } from 'node:fs';
import { maskText } from '../mask.js';

export class GithubError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export interface GithubOptions {
  /** Returns the token. Called for every request, so a rotated token file needs no restart. */
  token: () => string;
  base?: string;
  fetch?: typeof fetch;
  now?: () => number;
  /** Stop when fewer calls than this are left in the window. */
  reserve?: number;
}

export function tokenFromFile(file: string): () => string {
  return () => {
    const t = readFileSync(file, 'utf8').trim();
    if (!t) throw new GithubError('The GitHub token file is empty');
    return t;
  };
}

interface Entry {
  etag: string;
  body: string;
  next?: string;
}

const MAX_PAGES = 20;

export class GithubClient {
  private readonly base: string;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly reserve: number;
  private readonly etags = new Map<string, Entry>();
  private remaining = Number.POSITIVE_INFINITY;
  private resetAt = 0;

  constructor(private readonly options: GithubOptions) {
    this.base = (options.base ?? 'https://api.github.com').replace(/\/+$/, '');
    this.fetchFn = options.fetch ?? ((...a) => globalThis.fetch(...a));
    this.now = options.now ?? Date.now;
    this.reserve = options.reserve ?? 100;
  }

  /** Calls left in the current window, or Infinity before the first answer. */
  get callsLeft(): number {
    return this.now() >= this.resetAt ? Number.POSITIVE_INFINITY : this.remaining;
  }

  private async request(path: string, accept: string): Promise<Entry> {
    if (this.callsLeft <= this.reserve) throw new GithubError('GitHub rate limit nearly used up', 429);
    const url = path.startsWith('http') ? path : this.base + path;
    // The token goes only to the configured API host, also for a `next` link from a response.
    if (!url.startsWith(this.base + '/')) throw new GithubError('GitHub link leaves the API host');
    const cached = this.etags.get(url + accept);
    let res: Response;
    try {
      res = await this.fetchFn(url, {
        method: 'GET',
        headers: {
          accept,
          authorization: `Bearer ${this.options.token()}`,
          'x-github-api-version': '2022-11-28',
          'user-agent': 'headlamp-agent',
          ...(cached ? { 'if-none-match': cached.etag } : {}),
        },
        signal: AbortSignal.timeout(20_000),
        redirect: 'error',
      });
    } catch (error) {
      if (error instanceof GithubError) throw error;
      throw new GithubError(`GitHub is not reachable: ${maskText(error instanceof Error ? error.message : String(error))}`);
    }
    const left = Number(res.headers.get('x-ratelimit-remaining'));
    const reset = Number(res.headers.get('x-ratelimit-reset'));
    if (Number.isFinite(left) && res.headers.get('x-ratelimit-remaining') !== null) {
      this.remaining = left;
      if (Number.isFinite(reset)) this.resetAt = reset * 1000;
    }
    const next = /<([^>]+)>;\s*rel="next"/.exec(res.headers.get('link') ?? '')?.[1];
    if (res.status === 304 && cached) return cached;
    const text = await res.text();
    if (!res.ok) {
      const limited = res.status === 429 || (res.status === 403 && left === 0);
      throw new GithubError(`GitHub answered ${res.status}${limited ? ' (rate limit)' : ''}: ${maskText(text.slice(0, 120))}`, res.status);
    }
    const etag = res.headers.get('etag');
    const entry: Entry = { etag: etag ?? '', body: text, next };
    if (etag) this.etags.set(url + accept, entry);
    return entry;
  }

  /** One JSON document. */
  async json<T = unknown>(path: string): Promise<T> {
    const e = await this.request(path, 'application/vnd.github+json');
    try {
      return JSON.parse(e.body) as T;
    } catch {
      throw new GithubError(`GitHub sent a body that is not JSON for ${path.split('?')[0]}`);
    }
  }

  /** Every item of a paginated list, up to MAX_PAGES pages. */
  async list<T = unknown>(path: string, pick: (body: any) => T[] = b => b as T[]): Promise<T[]> {
    const out: T[] = [];
    let next: string | undefined = path;
    for (let i = 0; next && i < MAX_PAGES; i += 1) {
      const e = await this.request(next, 'application/vnd.github+json');
      let body: unknown;
      try {
        body = JSON.parse(e.body);
      } catch {
        throw new GithubError(`GitHub sent a body that is not JSON for ${path.split('?')[0]}`);
      }
      out.push(...pick(body));
      next = e.next;
    }
    return out;
  }

  /** A file as text from the default branch, or null when the repository has none. */
  async file(repo: string, name: string): Promise<string | null> {
    try {
      return (await this.request(`/repos/${repo}/contents/${encodeURIComponent(name)}`, 'application/vnd.github.raw+json')).body;
    } catch (error) {
      if (error instanceof GithubError && error.status === 404) return null;
      throw error;
    }
  }
}
