import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockRequest = vi.fn();

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: {
    request: (...args: unknown[]) => mockRequest(...args),
  },
  ConfigStore: class {
    useConfig() {
      return () => ({});
    }
  },
}));

import {
  clearAttention,
  describeError,
  fetchProfiles,
  releaseLease,
  startProfile,
  stopProfile,
  useProfiles,
} from './data';
import { DEFAULT_SETTINGS } from './model';

describe('API client', () => {
  beforeEach(() => {
    mockRequest.mockReset();
  });

  it('fetches profiles from the Kubernetes service proxy', async () => {
    mockRequest.mockResolvedValueOnce({
      generatedAt: '2026-12-10T02:00:00Z',
      launcherVersion: '1.0.0',
      profiles: [],
      vpnExits: [],
    });

    const result = await fetchProfiles(DEFAULT_SETTINGS);
    expect(mockRequest).toHaveBeenCalledWith(
      '/api/v1/namespaces/chrome-mcp/services/http:chrome-mcp-launcher:8080/proxy/api/v1/profiles'
    );
    expect(result.launcherVersion).toBe('1.0.0');
  });

  it('starts a profile with default or custom lease options', async () => {
    mockRequest.mockResolvedValueOnce({ ok: true });
    await startProfile(DEFAULT_SETTINGS, 'my-profile', {
      client: 'headlamp-vnc',
      clientType: 'vnc-viewer',
      reason: 'Open VNC',
      ttlSeconds: 1800,
    });

    expect(mockRequest).toHaveBeenCalledWith(
      '/api/v1/namespaces/chrome-mcp/services/http:chrome-mcp-launcher:8080/proxy/api/v1/profiles/my-profile/start',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client: 'headlamp-vnc',
          clientType: 'vnc-viewer',
          reason: 'Open VNC',
          ttlSeconds: 1800,
        }),
      }
    );
  });

  it('stops a profile with force flag and reason', async () => {
    mockRequest.mockResolvedValueOnce({ ok: true });
    await stopProfile(DEFAULT_SETTINGS, 'my-profile', {
      force: true,
      reason: 'Operator stop',
    });

    expect(mockRequest).toHaveBeenCalledWith(
      '/api/v1/namespaces/chrome-mcp/services/http:chrome-mcp-launcher:8080/proxy/api/v1/profiles/my-profile/stop',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: true, reason: 'Operator stop' }),
      }
    );
  });

  it('releases a lease and clears attention via DELETE', async () => {
    mockRequest.mockResolvedValue({ ok: true });
    await releaseLease(DEFAULT_SETTINGS, 'my-profile', 'headlamp-vnc');
    expect(mockRequest).toHaveBeenCalledWith(
      '/api/v1/namespaces/chrome-mcp/services/http:chrome-mcp-launcher:8080/proxy/api/v1/profiles/my-profile/lease/headlamp-vnc',
      { method: 'DELETE' }
    );

    await clearAttention(DEFAULT_SETTINGS, 'my-profile');
    expect(mockRequest).toHaveBeenCalledWith(
      '/api/v1/namespaces/chrome-mcp/services/http:chrome-mcp-launcher:8080/proxy/api/v1/profiles/my-profile/attention',
      { method: 'DELETE' }
    );
  });

  it('describes 403 proxy errors clearly', () => {
    expect(describeError({ status: 403, message: 'Forbidden: services/proxy denied' })).toContain(
      'service proxy'
    );
    expect(describeError({ message: 'Bad Request - profile already running' })).toBe(
      'profile already running'
    );
  });
});

describe('useProfiles', () => {
  /** One entry for each request, in order. The test answers them by hand. */
  let answers: { resolve: (version: string) => void; reject: (e: Error) => void }[];
  const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  beforeEach(() => {
    vi.useFakeTimers();
    answers = [];
    mockRequest.mockReset().mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          answers.push({ resolve: v => resolve({ launcherVersion: v, profiles: [] }), reject });
        })
    );
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('starts the next poll only after the last one is over, also after an error', async () => {
    const { result, unmount } = renderHook(() => useProfiles(DEFAULT_SETTINGS));
    await advance(60_000);
    expect(answers).toHaveLength(1);

    answers[0].resolve('1');
    await advance(9_999);
    expect(result.current.data?.launcherVersion).toBe('1');
    expect(answers).toHaveLength(1);
    await advance(1);
    expect(answers).toHaveLength(2);

    answers[1].reject(new Error('launcher is away'));
    await advance(10_000);
    expect(result.current.error).toBe('launcher is away');
    expect(result.current.data?.launcherVersion).toBe('1');
    expect(answers).toHaveLength(3);

    answers[2].resolve('2');
    await advance(0);
    unmount();
    await advance(60_000);
    expect(answers).toHaveLength(3);
  });

  it('drops the answer of a request that a refresh replaced', async () => {
    const { result } = renderHook(() => useProfiles(DEFAULT_SETTINGS));
    act(() => result.current.refresh());
    expect(answers).toHaveLength(2);
    answers[0].resolve('old');
    await advance(0);
    expect(result.current.data).toBeNull();

    answers[1].resolve('new');
    await advance(0);
    expect(result.current.data?.launcherVersion).toBe('new');
    // Only the newest request starts a timer.
    await advance(10_000);
    expect(answers).toHaveLength(3);
  });
});
