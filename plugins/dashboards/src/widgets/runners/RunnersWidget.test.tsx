/* The runner widget: which panels it fetches, and that it omits Nodes and idle repos. */
import { createTheme, ThemeProvider } from '@mui/material/styles';
import { cleanup, render } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@iconify/react', () => ({ Icon: () => null }));
vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: vi.fn(), clusterRequest: vi.fn() },
  ConfigStore: class {
    useConfig() {
      return () => undefined;
    }
  },
}));

const listed = vi.hoisted(() => ({ ids: [] as string[] }));
const fetched = vi.hoisted(() => ({ ids: [] as string[] }));
const runItems = vi.hoisted(() => ({ list: [] as unknown[] }));

vi.mock('../panels/sourcesConfig', () => ({
  useSourceLookup: () => ({
    source: { id: 'runners', title: 'My runners', kind: 'url', baseUrl: 'https://example.com' },
    pending: false,
  }),
  useSources: () => [],
}));
vi.mock('../panels/data', () => {
  const panel = (id: string, rows: unknown[]) => ({
    version: 1,
    id,
    title: id,
    status: 'ok',
    summary: '',
    rows,
    stats: [],
    runs: id === 'runs' ? runItems.list : [],
  });
  return {
    usePanelList: () => ({
      loading: false,
      error: null,
      panels: listed.ids.map(id => ({ id, refreshSeconds: 0 })),
    }),
    usePanel: (_s: unknown, id: string) => {
      if (id) fetched.ids.push(id);
      return { loading: false, error: null, panel: id ? panel(id, []) : null };
    },
    withTimeout: (fn: (signal: AbortSignal) => Promise<unknown>) =>
      fn(new AbortController().signal),
  };
});

import { runnersWidget } from './RunnersWidget';

const Widget = runnersWidget.Component;
const mount = () =>
  render(
    <ThemeProvider theme={createTheme({ palette: { mode: 'dark' } })}>
      <MemoryRouter initialEntries={['/dashboards/ops/overview']}>
        <Widget
          instanceId="w1"
          config={{ source: 'runners' }}
          filters={{} as never}
          refreshSignal={0}
          reportRefreshed={() => undefined}
          editing={false}
          kiosk={false}
        />
      </MemoryRouter>
    </ThemeProvider>
  );

beforeEach(() => {
  fetched.ids = [];
  runItems.list = [];
});
afterEach(cleanup);

describe('RunnersWidget panels', () => {
  it('fetches the runs panel only when the source lists it', () => {
    listed.ids = ['pools', 'queue'];
    mount();
    expect(fetched.ids).toContain('pools');
    expect(fetched.ids).toContain('queue');
    expect(fetched.ids).not.toContain('runs');
    cleanup();
    fetched.ids = [];
    listed.ids = ['pools', 'queue', 'runs'];
    mount();
    expect(fetched.ids).toContain('runs');
  });

  it('never fetches the repos or nodes panels, even when the source lists them', () => {
    listed.ids = ['pools', 'queue', 'runs', 'repos', 'nodes'];
    const { container } = mount();
    expect(fetched.ids).not.toContain('repos');
    expect(fetched.ids).not.toContain('nodes');
    expect(container.querySelector('[data-runner-nodes]')).toBeNull();
    expect(container.querySelector('[data-hosted-toggle]')).toBeNull();
    expect(container.querySelector('[data-runners-empty]')?.textContent).toBe('No queued jobs');
  });

  it('renders org rows open by default with short repo names below them', () => {
    listed.ids = ['pools', 'queue', 'runs'];
    runItems.list = [
      {
        id: 'r1',
        repo: 'acme/api',
        repoKnown: true,
        workflow: 'ci',
        ref: 'main',
        pool: 'pool-a',
        state: 'running',
        seconds: 42,
        jobs: [],
      },
    ];
    const { container } = mount();
    const org = container.querySelector('[data-group="org"]');
    const repo = container.querySelector('[data-group="repo"]');
    expect(org?.querySelector('[data-group-name]')?.textContent).toBe('acme');
    expect(org?.getAttribute('aria-expanded')).toBe('true');
    expect(repo?.querySelector('[data-group-name]')?.textContent).toBe('api');
    expect(repo?.getAttribute('aria-expanded')).toBe('false');
  });
});
