import { ApiProxy, ConfigStore } from '@kinvolk/headlamp-plugin/lib';
import React from 'react';
import {
  backendUrl,
  CONFIG_KEY,
  parseProfilesResponse,
  ProfilesResponse,
  resolveSettings,
  Settings,
} from './model';

export const configStore = new ConfigStore<Partial<Settings>>(CONFIG_KEY);

let defaultsPromise: Promise<Partial<Settings>> | null = null;

/** Deployment-supplied defaults: an optional defaults.json served next to main.js. */
export function loadDefaults(): Promise<Partial<Settings>> {
  if (!defaultsPromise) {
    defaultsPromise = fetch(`/plugins/${CONFIG_KEY}/defaults.json`)
      .then(r => (r.ok ? r.json() : {}))
      .then(j => (j && typeof j === 'object' ? (j as Partial<Settings>) : {}))
      .catch(() => ({}));
  }
  return defaultsPromise;
}

/** Browser-local overrides layered over the deployment defaults and built-ins. */
export function useSettings(): Settings {
  const stored = configStore.useConfig()() as Partial<Settings> | undefined;
  const [defaults, setDefaults] = React.useState<Partial<Settings>>({});
  React.useEffect(() => {
    let alive = true;
    loadDefaults().then(d => alive && setDefaults(d));
    return () => {
      alive = false;
    };
  }, []);
  return React.useMemo(() => resolveSettings(stored, defaults), [stored, defaults]);
}

const JSON_HEADERS = {
  'Content-Type': 'application/json',
};

export interface StartProfileOptions {
  client?: string;
  clientType?: string;
  reason?: string;
  ttlSeconds?: number;
}

export interface StopProfileOptions {
  force?: boolean;
  reason?: string;
}

export function describeError(e: unknown): string {
  const err = e as { message?: string; status?: number } | null;
  const msg = String(err?.message || e || 'Request failed');
  if (err?.status === 403 && /forbidden/i.test(msg) && /proxy/i.test(msg)) {
    return 'The Kubernetes API refused the request: this dashboard is not allowed to reach the launcher through the service proxy.';
  }
  return msg.replace(/^[A-Za-z ]+ - /, '');
}

/** Fetches the current profiles, summary and VPN exit state from the launcher. */
export async function fetchProfiles(s: Settings): Promise<ProfilesResponse> {
  const json = await ApiProxy.request(backendUrl(s, '/api/v1/profiles'));
  return parseProfilesResponse(json);
}

/** Starts a browser profile and acquires a client lease. */
export async function startProfile(
  s: Settings,
  name: string,
  opts: StartProfileOptions = {}
): Promise<unknown> {
  const body = {
    client: opts.client || 'headlamp-ui',
    clientType: opts.clientType || 'operator',
    reason: opts.reason || 'Started from Headlamp UI',
    ttlSeconds: opts.ttlSeconds ?? 1800,
  };
  return ApiProxy.request(
    backendUrl(s, `/api/v1/profiles/${encodeURIComponent(name)}/start`),
    {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(body),
    }
  );
}

/** Stops a browser profile, optionally forcing stop while clients are active. */
export async function stopProfile(
  s: Settings,
  name: string,
  opts: StopProfileOptions = {}
): Promise<unknown> {
  const body: Record<string, unknown> = {};
  if (opts.force !== undefined) body.force = opts.force;
  if (opts.reason) body.reason = opts.reason;
  return ApiProxy.request(
    backendUrl(s, `/api/v1/profiles/${encodeURIComponent(name)}/stop`),
    {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(body),
    }
  );
}

/** Releases a specific client lease held on a profile. */
export async function releaseLease(s: Settings, name: string, holder: string): Promise<unknown> {
  return ApiProxy.request(
    backendUrl(
      s,
      `/api/v1/profiles/${encodeURIComponent(name)}/lease/${encodeURIComponent(holder)}`
    ),
    {
      method: 'DELETE',
    }
  );
}

/** Clears a human-attention prompt on a profile. */
export async function clearAttention(s: Settings, name: string): Promise<unknown> {
  return ApiProxy.request(
    backendUrl(s, `/api/v1/profiles/${encodeURIComponent(name)}/attention`),
    {
      method: 'DELETE',
    }
  );
}

export interface ProfilesResult {
  data: ProfilesResponse | null;
  loading: boolean;
  error: string | null;
  lastUpdatedAt: number | null;
  refresh: () => void;
}

/**
 * Polls the launcher backend through the Kubernetes API service proxy. The wait for the next poll starts
 * when the last one is over, so polls never overlap. A refresh drops the answer of a request that still runs.
 */
export function useProfiles(s: Settings, pollIntervalMs?: number): ProfilesResult {
  const [res, setRes] = React.useState<Omit<ProfilesResult, 'refresh'>>({
    data: null,
    loading: true,
    error: null,
    lastUpdatedAt: null,
  });
  const [tick, setTick] = React.useState(0);
  const effectiveInterval = pollIntervalMs ?? s.refreshSeconds * 1000;

  React.useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const parsed = await fetchProfiles(s);
        if (alive) {
          setRes({
            data: parsed,
            loading: false,
            error: null,
            lastUpdatedAt: Date.now(),
          });
        }
      } catch (e: unknown) {
        if (alive) {
          setRes(r => ({
            ...r,
            loading: false,
            error: describeError(e),
          }));
        }
      }
      if (alive) timer = setTimeout(load, effectiveInterval);
    };
    load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [s.namespace, s.service, s.port, effectiveInterval, tick]);

  const refresh = React.useCallback(() => setTick(n => n + 1), []);
  return { ...res, refresh };
}
