import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import { Loaded, useLoaded } from './chat-data';
import {
  isLiveLaunch,
  LaunchConfig,
  LaunchDetail,
  LaunchSummary,
  parseLaunch,
  parseLaunchConfig,
  parseLaunches,
} from './launch-model';
import { backendUrl, Settings } from './model';
import { STORAGE_SERVICE_PORT } from './storage/storage-data';

const json = (method: string, body?: unknown) => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

export interface LaunchRequestBody {
  purpose: string;
  diagnosisId?: string;
  chatId?: string;
  /** Index into the fixes of the diagnosis. The server reads the fix and builds the brief. */
  fix?: number;
  projectKey?: string;
}

const id = (value: string) => encodeURIComponent(value);

/* ---------- Calls ---------- */

/**
 * A call that creates, approves, rejects or messages a launch. The agent accepts it only with a login, and
 * kube-apiserver removes the login from a proxied request. So it goes to the `session` Service port, the only port
 * where the agent trusts the Headlamp session, as the storage calls do. Reads and the preview keep the configured port.
 */
async function write(s: Settings, path: string, body: unknown): Promise<unknown> {
  try {
    return await ApiProxy.request(
      backendUrl({ ...s, servicePort: STORAGE_SERVICE_PORT }, path),
      json('POST', body),
      // A 401 comes from the agent, not from the cluster, so it does not end the Headlamp login.
      false
    );
  } catch (error) {
    const status = (error as { status?: number })?.status;
    const message = error instanceof Error ? error.message : String(error ?? '');
    if (status === 401)
      throw new Error(
        "The agent did not accept this Headlamp session. Reload the page. If this stays, check the agent's STORAGE_SESSION_PROXY_CIDRS and STORAGE_SESSION_PORT."
      );
    if (status === 403) {
      if (/origin not allowed/i.test(message))
        throw new Error(
          'This page origin is not allowed to run agents. Add this Headlamp origin to ALLOWED_ORIGINS.'
        );
      throw new Error('You need permission to run agents.');
    }
    throw error;
  }
}

export async function requestLaunch(s: Settings, body: LaunchRequestBody): Promise<LaunchDetail> {
  return parseLaunch(await write(s, '/api/launches', body));
}

export async function previewBrief(s: Settings, body: LaunchRequestBody): Promise<string> {
  const res = await ApiProxy.request(backendUrl(s, '/api/launches/preview'), json('POST', body));
  return res && typeof res.brief === 'string' ? res.brief : '';
}

export async function approveLaunch(s: Settings, launchId: string): Promise<LaunchDetail> {
  return parseLaunch(await write(s, `/api/launches/${id(launchId)}/approve`, {}));
}

export async function rejectLaunch(s: Settings, launchId: string): Promise<LaunchDetail> {
  return parseLaunch(await write(s, `/api/launches/${id(launchId)}/reject`, {}));
}

export async function sendLaunchMessage(
  s: Settings,
  launchId: string,
  text: string
): Promise<void> {
  await write(s, `/api/launches/${id(launchId)}/messages`, { text });
}

/* ---------- Hooks ---------- */

/** Whether launching is on, the project keys and the thread link pattern. Read once. */
export function useLaunchConfig(s: Settings): Loaded<LaunchConfig> {
  return useLoaded(backendUrl(s, '/api/launches/config'), parseLaunchConfig, () => 0);
}

export function useLaunches(s: Settings): Loaded<LaunchSummary[]> {
  return useLoaded(backendUrl(s, '/api/launches?limit=100'), parseLaunches, () => 5000);
}

/** One launch. Polls every 1.5 s while the launch is live. A change of state by the operator calls `refresh`. */
export function useLaunch(s: Settings, launchId: string): Loaded<LaunchDetail> {
  return useLoaded(backendUrl(s, `/api/launches/${id(launchId)}`), parseLaunch, d =>
    d && !isLiveLaunch(d.status) ? 0 : 1500
  );
}
