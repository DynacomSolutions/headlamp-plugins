/**
 * Live repository icon proxy backed by an optional in-cluster project-icons service.
 *
 * Serves `GET /api/widgets/icons/repo/<owner>/<repo>` by reading
 * `<projectIconsUrl>/api/projects/<owner>/<repo>/icon` via `serviceGetBytes`.
 * Validates path segments strictly, allows only safe image MIME types, coalesces
 * concurrent fetches, and caches both hits and misses in a bounded LRU cache.
 */
import { ICON_CACHE_BYTES, ICON_TYPES, type IconAnswer } from './source.js';

export const REPO_ICON_PREFIX = 'icons/repo/';
export const REPO_ICON_SEGMENT = /^[A-Za-z0-9._-]+$/;
export const REPO_ICON_MAX_SEGMENT_LENGTH = 100;
export const DEFAULT_REPO_ICON_CACHE_SECONDS = 300;
export const REPO_ICON_ERROR_TTL_SECONDS = 30;
const REPO_ICON_ENTRY_BYTES = 512;

export interface RepoIconSourceDeps {
  /** Base URL of the in-cluster project icons service. Empty disables the proxy. */
  baseUrl: string;
  serviceGetBytes?(url: string): Promise<{ type: string; body: Buffer }>;
  cacheSeconds?: number;
  now?: () => number;
}

interface CacheEntry {
  at: number;
  ttlMs: number;
  answer: IconAnswer | null;
}

const isNotFoundError = (err: unknown): boolean => {
  const status = (err as { status?: unknown } | null)?.status;
  if (status === 404) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /\b404\b/.test(msg);
};

const entryBytes = (entry: CacheEntry): number => REPO_ICON_ENTRY_BYTES + (entry.answer?.body.length ?? 0);

function isValidSegment(seg: string): boolean {
  return (
    seg.length >= 1 &&
    seg.length <= REPO_ICON_MAX_SEGMENT_LENGTH &&
    seg !== '.' &&
    seg !== '..' &&
    REPO_ICON_SEGMENT.test(seg)
  );
}

/** Parses `icons/repo/<owner>/<repo>` into validated segments, or `null` for anything else. */
export function parseRepoIconPath(path: string): { owner: string; repo: string } | null {
  if (!path.startsWith(REPO_ICON_PREFIX)) return null;
  const parts = path.slice(REPO_ICON_PREFIX.length).split('/');
  if (parts.length !== 2) return null;
  const [owner, repo] = parts as [string, string];
  if (!isValidSegment(owner) || !isValidSegment(repo)) return null;
  return { owner, repo };
}

/** Builds the upstream project-icons URL for a validated owner and repository. */
export function repoIconUpstreamUrl(baseUrl: string, owner: string, repo: string): string {
  const base = baseUrl.trim().replace(/\/+$/, '');
  return `${base}/api/projects/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/icon`;
}

export class RepoIconSource {
  private readonly baseUrl: string;
  private readonly ttl: number;
  private readonly now: () => number;
  /** In order of use: the first entry is the least recently used. */
  private readonly cache = new Map<string, CacheEntry>();
  private cacheSize = 0;
  private readonly inflight = new Map<string, Promise<IconAnswer | null>>();

  constructor(private readonly deps: RepoIconSourceDeps) {
    this.baseUrl = deps.baseUrl.trim().replace(/\/+$/, '');
    const seconds = deps.cacheSeconds ?? DEFAULT_REPO_ICON_CACHE_SECONDS;
    this.ttl = Math.max(0, seconds) * 1000;
    this.now = deps.now ?? Date.now;
  }

  /** Returns the repository icon for `icons/repo/<owner>/<repo>`, or `null` when unavailable or invalid. */
  async icon(path: string): Promise<IconAnswer | null> {
    if (!this.baseUrl || !this.deps.serviceGetBytes) return null;
    const parsed = parseRepoIconPath(path);
    if (!parsed) return null;

    const url = repoIconUpstreamUrl(this.baseUrl, parsed.owner, parsed.repo);
    const hit = this.cache.get(url);
    if (hit && this.now() - hit.at < hit.ttlMs) {
      this.cache.delete(url);
      this.cache.set(url, hit);
      return hit.answer;
    }

    let load = this.inflight.get(url);
    if (!load) {
      load = this.loadIcon(url, hit?.answer ?? null).finally(() => this.inflight.delete(url));
      this.inflight.set(url, load);
    }
    return load;
  }

  private async loadIcon(url: string, stale: IconAnswer | null): Promise<IconAnswer | null> {
    let answer: IconAnswer | null = null;
    let ttlMs = this.ttl;
    try {
      const got = await this.deps.serviceGetBytes!(url);
      const type = got.type.split(';')[0]!.trim().toLowerCase();
      if (ICON_TYPES.includes(type) && got.body.length > 0) {
        answer = { type, body: got.body };
      }
    } catch (err) {
      if (isNotFoundError(err)) {
        answer = null;
      } else {
        answer = stale;
        ttlMs = Math.min(this.ttl, REPO_ICON_ERROR_TTL_SECONDS * 1000);
      }
    }
    this.keep(url, { at: this.now(), ttlMs, answer });
    return answer;
  }

  private keep(url: string, entry: CacheEntry): void {
    this.drop(url);
    if (entryBytes(entry) > ICON_CACHE_BYTES) return;
    this.cache.set(url, entry);
    this.cacheSize += entryBytes(entry);
    for (const [key, e] of this.cache) {
      if (e.answer === null && this.now() - e.at >= e.ttlMs) this.drop(key);
    }
    for (const key of this.cache.keys()) {
      if (this.cacheSize <= ICON_CACHE_BYTES) break;
      this.drop(key);
    }
  }

  private drop(url: string): void {
    const entry = this.cache.get(url);
    if (!entry) return;
    this.cache.delete(url);
    this.cacheSize -= entryBytes(entry);
  }

  /** Cache usage stats for tests. */
  cacheStats(): { entries: number; bytes: number } {
    return { entries: this.cache.size, bytes: this.cacheSize };
  }
}
