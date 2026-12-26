import { ApiProxy, ConfigStore } from '@kinvolk/headlamp-plugin/lib';
import React from 'react';
import {
  ChatDetail,
  chatIncidentIds,
  ChatSummary,
  cleanErrorText,
  ModelList,
  parseChat,
  parseChats,
  parseModels,
} from './chat-model';
import { fetchAllDiagnoses } from './data';
import { GroupChatRequest } from './groupChat';
import { backendUrl, DiagnosisSummary, Settings } from './model';

/**
 * Sent on a chat create request that names a model, and only then. It tells the agent that a person picked the
 * model, so the agent pins the chat to it, also when it is the default. A request without it may come from an
 * older bundle that sent the shown default, and the agent then treats a default as no pick.
 */
export const MODEL_PICK_HEADER = 'x-incidents-model-pick';

const json = (method: string, body?: unknown, extra: Record<string, string> = {}) => ({
  method,
  headers: { 'Content-Type': 'application/json', ...extra },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

/* ---------- Calls ---------- */

/** `body.model` is set only when the user picked a model. The default model is never sent. */
export async function createChat(
  s: Settings,
  body: {
    model?: string;
    /** The identity (route) of the picked model. Sent with a pick only. */
    identity?: string;
    diagnosisId?: string;
    diagnosisIds?: string[];
  } & Partial<GroupChatRequest>
): Promise<string> {
  const res = await ApiProxy.request(
    backendUrl(s, '/api/chats'),
    json('POST', body, body.model ? { [MODEL_PICK_HEADER]: '1' } : {})
  );
  const id = res && typeof res.id === 'string' ? res.id : '';
  if (!id) throw new Error('The agent did not return a chat id.');
  return id;
}

/**
 * Starts one chat about several incidents. One incident goes out as `diagnosisId`, which every
 * agent version knows. Two or more go out as `diagnosisIds`, which the agent links to one thread.
 */
export function createIncidentsChat(s: Settings, ids: string[], model?: string): Promise<string> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return Promise.reject(new Error('Select at least one incident.'));
  return createChat(s, {
    ...(model ? { model } : {}),
    ...(unique.length === 1 ? { diagnosisId: unique[0] } : { diagnosisIds: unique }),
  });
}

/**
 * Starts one chat about a group of incidents: the multi-incident request with the group name, and the
 * older incidents of a large group as `summaryIds` (see groupChat.ts for the rule).
 */
export function createGroupChat(
  s: Settings,
  req: GroupChatRequest,
  model?: string
): Promise<string> {
  if (req.diagnosisIds.length === 0) return Promise.reject(new Error('The group has no incident.'));
  return createChat(s, { ...(model ? { model } : {}), ...req });
}

export async function sendMessage(
  s: Settings,
  chatId: string,
  text: string,
  model?: string,
  /** The id of this device's push subscription: the agent may push the answer to it. */
  push?: string,
  /** The identity (route) of the picked model: the agent answers from that identity, or refuses. */
  identity?: string
): Promise<void> {
  await ApiProxy.request(
    backendUrl(s, `/api/chats/${encodeURIComponent(chatId)}/messages`),
    json('POST', {
      text,
      ...(model ? { model } : {}),
      ...(model && identity ? { identity } : {}),
      ...(push ? { push } : {}),
    })
  );
}

export async function cancelChat(s: Settings, chatId: string): Promise<void> {
  await ApiProxy.request(
    backendUrl(s, `/api/chats/${encodeURIComponent(chatId)}/cancel`),
    json('POST', {})
  );
}

export async function deleteChat(s: Settings, chatId: string): Promise<void> {
  await ApiProxy.request(backendUrl(s, `/api/chats/${encodeURIComponent(chatId)}`), json('DELETE'));
}

/* ---------- Hooks ---------- */

export interface Loaded<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  /** HTTP status code of the last failed request, when available. */
  status?: number;
  /** Fetches again now and restarts the polling timer. */
  refresh: () => void;
}

/**
 * Polls a service-proxy path. `intervalMs` may depend on the last data (0 stops polling).
 * A change of `url` resets the state; `refresh()` does not.
 */
export function useLoaded<T>(
  url: string,
  parse: (json: unknown) => T,
  intervalMs: (data: T | null) => number,
  request: (url: string) => Promise<unknown> = ApiProxy.request
): Loaded<T> {
  const [state, setState] = React.useState<Omit<Loaded<T>, 'refresh'>>({
    data: null,
    loading: true,
    error: null,
  });
  const [nonce, setNonce] = React.useState(0);
  const [seenUrl, setSeenUrl] = React.useState(url);
  if (seenUrl !== url) {
    setSeenUrl(url);
    setState({ data: null, loading: true, error: null, status: undefined });
  }
  const dataRef = React.useRef<T | null>(null);
  React.useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const data = parse(await request(url));
        dataRef.current = data;
        if (alive) setState({ data, loading: false, error: null, status: undefined });
      } catch (e: any) {
        const status = typeof e?.status === 'number' ? e.status : undefined;
        if (alive) setState(s => ({ ...s, loading: false, error: cleanErrorText(e), status }));
      }
      const wait = intervalMs(dataRef.current);
      if (alive && wait > 0) timer = setTimeout(load, wait);
    };
    dataRef.current = null;
    if (!url) {
      setState({ data: null, loading: false, error: null, status: undefined });
      return undefined;
    }
    load();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, nonce]);
  const refresh = React.useCallback(() => setNonce(n => n + 1), []);
  return { ...state, refresh };
}

export function useModels(s: Settings): Loaded<ModelList> {
  return useLoaded(backendUrl(s, '/api/models'), parseModels, () => 0);
}

export function useChats(s: Settings): Loaded<ChatSummary[]> {
  return useLoaded(backendUrl(s, '/api/chats?limit=50'), parseChats, () => 5000);
}

/**
 * The chats linked to one incident, newest first. An older agent ignores the `diagnosisId` filter,
 * so the list is filtered here too. An empty id loads nothing.
 */
export function useIncidentChats(s: Settings, diagnosisId: string): Loaded<ChatSummary[]> {
  const url = diagnosisId
    ? backendUrl(s, `/api/chats?limit=200&diagnosisId=${encodeURIComponent(diagnosisId)}`)
    : '';
  const parse = React.useCallback(
    (json: unknown) => parseChats(json).filter(c => chatIncidentIds(c).includes(diagnosisId)),
    [diagnosisId]
  );
  return useLoaded(url, parse, () => 15000);
}

/**
 * The incidents behind a list of ids, by id: the alert name and severity of each. One read, no
 * polling. An id that no diagnosis has stays out of the map, and the caller shows the id instead.
 */
export function useIncidentNames(s: Settings, ids: string[]): Map<string, DiagnosisSummary> {
  const key = ids.join(',');
  const [names, setNames] = React.useState<Map<string, DiagnosisSummary>>(new Map());
  React.useEffect(() => {
    if (!key) {
      setNames(new Map());
      return undefined;
    }
    let alive = true;
    const wanted = new Set(key.split(','));
    fetchAllDiagnoses(s)
      .then(rows => {
        if (alive) setNames(new Map(rows.filter(d => wanted.has(d.id)).map(d => [d.id, d])));
      })
      .catch(() => {
        // The ids stay as the names. The chat itself works without the names.
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, s.namespace, s.serviceName, s.servicePort]);
  return names;
}

/** One chat; polls every second while a turn runs. An empty id loads nothing. */
export function useChat(s: Settings, id: string | undefined): Loaded<ChatDetail> {
  const url = id ? backendUrl(s, `/api/chats/${encodeURIComponent(id)}`) : '';
  return useLoaded(url, parseChat, d => (d && d.running ? 1000 : 0));
}

/* ---------- Favourites ---------- */

export const favouritesStore = new ConfigStore<{ favourites?: string[] }>('incidents-chat');

export function useFavourites(): [string[], (id: string) => void] {
  const stored = favouritesStore.useConfig()() as { favourites?: string[] } | undefined;
  const favourites = React.useMemo(
    () =>
      Array.isArray(stored?.favourites)
        ? stored!.favourites!.filter(f => typeof f === 'string')
        : [],
    [stored]
  );
  const toggle = React.useCallback(
    (id: string) => {
      const next = favourites.includes(id) ? favourites.filter(f => f !== id) : [...favourites, id];
      favouritesStore.set({ favourites: next });
    },
    [favourites]
  );
  return [favourites, toggle];
}
