import { beforeEach, describe, expect, it, vi } from 'vitest';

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
