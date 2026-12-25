import '@testing-library/jest-dom/vitest';
import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, parseProfilesResponse } from './model';
import { BrowserProfilesPage, BrowserProfilesView } from './pages';

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: vi.fn() },
  ConfigStore: class {
    useConfig() {
      return () => ({});
    }
  },
}));

vi.mock('@kinvolk/headlamp-plugin/lib/CommonComponents', () => ({
  SectionBox: ({ title, children }: { title: string; children: React.ReactNode }) => (
    <section aria-label={title}>
      <h2>{title}</h2>
      {children}
    </section>
  ),
}));

const NOW = Date.parse('2026-12-10T02:00:00Z');

const FIXTURE = parseProfilesResponse({
  generatedAt: '2026-12-10T02:00:00Z',
  launcherVersion: '2.1.0',
  vpnExits: [
    {
      id: 'uk-shared',
      label: 'UK Shared',
      status: 'connected',
      publicIp: '203.0.113.10',
      country: 'GB',
      city: 'London',
      dedicated: false,
      routedDomains: ['example.com', 'shop.example.com'],
    },
    {
      id: 'us-dedicated',
      label: 'US Dedicated',
      status: 'degraded',
      publicIp: '203.0.113.20',
      country: 'US',
      city: 'New York',
      dedicated: true,
      routedDomains: ['portal.example.com'],
    },
  ],
  profiles: [
    {
      name: 'checkout',
      deployment: 'chrome-checkout',
      namespace: 'chrome-mcp',
      profileType: 'chromium',
      networkMode: 'vpn',
      status: 'running',
      desiredReplicas: 1,
      readyReplicas: 1,
      podName: 'chrome-checkout-0',
      nodeName: 'worker-1',
      podPhase: 'Running',
      cpuMillicores: 600,
      memoryBytes: 1024 * 1024 * 1024,
      activeClients: [
        {
          holder: 'agent-1',
          clientType: 'mcp',
          reason: 'Verify checkout',
          acquiredAt: '2026-12-10T01:55:00Z',
          expiresAt: '2026-12-10T02:25:00Z',
        },
      ],
      lastUsedAt: '2026-12-10T01:59:30Z',
      idleTimeoutSeconds: 1800,
      idleShutdownAt: '2026-12-10T02:30:00Z',
      vncUrl: 'https://vnc.example.com/checkout',
      vncProxyPath: '/vnc/checkout/vnc.html',
      vpnExit: 'uk-shared',
      vpnStatus: 'connected',
      vpnCountry: 'GB',
      vpnPublicIp: '203.0.113.10',
      vpnRoutedDomains: ['example.com', 'shop.example.com'],
      attention: {
        kind: 'captcha',
        reason: 'Solve verification challenge',
        url: 'https://shop.example.com/verify',
        reportedBy: 'agent-1',
        solverState: 'needs_human',
        since: '2026-12-10T01:58:00Z',
      },
      managed: true,
    },
    {
      name: 'research',
      deployment: 'chrome-research',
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
      vncProxyPath: '/vnc/research/vnc.html',
      attention: null,
      managed: true,
    },
  ],
});

describe('BrowserProfilesView', () => {
  it('renders KPI summary cards, VPN exits strip, attention banner and profile rows', () => {
    render(
      <BrowserProfilesView
        settings={DEFAULT_SETTINGS}
        data={FIXTURE}
        loading={false}
        error={null}
        lastUpdatedAt={NOW - 5000}
        nowMs={NOW}
        onRefresh={vi.fn()}
      />
    );

    expect(screen.getByTestId('updated-ago')).toHaveTextContent('Updated 5s ago');

    const summary = screen.getByRole('group', { name: 'Browser profiles summary' });
    expect(within(summary).getByText('1 / 1')).toBeInTheDocument();
    expect(within(summary).getByText('600m / 1.0 GiB')).toBeInTheDocument();

    expect(screen.getByText('UK Shared')).toBeInTheDocument();
    expect(screen.getByText('US Dedicated')).toBeInTheDocument();
    expect(screen.getByText('203.0.113.10')).toBeInTheDocument();
    expect(screen.getByText('2 routed domains')).toBeInTheDocument();
    expect(screen.getByText('1 routed domain (portal.example.com)')).toBeInTheDocument();

    const banner = screen.getByTestId('attention-banner');
    expect(within(banner).getByText('CAPTCHA')).toBeInTheDocument();
    expect(within(banner).getByText('Solve verification challenge')).toBeInTheDocument();
    expect(within(banner).getByText('https://shop.example.com/verify')).toBeInTheDocument();

    const table = screen.getByRole('table', { name: 'Browser profiles' });
    expect(within(table).getByText('checkout')).toBeInTheDocument();
    expect(within(table).getByText('research')).toBeInTheDocument();
    expect(within(table).getByText('uk-shared')).toBeInTheDocument();
    expect(within(table).getByText('agent-1 (mcp)')).toBeInTheDocument();
  });

  it('filters profiles by status chips and search input', () => {
    render(
      <BrowserProfilesView
        settings={DEFAULT_SETTINGS}
        data={FIXTURE}
        loading={false}
        error={null}
        lastUpdatedAt={NOW}
        nowMs={NOW}
        onRefresh={vi.fn()}
      />
    );

    fireEvent.click(screen.getByText('Idle (1)'));
    const table = screen.getByRole('table', { name: 'Browser profiles' });
    expect(within(table).queryByText('checkout')).not.toBeInTheDocument();
    expect(within(table).getByText('research')).toBeInTheDocument();

    fireEvent.click(screen.getByText('All (2)'));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search profiles' }), {
      target: { value: 'shop.example.com' },
    });
    expect(within(table).getByText('checkout')).toBeInTheDocument();
    expect(within(table).queryByText('research')).not.toBeInTheDocument();
  });

  it('prompts for confirmation before stopping a profile with active clients', async () => {
    const onStopProfile = vi.fn().mockResolvedValue({});
    const onRefresh = vi.fn();

    render(
      <BrowserProfilesView
        settings={DEFAULT_SETTINGS}
        data={FIXTURE}
        loading={false}
        error={null}
        lastUpdatedAt={NOW}
        nowMs={NOW}
        onRefresh={onRefresh}
        onStopProfile={onStopProfile}
      />
    );

    const table = screen.getByRole('table', { name: 'Browser profiles' });
    const checkoutRow = within(table).getByText('checkout').closest('tr')!;
    fireEvent.click(within(checkoutRow).getByRole('button', { name: 'Stop' }));

    expect(screen.getByText('Force stop checkout?')).toBeInTheDocument();
    expect(onStopProfile).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Force Stop' }));
    await waitFor(() => {
      expect(onStopProfile).toHaveBeenCalledWith('checkout', {
        force: true,
        reason: 'Force stopped from Headlamp UI',
      });
    });
    expect(onRefresh).toHaveBeenCalled();
  });

  it('opens VNC viewer with proxied iframe URL, clears attention and disconnects lease', async () => {
    const onReleaseLease = vi.fn().mockResolvedValue({});
    const onClearAttention = vi.fn().mockResolvedValue({});
    const onRefresh = vi.fn();

    render(
      <BrowserProfilesView
        settings={DEFAULT_SETTINGS}
        data={FIXTURE}
        loading={false}
        error={null}
        lastUpdatedAt={NOW}
        nowMs={NOW}
        onRefresh={onRefresh}
        onReleaseLease={onReleaseLease}
        onClearAttention={onClearAttention}
      />
    );

    const banner = screen.getByTestId('attention-banner');
    fireEvent.click(within(banner).getByRole('button', { name: 'Open VNC' }));

    const viewer = screen.getByTestId('vnc-viewer-panel');
    const iframe = within(viewer).getByTitle('VNC session for checkout');
    expect(iframe).toHaveAttribute(
      'src',
      '/api/v1/namespaces/chrome-mcp/services/http:chrome-mcp-launcher:8080/proxy/vnc/checkout/vnc.html?autoconnect=true&resize=scale'
    );

    fireEvent.click(within(viewer).getByRole('button', { name: 'Mark Cleared' }));
    await waitFor(() => expect(onClearAttention).toHaveBeenCalledWith('checkout'));

    fireEvent.click(within(viewer).getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(onReleaseLease).toHaveBeenCalledWith('checkout', 'headlamp-vnc'));
    expect(screen.queryByTestId('vnc-viewer-panel')).not.toBeInTheDocument();
  });

  it('starts an idle profile on demand when VNC is clicked', async () => {
    const onStartProfile = vi.fn().mockResolvedValue({});
    const onRefresh = vi.fn();

    render(
      <BrowserProfilesView
        settings={DEFAULT_SETTINGS}
        data={FIXTURE}
        loading={false}
        error={null}
        lastUpdatedAt={NOW}
        nowMs={NOW}
        onRefresh={onRefresh}
        onStartProfile={onStartProfile}
      />
    );

    const table = screen.getByRole('table', { name: 'Browser profiles' });
    const researchRow = within(table).getByText('research').closest('tr')!;
    fireEvent.click(within(researchRow).getByRole('button', { name: 'VNC' }));

    await waitFor(() => {
      expect(onStartProfile).toHaveBeenCalledWith('research', {
        client: 'headlamp-vnc',
        clientType: 'vnc-viewer',
        reason: 'Opened VNC viewer in Headlamp',
        ttlSeconds: 1800,
      });
    });

    const viewer = screen.getByTestId('vnc-viewer-panel');
    expect(
      within(viewer).getByText(/Starting profile research and waiting for the VNC endpoint/)
    ).toBeInTheDocument();
  });
});

describe('faster refresh while the profile of the VNC panel starts', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it.each([
    { refreshSeconds: 10, what: 'a faster refresh', calls: 1 },
    { refreshSeconds: 2, what: 'no second timer, because it is as fast', calls: 0 },
  ])('a normal poll of $refreshSeconds s gets $what', async c => {
    const onRefresh = vi.fn();
    render(
      <BrowserProfilesView
        settings={{ ...DEFAULT_SETTINGS, refreshSeconds: c.refreshSeconds }}
        data={parseProfilesResponse({ profiles: [{ name: 'one', status: 'starting' }] })}
        loading={false}
        error={null}
        lastUpdatedAt={NOW}
        nowMs={NOW}
        onRefresh={onRefresh}
      />
    );
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(onRefresh).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'VNC' }));
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(onRefresh).toHaveBeenCalledTimes(c.calls);
  });
});

describe('VNC start on the page', () => {
  const request = vi.mocked(ApiProxy.request);
  /** The status that the launcher gives each profile. An answer holds the status at the time of its request. */
  let status: Record<string, string>;
  /** What the launcher does with a start request. */
  let start: (name: string) => unknown;
  const lists = () => request.mock.calls.filter(([, opts]) => !opts).length;
  /** Moves the clock in small steps, so that React renders between two timers as in a browser. */
  const advance = async (ms: number) => {
    for (let left = ms; left >= 0; left -= 500) {
      await act(() => vi.advanceTimersByTimeAsync(Math.min(left, 500)));
    }
  };
  const openVnc = async (name: string) => {
    const row = screen.getByText(name, { selector: 'td *' }).closest('tr')!;
    fireEvent.click(within(row).getByRole('button', { name: 'VNC' }));
    await advance(0);
  };
  /** Only the normal poll is left. It comes 10 s after the last answer, so not in the next 8 s. */
  const expectNormalPoll = async () => {
    const before = lists();
    await advance(8000);
    expect(lists()).toBe(before);
  };

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
    status = { one: 'idle', two: 'idle' };
    start = name => (status[name] = 'starting');
    request.mockReset().mockImplementation(async (url, opts) => {
      const name = /profiles\/(\w+)\/start$/.exec(url)?.[1];
      if (opts && name) return start(name);
      const vncUrl = 'https://vnc.example.com/';
      const profiles = Object.entries(status).map(([n, s]) => ({ name: n, status: s, vncUrl }));
      return new Promise(resolve => setTimeout(() => resolve({ profiles }), 3000));
    });
    render(<BrowserProfilesPage />);
    await advance(3000);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('shows the session when each answer takes longer than the wait between two refreshes', async () => {
    await openVnc('one');
    // The start takes more than one refresh. Each refresh comes 2 s after an answer, and an answer takes 3 s.
    await advance(9000);
    expect(screen.getByText(/Starting profile one/)).toBeInTheDocument();
    status.one = 'running';
    await advance(5000);
    expect(screen.getByTitle('VNC session for one')).toBeInTheDocument();
    await expectNormalPoll();
  });

  it('ends the wait when the start request fails', async () => {
    start = () => Promise.reject(new Error('Conflict - no capacity'));
    await openVnc('one');
    expect(screen.getByText('no capacity')).toBeInTheDocument();
    expect(screen.queryByText(/Starting profile/)).not.toBeInTheDocument();
    expect(screen.getByText(/VNC endpoint is not available for one/)).toBeInTheDocument();
    await expectNormalPoll();
  });

  it('ends the wait when the profile fails', async () => {
    start = name => (status[name] = 'error');
    await openVnc('one');
    expect(screen.getByText(/Starting profile one/)).toBeInTheDocument();
    await advance(3000);
    expect(screen.queryByText(/Starting profile/)).not.toBeInTheDocument();
    await expectNormalPoll();
  });

  it('ends the wait when the profile stops before it runs', async () => {
    await openVnc('one');
    await advance(3000);
    expect(screen.getByText(/Starting profile one/)).toBeInTheDocument();
    status.one = 'idle';
    await advance(5000);
    expect(screen.queryByText(/Starting profile/)).not.toBeInTheDocument();
    await expectNormalPoll();
  });

  it('keeps the wait for another profile when an older start fails', async () => {
    let fail: (e: Error) => void = () => {};
    start = () => new Promise((_, reject) => (fail = reject));
    await openVnc('one');
    start = () => ({});
    await openVnc('two');
    fail(new Error('no capacity'));
    await advance(0);
    expect(screen.getByText(/Starting profile two/)).toBeInTheDocument();
  });

  it('clears the spinner when the profile stays idle past the start timeout', async () => {
    // Launcher returns success for start, but profile stays idle between polls.
    start = () => ({});
    await openVnc('one');
    expect(screen.getByText(/Starting profile one/)).toBeInTheDocument();
    await advance(60_000);
    expect(screen.queryByText(/Starting profile one/)).not.toBeInTheDocument();
    expect(screen.getByText(/VNC endpoint is not available for one/)).toBeInTheDocument();
  });
});
