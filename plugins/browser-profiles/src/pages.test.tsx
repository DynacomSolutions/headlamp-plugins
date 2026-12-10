import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, parseProfilesResponse } from './model';
import { BrowserProfilesView } from './pages';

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
