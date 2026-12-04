import { createTheme, ThemeProvider } from '@mui/material/styles';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { queryMetrics, queryRange } = vi.hoisted(() => ({
  queryMetrics: vi.fn(),
  queryRange: vi.fn(),
}));
const { fetchRouteLists } = vi.hoisted(() => ({ fetchRouteLists: vi.fn() }));
vi.mock('./metrics', () => ({ PROBE_JOB: 'uptime', queryMetrics, queryRange }));
vi.mock('./routeApi', () => ({ fetchRouteLists }));
const { fetchClusterInfo } = vi.hoisted(() => ({ fetchClusterInfo: vi.fn() }));
vi.mock('./clusterApi', async importOriginal => ({
  ...(await importOriginal<typeof import('./clusterApi')>()),
  fetchClusterInfo,
}));

import { countsShort, normaliseConfig, uptimeTargetsWidget } from './dashboardWidgets';
import { mockFitSizes, shownRows } from './fitTestUtil';

const NOW_MS = 1_800_000_000_000;
const s = (target: string, location: string, up: number, extra: Record<string, string> = {}) => ({
  metric: {
    target,
    location,
    type: 'http',
    policy: 'all',
    instance: `https://${target}/`,
    ...extra,
  },
  value: [NOW_MS / 1000, String(up)] as [number, string],
});
const series = (target: string, location: string, values: number[]) => ({
  metric: { target, location },
  values: values.map((v, i) => [1_799_990_000 + i * 900, String(v)] as [number, string]),
});

const filters = {
  namespaces: [] as string[],
  nodes: [] as string[],
  labelSelector: '',
  range: '1h' as const,
};
const props = (config: any, over: any = {}) => ({
  instanceId: 'w',
  config: { ...uptimeTargetsWidget.defaultConfig, ...config },
  filters,
  refreshSignal: 0,
  reportRefreshed: vi.fn(),
  editing: false,
  kiosk: false,
  ...over,
});
const Widget = uptimeTargetsWidget.Component;
const view = (ui: React.ReactNode) =>
  render(<ThemeProvider theme={createTheme({ palette: { mode: 'dark' } })}>{ui}</ThemeProvider>);
const flush = () => act(async () => {});

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW_MS);
  queryMetrics.mockReset();
  queryRange.mockReset();
  fetchRouteLists.mockReset();
  fetchClusterInfo.mockReset();
  fetchClusterInfo.mockReturnValue({
    nodes: Promise.resolve(new Map()),
    icons: Promise.resolve(new Map()),
  });
  fetchRouteLists.mockResolvedValue({
    routes: { httproutes: [], ingresses: [], mappings: [] },
    errors: [],
  });
  queryMetrics.mockResolvedValue([
    s('web-1', 'eu', 1),
    s('web-1', 'hq', 1),
    s('web-2', 'eu', 0),
    s('web-2', 'hq', 0),
    s('db', 'eu', 1),
    s('db', 'hq', 1),
  ]);
  queryRange.mockResolvedValue([
    series('web-2', 'eu', [1, 0, 0]),
    series('web-2', 'hq', [1, 0, 0]),
  ]);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('uptime.targets definition', () => {
  it('has the contract fields', () => {
    expect(uptimeTargetsWidget.type).toBe('uptime.targets');
    // The widget keeps the tiles and the summary fixed and scrolls only its list of groups.
    expect(uptimeTargetsWidget.selfScroll).toBe(false);
    expect(uptimeTargetsWidget.configSchema?.map(f => f.key)).toEqual([
      'groupBy',
      'expanded',
      'range',
      'onlyFailing',
    ]);
    expect(uptimeTargetsWidget.defaultConfig).toEqual({
      groupBy: 'auto',
      expanded: false,
      range: '24h',
      onlyFailing: false,
    });
  });
  it('queues itself on the Dashboards stub when the Dashboards plugin has not loaded', () => {
    const stub = window.headlampDashboards as { stub?: boolean; queue?: Array<{ type: string }> };
    expect(stub.stub).toBe(true);
    expect(stub.queue?.map(d => d.type)).toContain('uptime.targets');
  });
  it('falls back to the defaults for bad saved settings', () => {
    expect(
      normaliseConfig({
        groupBy: 'x' as any,
        expanded: 'y' as any,
        range: 'z' as any,
        onlyFailing: 1 as any,
      })
    ).toEqual(uptimeTargetsWidget.defaultConfig);
    expect(normaliseConfig(undefined)).toEqual(uptimeTargetsWidget.defaultConfig);
  });
});

describe('uptime.targets in the cluster', () => {
  const routes = {
    httproutes: [
      {
        metadata: {
          namespace: 'shop',
          name: 'a',
          labels: { 'app.kubernetes.io/name': 'storefront' },
        },
        spec: { hostnames: ['web-1', 'web-2'].map(h => `${h}.example.com`) },
      },
      { metadata: { namespace: 'ops', name: 'b' }, spec: { hostnames: ['db.example.com'] } },
    ],
    ingresses: [],
    mappings: [],
  };
  const withHosts = () =>
    queryMetrics.mockResolvedValue([
      s('web-1', 'eu', 1, { instance: 'https://web-1.example.com/' }),
      s('web-2', 'eu', 0, { instance: 'https://web-2.example.com/' }),
      s('db', 'eu', 1, { instance: 'https://db.example.com/' }),
      s('github', 'eu', 1, { instance: 'https://github.com/' }),
      s('ssh', 'eu', 1, { instance: 'github.com:22', type: 'tcp' }),
    ]);

  it('groups by the namespace of the route and names the rest by their own host', async () => {
    withHosts();
    fetchRouteLists.mockResolvedValue({ routes, errors: [] });
    view(<Widget {...props({ groupBy: 'namespace' })} />);
    await flush();
    // Every group is listed with no fold row. The failing group comes first, then by name.
    const names = screen.getAllByRole('button').map(b => b.querySelector('p')?.textContent);
    expect(names).toEqual(['shop', 'github.com', 'ops']);
    expect(document.querySelector('[data-uptime-fold]')).toBeNull();
    expect(document.body.textContent).not.toMatch(/more up|Other|Ungrouped|Not in cluster/);
    expect(screen.getByText(/3 groups by namespace/)).toBeTruthy();
  });

  it('auto groups by the app: the route app label, else the namespace, else the host', async () => {
    withHosts();
    fetchRouteLists.mockResolvedValue({ routes, errors: [] });
    view(<Widget {...props({})} />);
    await flush();
    expect(screen.getByText(/groups by app/)).toBeTruthy();
    const names = screen.getAllByRole('button').map(b => b.querySelector('p')?.textContent);
    // The route of db has no app label, so its app is its namespace.
    expect(names).toEqual(['storefront', 'github.com', 'ops']);
    expect(document.body.textContent).not.toMatch(/Other|Ungrouped|Not in cluster/);
  });

  it('lists the routes once per refresh, not once per check', async () => {
    withHosts();
    fetchRouteLists.mockResolvedValue({ routes, errors: [] });
    const p = props({ groupBy: 'namespace' });
    const { rerender } = view(<Widget {...p} />);
    await flush();
    expect(fetchRouteLists).toHaveBeenCalledTimes(1);
    // A settings change regroups from the cached routes.
    rerender(
      <ThemeProvider theme={createTheme({ palette: { mode: 'dark' } })}>
        <Widget {...p} config={{ ...p.config, groupBy: 'app' }} />
      </ThemeProvider>
    );
    await flush();
    expect(fetchRouteLists).toHaveBeenCalledTimes(1);
    rerender(
      <ThemeProvider theme={createTheme({ palette: { mode: 'dark' } })}>
        <Widget {...p} refreshSignal={1} />
      </ThemeProvider>
    );
    await flush();
    expect(fetchRouteLists).toHaveBeenCalledTimes(2);
  });

  it('warns when a route list cannot be read', async () => {
    withHosts();
    fetchRouteLists.mockResolvedValue({ routes, errors: ['mappings: not allowed'] });
    view(<Widget {...props({ groupBy: 'namespace' })} />);
    await flush();
    expect(screen.getByText(/Could not list routes.*mappings: not allowed/)).toBeTruthy();
  });
});

describe('uptime.targets in the focus view', () => {
  it('shows only the whole group rows that fit, then "+N more", with no scroll area', async () => {
    // Groups of 40 px in a box of 60 px: 60 - 20 = 40, so one of the two groups.
    const restore = mockFitSizes(60, 40);
    try {
      view(<Widget {...props({}, { kiosk: true, focused: true })} />);
      await flush();
      expect(document.querySelectorAll('[data-scroll-area]')).toHaveLength(0);
      const list = document.querySelector('[data-uptime-list]') as HTMLElement;
      expect(shownRows(list)).toHaveLength(1);
      expect(list.querySelectorAll('[data-fit-row] [data-uptime-group]')).toHaveLength(2);
      expect(list.querySelector('[data-fit-more]')?.textContent).toBe('+1 more');
    } finally {
      restore();
    }
  });
  it('shows every group and no "+N more" when they fit', async () => {
    const restore = mockFitSizes(600, 40);
    try {
      view(<Widget {...props({}, { kiosk: true, focused: true })} />);
      await flush();
      const list = document.querySelector('[data-uptime-list]') as HTMLElement;
      expect(shownRows(list)).toHaveLength(2);
      expect(list.querySelector('[data-fit-more]')).toBeNull();
    } finally {
      restore();
    }
  });
  it('keeps the scroll area when not focused', async () => {
    const restore = mockFitSizes(60, 40);
    try {
      view(<Widget {...props({}, { kiosk: true })} />);
      await flush();
      expect(document.querySelectorAll('[data-scroll-area]')).toHaveLength(1);
      expect(document.querySelector('[data-fit-rows]')).toBeNull();
    } finally {
      restore();
    }
  });
});

describe('uptime.targets widget', () => {
  it('lists every group, failing first, with counts, and folds none into one row', async () => {
    view(<Widget {...props({})} />);
    await flush();
    const headers = screen.getAllByRole('button');
    expect(headers).toHaveLength(2);
    expect(headers[0].textContent).toContain('web');
    // One line: the name, then the count of the checks and of each status that is not up.
    expect(headers[0].querySelector('[data-uptime-count]')?.textContent).toBe('2 · 1 down');
    expect(headers[1].querySelector('[data-uptime-count]')?.textContent).toBe('1');
    // The full count is the tooltip of the label.
    expect(headers[0].querySelector('[title]')?.getAttribute('title')).toBe(
      'web: 2 · 1 down · 1 up'
    );
    expect(headers[1].textContent).toContain('db');
    expect(document.body.textContent).not.toMatch(/\bmore\b/);
    expect(document.querySelector('[data-uptime-fold]')).toBeNull();
  });

  it('gives each group its own strip and each check its own strip', async () => {
    view(<Widget {...props({ expanded: true })} />);
    await flush();
    expect(screen.getByLabelText(/^web: Down, the worst of 2 checks/).children.length).toBe(96);
    expect(screen.getByLabelText(/^db: Up, the worst of 1 checks/).children.length).toBe(96);
    expect(screen.getByLabelText(/^web-1: Up, availability/).children.length).toBe(96);
    expect(screen.getByLabelText(/^web-2: Down, availability/).children.length).toBe(96);
    expect(screen.getByLabelText(/^db: Up, availability/).children.length).toBe(96);
  });

  it('expands and collapses a group by click and shows every check', async () => {
    view(<Widget {...props({ expanded: false })} />);
    await flush();
    expect(screen.queryByText('web-1')).toBeNull();
    fireEvent.click(screen.getAllByRole('button')[0]);
    expect(screen.getByText('web-1')).toBeTruthy();
    expect(screen.getByText('web-2')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button')[0]);
    expect(screen.queryByText('web-1')).toBeNull();
  });

  it('starts collapsed by default: one row per group, failing first, with no check line', async () => {
    view(<Widget {...props({})} />);
    await flush();
    const headers = screen.getAllByRole('button');
    expect(headers.map(h => h.getAttribute('aria-expanded'))).toEqual(['false', 'false']);
    expect(headers[0].textContent).toContain('web');
    expect(screen.queryByText('web-1')).toBeNull();
    expect(document.querySelector('[data-uptime-row="check"]')).toBeNull();
    // A click opens the group and keeps the others closed. Another click closes it.
    fireEvent.click(headers[0]);
    expect(screen.getByText('web-1')).toBeTruthy();
    expect(screen.getAllByRole('button')[1].getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(screen.getAllByRole('button')[0]);
    expect(screen.queryByText('web-1')).toBeNull();
  });

  it('opens every group when the setting says so, and a toggle flips from that', async () => {
    view(<Widget {...props({ expanded: true })} />);
    await flush();
    expect(screen.getByText('web-1')).toBeTruthy();
    expect(screen.getByText('web-2')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button')[0]);
    expect(screen.queryByText('web-1')).toBeNull();
    expect(screen.getAllByRole('button')[1].getAttribute('aria-expanded')).toBe('true');
  });

  it('draws the shared row divider under a group that is up and under every check line', async () => {
    view(<Widget {...props({ expanded: true })} />);
    await flush();
    const line = 'inset 0 -1px 0 rgba(255,255,255,0.12)';
    const [down, up] = screen.getAllByRole('button');
    // A tinted band (a failing group) has no line. A group that is up has one.
    expect(getComputedStyle(down).boxShadow).toBe('none');
    expect(getComputedStyle(up).boxShadow).toBe(line);
    const checks = document.querySelectorAll('[data-uptime-row="check"]');
    expect(checks.length).toBe(3);
    checks.forEach(c => expect(getComputedStyle(c).boxShadow).toBe(line));
  });

  it('shows an initial badge for a group that has no icon, never a broken image', async () => {
    view(<Widget {...props({})} />);
    await flush();
    const icons = document.querySelectorAll('[data-uptime-icon]');
    expect(icons.length).toBe(2);
    icons.forEach(i => expect(i.getAttribute('data-uptime-icon')).toBe('initial'));
    expect(icons[0].textContent).toBe('W');
    expect(icons[1].textContent).toBe('D');
    expect(document.querySelector('img')).toBeNull();
  });

  it('shows the icon from the icon map, and a node glyph for the address of a node', async () => {
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    queryMetrics.mockResolvedValue([
      s('shop', 'eu', 1),
      s('gateway-a', 'eu', 1, { instance: '198.51.100.7:47132' }),
      s('plain', 'eu', 1),
    ]);
    queryRange.mockResolvedValue([]);
    fetchClusterInfo.mockReturnValue({
      nodes: Promise.resolve(new Map([['198.51.100.7', 'node-a']])),
      icons: Promise.resolve(new Map([['shop', png]])),
    });
    view(<Widget {...props({ groupBy: 'app' })} />);
    await flush();
    const row = (name: string) =>
      document.querySelector(`[data-uptime-root] section[aria-label="${name}"] [data-uptime-icon]`);
    expect(row('shop')?.getAttribute('data-uptime-icon')).toBe('image');
    expect(row('shop')?.getAttribute('data-uptime-icon-source')).toBe('map');
    expect(row('node-a')?.getAttribute('data-uptime-icon')).toBe('node');
    expect(row('node-a')?.querySelector('svg')).not.toBeNull();
    expect(row('plain')?.getAttribute('data-uptime-icon')).toBe('initial');
    expect(screen.queryByText('198.51.100.7')).toBeNull();
  });

  it('only failing hides the groups that are up', async () => {
    view(<Widget {...props({ onlyFailing: true })} />);
    await flush();
    expect(screen.getAllByRole('button').length).toBe(1);
    expect(screen.getAllByRole('button')[0].textContent).toContain('web');
  });

  it('groups by an app label the probes carry', async () => {
    queryMetrics.mockResolvedValue([
      s('a', 'eu', 1, { app: 'shop' }),
      s('b', 'eu', 1, { app: 'shop' }),
      s('c', 'eu', 1, { app: 'ops' }),
    ]);
    queryRange.mockResolvedValue([]);
    view(<Widget {...props({})} />);
    await flush();
    expect(screen.getAllByRole('button').map(b => b.textContent)).toEqual([
      expect.stringContaining('ops'),
      expect.stringContaining('shop'),
    ]);
  });

  it('shows the stat tiles and the summary line', async () => {
    view(<Widget {...props({})} />);
    await flush();
    expect(
      ['up', 'degraded', 'down', 'unknown'].map(
        s => document.querySelector(`[data-uptime-tile="${s}"]`)?.textContent
      )
    ).toEqual(['2Up', '0Degraded', '1Down', '0No data']);
    expect(document.body.textContent).toContain('2 up, 0 degraded, 1 down, 0 no data');
  });

  it('draws the group line with the page strip and its colours', async () => {
    view(<Widget {...props({})} />);
    await flush();
    const strip = screen.getByLabelText(/^web: Down, the worst of 2 checks/);
    expect(strip.getAttribute('role')).toBe('img');
    expect(strip.children.length).toBe(96);
  });

  it('queries once, again on the refresh signal, and reports the fetch time', async () => {
    const p = props({});
    const { rerender } = view(<Widget {...p} />);
    await flush();
    expect(queryMetrics).toHaveBeenCalledTimes(1);
    expect(queryRange).toHaveBeenCalledTimes(1);
    expect(p.reportRefreshed).toHaveBeenCalledWith(NOW_MS);
    // A new layout or a new object for the same settings does not fetch again.
    rerender(
      <ThemeProvider theme={createTheme({ palette: { mode: 'dark' } })}>
        <Widget {...p} config={{ ...p.config }} />
      </ThemeProvider>
    );
    await flush();
    expect(queryMetrics).toHaveBeenCalledTimes(1);
    rerender(
      <ThemeProvider theme={createTheme({ palette: { mode: 'dark' } })}>
        <Widget {...p} refreshSignal={1} />
      </ThemeProvider>
    );
    await flush();
    expect(queryMetrics).toHaveBeenCalledTimes(2);
  });

  it('keeps the last data when a refresh fails', async () => {
    const p = props({});
    const { rerender } = view(<Widget {...p} />);
    await flush();
    queryMetrics.mockRejectedValue(new Error('proxy down'));
    rerender(
      <ThemeProvider theme={createTheme({ palette: { mode: 'dark' } })}>
        <Widget {...p} refreshSignal={1} />
      </ThemeProvider>
    );
    await flush();
    expect(screen.getByText(/Refresh failed, showing the last data: proxy down/)).toBeTruthy();
    expect(screen.getAllByRole('button').length).toBe(2);
  });

  it('shows an error when the first fetch fails', async () => {
    queryMetrics.mockRejectedValue(new Error('proxy down'));
    view(<Widget {...props({})} />);
    await flush();
    expect(screen.getByText(/Could not read probe results: proxy down/)).toBeTruthy();
  });

  it('keeps the tiles and the summary outside the one scroll area that holds the groups', async () => {
    const { container } = view(<Widget {...props({}, { kiosk: true })} />);
    await flush();
    const areas = container.querySelectorAll('[data-scroll-area]');
    expect(areas).toHaveLength(1);
    const area = areas[0] as HTMLElement;
    // Every group and every check is inside the scroll area. The tiles and the summary are not.
    expect(area.querySelectorAll('[data-uptime-group]')).toHaveLength(2);
    expect(area.contains(document.querySelector('[data-uptime-tiles]'))).toBe(false);
    expect(area.contains(document.querySelector('[data-widget-summary]'))).toBe(false);
    expect(document.querySelector('[data-widget-summary]')).toBeTruthy();
    expect(getComputedStyle(area).overflowY).toBe('auto');
    expect(getComputedStyle(area).overscrollBehavior).toBe('contain');
  });
});

describe('uptime.targets time axis and compact rows', () => {
  it('draws one axis above the list, outside the scroll area, with the cells of the strips', async () => {
    const { container } = view(<Widget {...props({}, { kiosk: true })} />);
    await flush();
    const axes = container.querySelectorAll('[data-uptime-axis]');
    expect(axes).toHaveLength(1);
    const axis = axes[0] as HTMLElement;
    const area = container.querySelector('[data-scroll-area]') as HTMLElement;
    expect(area.contains(axis)).toBe(false);
    // The axis comes before the scroll area in the same box, so it stays in view while the groups scroll.
    const list = container.querySelector('[data-uptime-list]') as HTMLElement;
    expect(list.firstElementChild?.contains(axis)).toBe(true);
    expect(list.contains(area)).toBe(true);
    // The same number of cells as a strip: a tick lines up with a cell.
    const strip = screen.getByLabelText(/^web: Down, the worst of 2 checks/);
    expect(axis.children.length).toBe(strip.children.length);
    const labels = [...container.querySelectorAll('[data-uptime-tick-label]')].map(
      e => e.textContent ?? ''
    );
    expect(labels.length).toBeGreaterThan(2);
    expect(labels.every(t => /^\d\d:\d\d$|^[A-Z][a-z]{2} \d{1,2}$|^1 [A-Z][a-z]{2}$/.test(t))).toBe(
      true
    );
    expect(document.body.textContent).toMatch(/Local time .*last 24 h/);
  });

  it('gives the strip cells a tooltip with the start, the end and the status', async () => {
    view(<Widget {...props({})} />);
    await flush();
    const cells = screen.getByLabelText(/^web: Down, the worst of 2 checks/).children;
    expect(cells[0].getAttribute('title')).toMatch(
      /\d\d:\d\d to \d\d:\d\d: (Up|Degraded|Down|No data)/
    );
  });

  it('sets the label column to the longest label, and keeps it between the minimum and maximum', async () => {
    const { container } = view(<Widget {...props({})} />);
    await flush();
    const list = container.querySelector('[data-uptime-list]') as HTMLElement;
    const px = Number(list.style.getPropertyValue('--uptime-name-col').replace('px', ''));
    expect(px).toBeGreaterThanOrEqual(72);
    expect(px).toBeLessThanOrEqual(300);
  });

  it('counts a group on one line: the checks, then each status that is not up', () => {
    const group = (
      counts: Partial<Record<'up' | 'down' | 'degraded' | 'unknown', number>>,
      n: number
    ) =>
      ({
        checks: new Array(n),
        counts: { up: 0, down: 0, degraded: 0, unknown: 0, ...counts },
      } as never);
    expect(countsShort(group({ up: 7 }, 7))).toBe('7');
    expect(countsShort(group({ up: 5, down: 1, degraded: 1 }, 7))).toBe('7 · 1 down · 1 degraded');
    expect(countsShort(group({ unknown: 2 }, 2))).toBe('2 · 2 no data');
  });
});

describe('uptime.targets projects', () => {
  it('lists all the checks of one project under one group with its count and worst status', async () => {
    const routes = {
      httproutes: [
        ['acme', 'acme', 'acme'],
        ['acme-lite', 'acme-lite-hub', 'acme-lite-hub'],
        ['acme-lite', 'acme-lite-push', 'acme-lite-push'],
      ].map(([namespace, name, app]) => ({
        metadata: { namespace, name, labels: { 'app.kubernetes.io/name': app } },
        spec: { hostnames: [`${name}.example.com`] },
      })),
      ingresses: [],
      mappings: [],
    };
    fetchRouteLists.mockResolvedValue({ routes, errors: [] });
    queryMetrics.mockResolvedValue([
      s('acme', 'eu', 1, { instance: 'https://acme.example.com/' }),
      s('acme-lite-hub', 'eu', 0, { instance: 'https://acme-lite-hub.example.com/' }),
      s('acme-lite-push', 'eu', 1, { instance: 'https://acme-lite-push.example.com/' }),
    ]);
    view(<Widget {...props({})} />);
    await flush();
    const headers = screen.getAllByRole('button');
    expect(headers).toHaveLength(1);
    expect(headers[0].querySelector('p')?.textContent).toBe('acme');
    expect(headers[0].querySelector('[data-uptime-count]')?.textContent).toBe('3 · 1 down');
    expect(document.querySelector('[data-uptime-group]')?.getAttribute('data-uptime-group')).toBe(
      'down'
    );
  });
});

/** A cache in memory with the shape of `WidgetCache`, for the last good data tests. */
function memoryCache() {
  let held: { value: unknown; at: number } | undefined;
  return {
    read: <T,>() => held as { value: T; at: number } | undefined,
    write: (value: unknown, at: number = Date.now()) => {
      held = { value: JSON.parse(JSON.stringify(value)), at };
    },
    peek: () => held,
  };
}

describe('uptime.targets last good data', () => {
  it('writes the raw answers after a fetch, and the next mount shows the checks at once with no spinner', async () => {
    const cache = memoryCache();
    view(<Widget {...props({ expanded: true }, { cache })} />);
    await flush();
    expect(screen.getByText(/web-1/)).toBeTruthy();
    expect(cache.peek()).toBeDefined();
    cleanup();

    // The next load: the metrics service never answers. The checks come from the cache.
    queryMetrics.mockImplementation(() => new Promise(() => undefined));
    queryRange.mockImplementation(() => new Promise(() => undefined));
    fetchRouteLists.mockImplementation(() => new Promise(() => undefined));
    view(<Widget {...props({ expanded: true }, { cache })} />);
    expect(screen.queryByLabelText('Loading uptime')).toBeNull();
    expect(screen.getByText(/web-1/)).toBeTruthy();
  });

  it('shows a spinner when nothing is cached, and ignores a cache of another grid or shape', () => {
    queryMetrics.mockImplementation(() => new Promise(() => undefined));
    queryRange.mockImplementation(() => new Promise(() => undefined));
    fetchRouteLists.mockImplementation(() => new Promise(() => undefined));
    const other = memoryCache();
    other.write({ key: '1x1', success: [], history: [], routes: [], routeErrors: [] });
    view(<Widget {...props({}, { cache: other })} />);
    expect(screen.getByLabelText('Loading uptime')).toBeTruthy();
    cleanup();
    const bad = memoryCache();
    bad.write({ nonsense: true });
    view(<Widget {...props({}, { cache: bad })} />);
    expect(screen.getByLabelText('Loading uptime')).toBeTruthy();
  });
});
