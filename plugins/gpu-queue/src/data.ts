import { ApiProxy, ConfigStore } from '@kinvolk/headlamp-plugin/lib';
import React from 'react';
import {
  buildGpuQueueSnapshot,
  CONFIG_KEY,
  GpuQueueSnapshot,
  RawObject,
  resolveSettings,
  Settings,
} from './model';

export const configStore = new ConfigStore<Partial<Settings>>(CONFIG_KEY);

let defaultsPromise: Promise<Partial<Settings>> | null = null;

/** Deployment-supplied defaults: an optional defaults.json served next to main.js. */
function loadDefaults(): Promise<Partial<Settings>> {
  if (!defaultsPromise) {
    defaultsPromise = fetch(`/plugins/${CONFIG_KEY}/defaults.json`)
      .then(r => (r.ok ? r.json() : {}))
      .then(j => (j && typeof j === 'object' ? (j as Partial<Settings>) : {}))
      .catch(() => ({}));
  }
  return defaultsPromise;
}

/** Browser-local overrides layered over deployment defaults and built-ins. */
export function useSettings(): Settings {
  const stored = configStore.useConfig()() as Partial<Settings> | undefined;
  const [defaults, setDefaults] = React.useState<Partial<Settings>>({});
  React.useEffect(() => {
    let alive = true;
    loadDefaults().then(d => {
      if (alive) setDefaults(d);
    });
    return () => {
      alive = false;
    };
  }, []);
  return React.useMemo(() => resolveSettings(stored, defaults), [stored, defaults]);
}

export function agentSessionsPath(s: Settings, namespace?: string): string {
  const ns = encodeURIComponent(namespace || s.sessionNamespace);
  return `/apis/${encodeURIComponent(s.sessionGroup)}/${encodeURIComponent(
    s.sessionVersion
  )}/namespaces/${ns}/agentsessions`;
}

export function describeApiError(err: unknown): string {
  if (!err) return 'Unknown error';
  if (typeof err === 'string') return err;
  const e = err as any;
  if (typeof e.message === 'string' && e.message) return e.message;
  if (typeof e.status === 'number') return `HTTP ${e.status}`;
  return String(err);
}

function isNotFound(err: unknown): boolean {
  const e = err as any;
  return e?.status === 404 || e?.statusCode === 404 || /\b404\b/.test(String(e?.message || ''));
}

export interface GpuQueueData {
  snapshot: GpuQueueSnapshot;
  loading: boolean;
  error: string | null;
  sessionsAbsent: boolean;
  sessionsError: string | null;
  lastUpdatedMs: number | null;
  refresh: () => void;
}

interface RawFetchState {
  nodes: RawObject[];
  pods: RawObject[];
  sessions: RawObject[];
  loading: boolean;
  error: string | null;
  sessionsAbsent: boolean;
  sessionsError: string | null;
  lastUpdatedMs: number | null;
}

/**
 * Polls Nodes, Pods and AgentSessions through Headlamp's Kubernetes API proxy. The wait for the
 * next poll starts when the last one is over, so polls never overlap.
 */
export function useGpuQueueData(settings: Settings): GpuQueueData {
  const [raw, setRaw] = React.useState<RawFetchState>({
    nodes: [],
    pods: [],
    sessions: [],
    loading: true,
    error: null,
    sessionsAbsent: false,
    sessionsError: null,
    lastUpdatedMs: null,
  });
  const [tick, setTick] = React.useState(0);

  React.useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      const [nodesRes, podsRes, sessionsRes] = await Promise.allSettled([
        ApiProxy.request('/api/v1/nodes', { method: 'GET' }),
        ApiProxy.request('/api/v1/pods', { method: 'GET' }),
        ApiProxy.request(agentSessionsPath(settings), { method: 'GET' }),
      ]);
      if (!alive) return;

      const errors: string[] = [];
      let nodes: RawObject[] = [];
      if (nodesRes.status === 'fulfilled') {
        nodes = Array.isArray(nodesRes.value?.items) ? nodesRes.value.items : [];
      } else {
        errors.push(`Nodes: ${describeApiError(nodesRes.reason)}`);
      }

      let pods: RawObject[] = [];
      if (podsRes.status === 'fulfilled') {
        pods = Array.isArray(podsRes.value?.items) ? podsRes.value.items : [];
      } else {
        errors.push(`Pods: ${describeApiError(podsRes.reason)}`);
      }

      let sessions: RawObject[] = [];
      let sessionsAbsent = false;
      let sessionsError: string | null = null;
      if (sessionsRes.status === 'fulfilled') {
        sessions = Array.isArray(sessionsRes.value?.items) ? sessionsRes.value.items : [];
      } else if (isNotFound(sessionsRes.reason)) {
        sessionsAbsent = true;
      } else {
        sessionsError = describeApiError(sessionsRes.reason);
      }

      setRaw(prev => ({
        nodes: nodesRes.status === 'fulfilled' ? nodes : prev.nodes,
        pods: podsRes.status === 'fulfilled' ? pods : prev.pods,
        sessions: sessionsRes.status === 'fulfilled' ? sessions : sessionsAbsent ? [] : prev.sessions,
        loading: false,
        error: errors.length > 0 ? errors.join('; ') : null,
        sessionsAbsent,
        sessionsError,
        lastUpdatedMs: Date.now(),
      }));
      if (alive) timer = setTimeout(load, settings.refreshSeconds * 1000);
    };

    load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [
    settings.sessionGroup,
    settings.sessionVersion,
    settings.sessionNamespace,
    settings.refreshSeconds,
    tick,
  ]);

  const refresh = React.useCallback(() => setTick(n => n + 1), []);

  const snapshot = React.useMemo(
    () =>
      buildGpuQueueSnapshot(
        raw.nodes,
        raw.pods,
        raw.sessions,
        settings,
        raw.lastUpdatedMs ?? Date.now()
      ),
    [raw.nodes, raw.pods, raw.sessions, raw.lastUpdatedMs, settings]
  );

  return {
    snapshot,
    loading: raw.loading,
    error: raw.error,
    sessionsAbsent: raw.sessionsAbsent,
    sessionsError: raw.sessionsError,
    lastUpdatedMs: raw.lastUpdatedMs,
    refresh,
  };
}

/** Delete an AgentSession to cancel a queued or running GPU session. */
export function cancelAgentSession(
  settings: Settings,
  name: string,
  namespace?: string
): Promise<unknown> {
  return ApiProxy.request(`${agentSessionsPath(settings, namespace)}/${encodeURIComponent(name)}`, {
    method: 'DELETE',
  });
}

/** Delete a yieldable GPU pod so Kubernetes can reschedule it after higher-priority work finishes. */
export function yieldPod(namespace: string, name: string): Promise<unknown> {
  return ApiProxy.request(
    `/api/v1/namespaces/${encodeURIComponent(namespace)}/pods/${encodeURIComponent(name)}`,
    { method: 'DELETE' }
  );
}
