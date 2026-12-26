/*
 * Row icons. A browser `<img>` cannot send the Headlamp login, so an icon is fetched through the
 * same request path as the panel JSON (the Kubernetes service proxy for a `service` source,
 * `fetch` with the cookies for a `url` source) and shown from an object URL. The answer must be
 * an allowed image type. The bytes are cached for the page session, once per
 * source and path, so a refresh or ten widgets never fetch an icon again. Object URLs are counted
 * by use and revoked when the last user lets go. A failed fetch gives null and is tried again
 * only after `FAILURE_RETRY_MS`. Nothing is logged.
 */
import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import { withTimeout } from './data';
import { iconUrl, PanelSource, sourceKey } from './sources';

/** How long a failed icon is left alone before the next try. */
export const FAILURE_RETRY_MS = 5 * 60_000;
/** How long a live repository icon (`icons/repo/...`) is reused before refreshing. */
export const LIVE_ICON_TTL_MS = 5 * 60_000;

const isLiveRepoPath = (path: string): boolean => path.startsWith('icons/repo/');

const ACCEPTED = [
  'image/svg+xml',
  'image/png',
  'image/x-icon',
  'image/vnd.microsoft.icon',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
];

/** The media type of a Content-Type header, in lower case without parameters. */
export const mediaType = (header: string | null | undefined): string =>
  (header ?? '').split(';')[0].trim().toLowerCase();

interface Loaded {
  blob: Blob | null;
  at: number;
}

interface Use {
  key: string;
  blob: Blob;
  count: number;
}

const loads = new Map<string, Promise<Loaded>>();
/** Active object URLs, keyed by the object URL string so old and refreshed URLs count separately. */
const urlUses = new Map<string, Use>();
/** Most recently minted active object URL for a cache key. */
const keyUrls = new Map<string, string>();
/** Total active uses across all object URLs for a cache key. */
const keyCounts = new Map<string, number>();

const cacheKey = (source: PanelSource, path: string): string => `${sourceKey(source)} ${path}`;

async function requestIcon(source: PanelSource, url: string, signal: AbortSignal): Promise<Blob> {
  const accept = ACCEPTED.join(', ');
  const res: Response =
    source.kind === 'service'
      ? await ApiProxy.request(url, { signal, isJSON: false, headers: { Accept: accept } })
      : await fetch(url, { credentials: 'include', headers: { Accept: accept }, signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const type = mediaType(res.headers.get('content-type'));
  if (!ACCEPTED.includes(type)) throw new Error('not an icon');
  const bytes = new Uint8Array(await res.arrayBuffer());
  return new Blob([bytes], { type });
}

/** The icon bytes as a Blob, or null on any failure. One request per source and path while it is cached. */
export async function loadIcon(
  source: PanelSource,
  path: string,
  now: () => number = Date.now
): Promise<Blob | null> {
  const key = cacheKey(source, path);
  const liveRepo = isLiveRepoPath(path);
  const known = loads.get(key);
  if (known) {
    const v = await known;
    // Static icons last for the page session; live repo icons and failures expire after their TTL.
    const valid =
      v.blob !== null
        ? !liveRepo || now() - v.at < LIVE_ICON_TTL_MS
        : now() - v.at < FAILURE_RETRY_MS;
    if (valid) return v.blob;
    if (loads.get(key) === known) loads.delete(key);
  }
  let entry = loads.get(key);
  if (!entry) {
    const url = iconUrl(source, path);
    entry = withTimeout(signal => requestIcon(source, url, signal)).then(
      (blob): Loaded => ({ blob, at: now() }),
      (): Loaded => ({ blob: null, at: now() })
    );
    loads.set(key, entry);
  }
  return (await entry).blob;
}

/**
 * Takes one use of an icon and gives its object URL, or null when it cannot be shown. Every
 * successful call must be paired with one `releaseIcon`.
 */
export async function acquireIcon(
  source: PanelSource,
  path: string,
  now: () => number = Date.now
): Promise<string | null> {
  const blob = await loadIcon(source, path, now);
  if (blob === null) return null;
  const key = cacheKey(source, path);
  const existingUrl = keyUrls.get(key);
  const existingUse = existingUrl ? urlUses.get(existingUrl) : undefined;
  if (existingUrl && existingUse && existingUse.blob === blob) {
    existingUse.count += 1;
    keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
    return existingUrl;
  }
  const url = URL.createObjectURL(blob);
  urlUses.set(url, { key, blob, count: 1 });
  keyUrls.set(key, url);
  keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
  return url;
}

/** Gives one use back. The object URL is revoked with the last use of that URL. */
export function releaseIcon(source: PanelSource, path: string, url?: string): void {
  const key = cacheKey(source, path);
  const targetUrl = url ?? keyUrls.get(key);
  if (!targetUrl) return;
  const use = urlUses.get(targetUrl);
  if (!use) return;
  use.count -= 1;
  if (use.count <= 0) {
    URL.revokeObjectURL(targetUrl);
    urlUses.delete(targetUrl);
    if (keyUrls.get(key) === targetUrl) keyUrls.delete(key);
  }
  const remaining = (keyCounts.get(key) ?? 1) - 1;
  if (remaining <= 0) {
    keyCounts.delete(key);
    keyUrls.delete(key);
    if (isLiveRepoPath(path)) loads.delete(key);
  } else {
    keyCounts.set(key, remaining);
  }
}

/** For tests: forgets every cached icon and revokes every object URL. */
export function clearIconCache(): void {
  for (const url of urlUses.keys()) URL.revokeObjectURL(url);
  urlUses.clear();
  keyUrls.clear();
  keyCounts.clear();
  loads.clear();
}
