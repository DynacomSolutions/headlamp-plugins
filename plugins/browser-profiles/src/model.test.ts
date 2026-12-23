import { describe, expect, it } from 'vitest';
import {
  backendUrl,
  BrowserProfile,
  buildVncIframeUrl,
  DEFAULT_SETTINGS,
  filterProfiles,
  formatAttentionKind,
  formatCountdown,
  formatCpu,
  formatMemory,
  formatRelativeTime,
  formatStatusLabel,
  formatVpnStatusLabel,
  needsHumanAttention,
  parseProfilesResponse,
  proxyBaseUrl,
  resolveSettings,
} from './model';

describe('settings and URLs', () => {
  it('resolves stored overrides over deployment defaults and built-ins', () => {
    const resolved = resolveSettings(
      { service: 'custom-launcher', refreshSeconds: 500 },
      { namespace: 'browsers', port: '9090', refreshSeconds: 15, vncQuery: '?autoconnect=true' }
    );
    expect(resolved).toEqual({
      namespace: 'browsers',
      service: 'custom-launcher',
      port: '9090',
      refreshSeconds: 300,
      vncQuery: 'autoconnect=true',
    });
  });

  it('clamps refreshSeconds below minimum to 2 and falls back on NaN', () => {
    expect(resolveSettings({ refreshSeconds: 0 }, undefined).refreshSeconds).toBe(2);
    expect(resolveSettings({ refreshSeconds: Number.NaN }, undefined).refreshSeconds).toBe(
      DEFAULT_SETTINGS.refreshSeconds
    );
  });

  it('builds Kubernetes service proxy base and API URLs', () => {
    expect(proxyBaseUrl(DEFAULT_SETTINGS)).toBe(
      '/api/v1/namespaces/chrome-mcp/services/http:chrome-mcp-launcher:8080/proxy'
    );
    expect(backendUrl(DEFAULT_SETTINGS, '/api/v1/profiles')).toBe(
      '/api/v1/namespaces/chrome-mcp/services/http:chrome-mcp-launcher:8080/proxy/api/v1/profiles'
    );
    expect(backendUrl(DEFAULT_SETTINGS, 'api/v1/profiles')).toBe(
      '/api/v1/namespaces/chrome-mcp/services/http:chrome-mcp-launcher:8080/proxy/api/v1/profiles'
    );
  });
});

describe('buildVncIframeUrl', () => {
  const baseProfile: BrowserProfile = {
    name: 'research',
    deployment: 'chrome-research',
    namespace: 'chrome-mcp',
    profileType: 'chromium',
    networkMode: 'vpn',
    status: 'running',
    desiredReplicas: 1,
    readyReplicas: 1,
    cpuMillicores: 250,
    memoryBytes: 512 * 1024 * 1024,
    activeClients: [],
    lastUsedAt: null,
    idleTimeoutSeconds: 1800,
    idleShutdownAt: null,
    vncUrl: 'https://vnc.example.com/research/vnc.html',
    vncProxyPath: '/vnc/research/vnc.html',
    attention: null,
    managed: true,
  };

  it('prefers vncProxyPath through the Kubernetes service proxy with vncQuery', () => {
    expect(buildVncIframeUrl(DEFAULT_SETTINGS, baseProfile)).toBe(
      '/api/v1/namespaces/chrome-mcp/services/http:chrome-mcp-launcher:8080/proxy/vnc/research/vnc.html?autoconnect=true&resize=scale'
    );
  });

  it('appends vncQuery with & when vncProxyPath already contains a query string', () => {
    const profile = { ...baseProfile, vncProxyPath: '/vnc/research/vnc.html?path=websockify' };
    expect(buildVncIframeUrl(DEFAULT_SETTINGS, profile)).toBe(
      '/api/v1/namespaces/chrome-mcp/services/http:chrome-mcp-launcher:8080/proxy/vnc/research/vnc.html?path=websockify&autoconnect=true&resize=scale'
    );
  });

  it('falls back to vncUrl when vncProxyPath is absent', () => {
    const profile = { ...baseProfile, vncProxyPath: null };
    expect(buildVncIframeUrl(DEFAULT_SETTINGS, profile)).toBe(
      'https://vnc.example.com/research/vnc.html'
    );
  });

  it.each([
    'javascript:alert(1)',
    ' JavaScript:alert(1)',
    'java\nscript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'blob:https://example.com/0f1e',
    'file:///etc/hostname',
    'vnc.example.com/research',
    '//vnc.example.com/research',
  ])('refuses a vncUrl that is not an absolute http or https URL: %j', vncUrl => {
    const profile = { ...baseProfile, vncProxyPath: null, vncUrl };
    expect(buildVncIframeUrl(DEFAULT_SETTINGS, profile)).toBeNull();
  });

  it('accepts an http vncUrl', () => {
    const profile = { ...baseProfile, vncProxyPath: null, vncUrl: 'http://vnc.example.com/?a=1#b' };
    expect(buildVncIframeUrl(DEFAULT_SETTINGS, profile)).toBe('http://vnc.example.com/?a=1#b');
  });

  it('returns null when both vncProxyPath and vncUrl are absent', () => {
    const profile = { ...baseProfile, vncProxyPath: null, vncUrl: null };
    expect(buildVncIframeUrl(DEFAULT_SETTINGS, profile)).toBeNull();
  });
});

describe('parseProfilesResponse and filtering', () => {
  const rawPayload = {
    generatedAt: '2026-12-10T02:00:00Z',
    launcherVersion: '1.4.0',
    vpnExits: [
      {
        id: 'uk-shared',
        label: 'UK Shared',
        status: 'connected',
        publicIp: '203.0.113.10',
        country: 'GB',
        city: 'London',
        dedicated: false,
        routedDomains: ['example.com', 'portal.example.com'],
      },
      {
        id: 'direct',
        label: 'Direct',
        status: 'direct',
        routedDomains: [],
      },
    ],
    profiles: [
      {
        name: 'shopping',
        deployment: 'chrome-shopping',
        namespace: 'chrome-mcp',
        profileType: 'chromium',
        networkMode: 'vpn',
        status: 'running',
        desiredReplicas: 1,
        readyReplicas: 1,
        podName: 'chrome-shopping-abc',
        nodeName: 'worker-1',
        podPhase: 'Running',
        cpuMillicores: 450,
        memoryBytes: 1024 * 1024 * 1024,
        activeClients: [
          {
            holder: 'agent-1',
            clientType: 'mcp',
            reason: 'Checkout check',
            acquiredAt: '2026-12-10T01:50:00Z',
            expiresAt: '2026-12-10T02:20:00Z',
          },
        ],
        lastUsedAt: '2026-12-10T01:59:00Z',
        idleTimeoutSeconds: 1800,
        idleShutdownAt: '2026-12-10T02:30:00Z',
        vncUrl: 'https://vnc.example.com/shopping',
        vncProxyPath: '/vnc/shopping/vnc.html',
        vpnExit: 'uk-shared',
        vpnStatus: 'connected',
        vpnCountry: 'GB',
        vpnPublicIp: '203.0.113.10',
        vpnRoutedDomains: ['example.com', 'portal.example.com'],
        attention: {
          kind: 'captcha',
          reason: 'Image challenge required',
          url: 'https://portal.example.com/login',
          reportedBy: 'agent-1',
          solverState: 'needs_human',
          since: '2026-12-10T01:58:00Z',
        },
        managed: true,
      },
      {
        name: 'docs',
        deployment: 'chrome-docs',
        namespace: 'chrome-mcp',
        profileType: 'chromium',
        networkMode: 'direct',
        status: 'idle',
        desiredReplicas: 0,
        readyReplicas: 0,
        cpuMillicores: 0,
        memoryBytes: 0,
        activeClients: [],
        lastUsedAt: null,
        idleTimeoutSeconds: 900,
        idleShutdownAt: null,
        vncUrl: null,
        attention: null,
        managed: true,
      },
    ],
  };

  it('parses response and computes fallback summary when omitted', () => {
    const parsed = parseProfilesResponse(rawPayload);
    expect(parsed.launcherVersion).toBe('1.4.0');
    expect(parsed.vpnExits).toHaveLength(2);
    expect(parsed.profiles).toHaveLength(2);
    expect(parsed.summary).toEqual({
      total: 2,
      running: 1,
      starting: 0,
      idle: 1,
      needsHuman: 1,
      totalCpuMillicores: 450,
      totalMemoryBytes: 1024 * 1024 * 1024,
      totalActiveLeases: 1,
    });
    expect(needsHumanAttention(parsed.profiles[0])).toBe(true);
    expect(needsHumanAttention(parsed.profiles[1])).toBe(false);
  });

  it('filters profiles by status chip and search query across clients, VPN exits and domains', () => {
    const { profiles } = parseProfilesResponse(rawPayload);
    expect(filterProfiles(profiles, 'running', '').map(p => p.name)).toEqual(['shopping']);
    expect(filterProfiles(profiles, 'idle', '').map(p => p.name)).toEqual(['docs']);
    expect(filterProfiles(profiles, 'needs_attention', '').map(p => p.name)).toEqual(['shopping']);
    expect(filterProfiles(profiles, 'all', 'uk-shared').map(p => p.name)).toEqual(['shopping']);
    expect(filterProfiles(profiles, 'all', 'portal.example.com').map(p => p.name)).toEqual([
      'shopping',
    ]);
    expect(filterProfiles(profiles, 'all', 'agent-1').map(p => p.name)).toEqual(['shopping']);
    expect(filterProfiles(profiles, 'all', 'nonexistent')).toEqual([]);
  });
});

describe('formatters', () => {
  it('formats CPU, memory, relative times, countdowns and labels', () => {
    expect(formatCpu(0)).toBe('0m');
    expect(formatCpu(350)).toBe('350m');
    expect(formatCpu(1500)).toBe('1.50 cores');

    expect(formatMemory(0)).toBe('0 B');
    expect(formatMemory(512 * 1024 * 1024)).toBe('512 MiB');
    expect(formatMemory(1.5 * 1024 * 1024 * 1024)).toBe('1.5 GiB');

    const now = Date.parse('2026-12-10T02:00:00Z');
    expect(formatRelativeTime(null, now)).toBe('Never');
    expect(formatRelativeTime('2026-12-10T01:59:58Z', now)).toBe('just now');
    expect(formatRelativeTime('2026-12-10T01:59:30Z', now)).toBe('30s ago');
    expect(formatRelativeTime('2026-12-10T01:55:00Z', now)).toBe('5m ago');

    expect(formatCountdown(null, now)).toBe('-');
    expect(formatCountdown('2026-12-10T01:59:00Z', now)).toBe('expired');
    expect(formatCountdown('2026-12-10T02:00:45Z', now)).toBe('45s');
    expect(formatCountdown('2026-12-10T02:05:09Z', now)).toBe('5m 09s');

    expect(formatStatusLabel('running')).toBe('Running');
    expect(formatAttentionKind('captcha')).toBe('CAPTCHA');
    expect(formatAttentionKind('login_wall')).toBe('Login Wall');
    expect(formatVpnStatusLabel('connected')).toBe('Connected');
    expect(formatVpnStatusLabel('degraded')).toBe('Degraded');
  });
});
