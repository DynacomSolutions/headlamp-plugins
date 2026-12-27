import { createTheme, ThemeProvider } from '@mui/material/styles';
import { act, cleanup, render } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: vi.fn(), clusterRequest: vi.fn() },
  ConfigStore: class {
    useConfig() {
      return () => undefined;
    }
  },
}));

import { LinkContext } from '../../links';
import { parsePanel } from '../panels/model';
import {
  engineTitle,
  HoardView,
  sectionsOf,
  VERTICAL,
  verticalMinHeight,
  verticalRingSize,
} from './HoardView';
import {
  countText,
  engineStatusWord,
  isEngineHealthy,
  joinHoard,
  nodeStatusWord,
  ringSectionStatus,
} from './join';

afterEach(cleanup);

const LINK = 'https://data.example.com/engines';
const panel = (id: string, rows: Array<Record<string, unknown>>) =>
  parsePanel({
    version: 1,
    id,
    title: id,
    status: 'ok',
    summary: '',
    stats: [],
    rows: rows.map(r => ({ detail: '', value: '', status: 'ok', link: LINK, ...r })),
  });

const engines = (over: Record<string, Partial<{ status: string; detail: string }>> = {}) =>
  panel('engines', [
    {
      label: 'postgres',
      detail: 'cnpg, 3 instances, probed 8s ago',
      value: '13 dbs',
      icon: { src: 'icons/pg.svg', alt: 'PostgreSQL' },
      ...over.postgres,
    },
    { label: 'kv', detail: 'kv, hoard-raft, 3 instances', value: '-', ...over.kv },
    { label: 'queue', detail: 'queue, single, 1 instances', value: '-', ...over.queue },
  ]);
const clusters = (over: Record<string, Partial<{ status: string; value: string }>> = {}) =>
  panel('clusters', [
    {
      label: 'postgres',
      detail: 'primary p-3, primary node n1, home n1, 1 TiB used',
      value: '3/3',
      ...over.postgres,
    },
    { label: 'kv', detail: 'kv, hoard-raft, nodes n1, n2, n3, home n1', value: '3/3', ...over.kv },
    { label: 'queue', detail: 'queue, single, nodes n1, home n1', value: '1/1', ...over.queue },
  ]);
const replication = (status = 'ok') =>
  panel('replication', [
    { label: 'postgres/p-1', detail: 'node n2', value: '0.0 s', status },
    { label: 'postgres/p-2', detail: 'node n3', value: '0.0 s' },
  ]);
const failback = panel('failback', [
  { label: 'kv', detail: 'primary kv-0, node n1, home n1', value: 'home' },
]);

describe('joinHoard', () => {
  it('gives one section for each node, with the primary marked', () => {
    const m = joinHoard({
      engines: engines(),
      clusters: clusters(),
      replication: replication(),
      failback,
    });
    expect(m.engines.map(e => e.name)).toEqual(['postgres', 'kv', 'queue']);
    const pg = m.engines[0];
    expect(pg.databases).toBe(13);
    expect(pg.nodes.map(n => [n.name, n.primary, n.status])).toEqual([
      ['n1', true, 'ok'],
      ['n2', false, 'ok'],
      ['n3', false, 'ok'],
    ]);
    expect(m.engines[1].databases).toBeUndefined();
    expect(m.engines[1].nodes.map(n => n.name)).toEqual(['n1', 'n2', 'n3']);
    expect(m.nodes).toEqual(['n1', 'n2', 'n3']);
    expect(m.databases).toBe(13);
    expect(m.summary).toBe('3 of 3 engines healthy, 13 databases');
    expect(m.status).toBe('ok');
  });

  it('takes the status of a standby row for its node', () => {
    const m = joinHoard({
      engines: engines({ postgres: { status: 'warn' } }),
      clusters: clusters(),
      replication: replication('warn'),
    });
    const pg = m.engines[0];
    expect(pg.nodes.find(n => n.name === 'n2')?.status).toBe('warn');
    expect(pg.nodes.find(n => n.name === 'n3')?.status).toBe('ok');
    expect(pg.status).toBe('warn');
    expect(m.summary).toBe('2 of 3 engines healthy, 13 databases. Worst: postgres degraded');
  });

  it('marks the sections unknown when an instance is missing and the source does not say which', () => {
    const m = joinHoard({
      engines: engines({ kv: { status: 'warn' } }),
      clusters: clusters({ kv: { status: 'warn', value: '2/3' } }),
    });
    const kv = m.engines[1];
    expect(kv.nodes.map(n => n.status)).toEqual(['unknown', 'unknown', 'unknown']);
    expect(kv.status).toBe('warn');
    expect(kv.issue).toBe('2 of 3 instances ready');
    expect(m.summary).toContain('Worst: kv degraded');
    expect(m.summaryTitle).toContain('Worst: kv degraded, 2 of 3 instances ready');
  });

  it('gives every node the cluster status when no instance is ready', () => {
    const m = joinHoard({
      engines: engines({ queue: { status: 'crit' } }),
      clusters: clusters({ queue: { status: 'crit', value: '0/1' } }),
    });
    expect(m.engines[2].nodes.map(n => n.status)).toEqual(['crit']);
    expect(m.summary).toBe('2 of 3 engines healthy, 13 databases. Worst: queue down');
    expect(m.summaryTitle).toBe(
      '2 of 3 engines healthy, 13 databases. Worst: queue down, 0 of 1 instances ready'
    );
  });

  it('names the worst engine first and treats critical as down', () => {
    const m = joinHoard({
      engines: engines({ queue: { status: 'crit' }, kv: { status: 'warn' } }),
      clusters: clusters(),
    });
    expect(m.status).toBe('crit');
    expect(m.summary).toMatch(/Worst: queue down/);
  });

  it('works with an engine panel only and with an unknown future engine', () => {
    const m = joinHoard({
      engines: panel('engines', [
        { label: 'vector', detail: 'vector, single, 2 instances', value: '4 dbs' },
      ]),
    });
    expect(m.engines[0].nodes.map(n => n.name)).toEqual(['instance 1', 'instance 2']);
    expect(m.nodes).toEqual([]);
    expect(m.databases).toBe(4);
    expect(joinHoard({}).summary).toBe('0 of 0 engines healthy, 0 databases');
    expect(joinHoard({}).status).toBe('unknown');
  });
});

describe('sectionsOf', () => {
  it('draws a full ring for one node and equal sections for more', () => {
    const m = joinHoard({ engines: engines(), clusters: clusters(), replication: replication() });
    expect(sectionsOf(m.engines[2])).toHaveLength(1);
    expect(sectionsOf(m.engines[0])).toHaveLength(3);
    expect(sectionsOf(m.engines[0]).filter(s => s.primary)).toHaveLength(1);
  });
});

function view(
  model: ReturnType<typeof joinHoard>,
  targets = { base: '', dashboard: 'ops', tabs: ['hoarddb'] },
  vertical = false
) {
  return render(
    <ThemeProvider theme={createTheme({ palette: { mode: 'dark' } })}>
      <MemoryRouter>
        <LinkContext.Provider value={targets}>
          <HoardView
            model={model}
            source={undefined}
            sourceId="hoarddb"
            editing={false}
            vertical={vertical}
          />
        </LinkContext.Provider>
      </MemoryRouter>
    </ThemeProvider>
  );
}

describe('HoardView vertical layout', () => {
  const model = joinHoard({ engines: engines(), clusters: clusters(), replication: replication() });

  it('stacks the rings in one column with name, count and footer, and no legend', () => {
    const { container } = view(model, undefined, true);
    const grid = container.querySelector('[data-hoard-grid]') as HTMLElement;
    expect(grid.style.gridTemplateColumns || getComputedStyle(grid).gridTemplateColumns).toMatch(
      /^1fr$|^\d+(\.\d+)?px$/
    );
    // Rows may shrink below the tile content, so the column never overflows its box.
    expect(getComputedStyle(grid).gridAutoRows).toBe('minmax(0, 1fr)');
    expect(container.querySelectorAll('[data-engine]')).toHaveLength(3);
    expect(container.querySelectorAll('[data-engine-label]')).toHaveLength(3);
    expect(container.querySelectorAll('[data-engine-count]')).toHaveLength(3);
    expect(container.querySelector('[data-legend]')).toBeNull();
    expect(container.querySelector('[data-hoard-summary]')).not.toBeNull();
  });

  it('keeps the legend and the wrapping grid by default', () => {
    const { container } = view(model);
    expect(container.querySelector('[data-legend]')).not.toBeNull();
  });
});

describe('vertical ring size', () => {
  const tileNeed = (ring: number) =>
    ring + 2 * VERTICAL.padY + 2 * VERTICAL.inner + 2 * VERTICAL.fontSize * VERTICAL.lineHeight;
  for (const box of [
    { width: 145, height: 560 },
    { width: 300, height: 900 },
  ]) {
    it(`fits six engines in ${box.width}x${box.height}`, () => {
      const r = verticalRingSize(box, 6);
      expect(r).toBeGreaterThan(VERTICAL.minRing);
      expect(r).toBeLessThanOrEqual(box.width - 2 * VERTICAL.padX);
      expect(6 * tileNeed(r) + 5 * VERTICAL.gap).toBeLessThanOrEqual(box.height);
    });
  }

  it('grows with the box and never exceeds the width', () => {
    const small = verticalRingSize({ width: 145, height: 560 }, 6);
    expect(verticalRingSize({ width: 300, height: 900 }, 6)).toBeGreaterThan(small);
    expect(verticalRingSize({ width: 60, height: 900 }, 6)).toBe(60 - 2 * VERTICAL.padX);
    expect(verticalRingSize({ width: 0, height: 0 }, 6)).toBe(0);
  });

  it('renders square rings sized from the measured box', () => {
    const w = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const h = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 300 });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      value: 900,
    });
    try {
      const m = joinHoard({
        engines: engines(),
        clusters: clusters(),
        replication: replication(),
      });
      const { container } = view(m, undefined, true);
      const expected = verticalRingSize({ width: 300, height: 900 }, 3);
      const rings = [...container.querySelectorAll<HTMLElement>('[data-hoard-ring]')];
      expect(rings).toHaveLength(3);
      for (const r of rings) {
        expect(r.style.width || getComputedStyle(r).width).toBe(`${expected}px`);
        expect(getComputedStyle(r).height).toBe(getComputedStyle(r).width);
      }
    } finally {
      if (w) Object.defineProperty(HTMLElement.prototype, 'clientWidth', w);
      if (h) Object.defineProperty(HTMLElement.prototype, 'clientHeight', h);
    }
  });
  it('sets minHeight on vertical grid and recovers ring size on short-to-tall resize', () => {
    expect(verticalMinHeight(0)).toBe(0);
    const tileMin =
      VERTICAL.minRing +
      2 * VERTICAL.padY +
      2 * VERTICAL.inner +
      Math.ceil(2 * VERTICAL.fontSize * VERTICAL.lineHeight);
    expect(verticalMinHeight(1)).toBe(tileMin);
    expect(verticalMinHeight(2)).toBe(2 * tileMin + VERTICAL.gap);
    expect(verticalMinHeight(6)).toBe(6 * tileMin + 5 * VERTICAL.gap);

    const sixEngines = panel('engines', [
      { label: 'postgres', detail: 'cnpg, 1 instances', value: '1 db' },
      { label: 'kv', detail: 'kv, 1 instances', value: '-' },
      { label: 'queue', detail: 'queue, 1 instances', value: '-' },
      { label: 'search', detail: 'search, 1 instances', value: '-' },
      { label: 'vector', detail: 'vector, 1 instances', value: '-' },
      { label: 'cache', detail: 'cache, 1 instances', value: '-' },
    ]);
    const sixModel = joinHoard({ engines: sixEngines });
    const w = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const h = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    const origRO = globalThis.ResizeObserver;
    let measuredHeight = 300;
    const observers: Array<() => void> = [];
    class FakeResizeObserver {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe() {
        observers.push(() =>
          this.cb(
            [{ contentRect: { width: 145, height: measuredHeight } } as ResizeObserverEntry],
            this as unknown as ResizeObserver
          )
        );
      }
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
    try {
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
        configurable: true,
        get: () => 145,
      });
      Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
        configurable: true,
        get: () => measuredHeight,
      });
      const { container } = view(sixModel, undefined, true);
      const grid = container.querySelector('[data-hoard-grid]') as HTMLElement;
      expect(getComputedStyle(grid).gridAutoRows).toBe('minmax(0, 1fr)');
      expect(getComputedStyle(grid).height).toBe('100%');
      expect(getComputedStyle(grid).minHeight).toBe(`${verticalMinHeight(6)}px`);
      const shortRings = [...container.querySelectorAll<HTMLElement>('[data-hoard-ring]')];
      expect(shortRings).toHaveLength(6);
      expect(shortRings[0].style.width || getComputedStyle(shortRings[0]).width).toBe(
        `${VERTICAL.minRing}px`
      );

      // Resize the same mounted instance from short (300 px) to tall (700 px).
      measuredHeight = 700;
      act(() => {
        for (const fire of observers) fire();
      });
      const tallExpected = verticalRingSize({ width: 145, height: 700 }, 6);
      expect(tallExpected).toBeGreaterThan(VERTICAL.minRing);
      const tallRings = [...container.querySelectorAll<HTMLElement>('[data-hoard-ring]')];
      expect(tallRings[0].style.width || getComputedStyle(tallRings[0]).width).toBe(
        `${tallExpected}px`
      );
      expect(getComputedStyle(grid).height).toBe('100%');
      expect(getComputedStyle(grid).minHeight).toBe(`${verticalMinHeight(6)}px`);
      cleanup();

      // Verify 1-engine and 2-engine short slots stay stable with minHeight.
      for (const [count, slotH] of [
        [1, 50],
        [2, 100],
      ] as const) {
        measuredHeight = slotH;
        const smallModel = joinHoard({
          engines: panel(
            'engines',
            Array.from({ length: count }, (_, i) => ({
              label: `eng-${i + 1}`,
              detail: 'kv, 1 instances',
              value: '1 db',
            }))
          ),
        });
        const mounted = view(smallModel, undefined, true);
        const smallGrid = mounted.container.querySelector('[data-hoard-grid]') as HTMLElement;
        expect(getComputedStyle(smallGrid).height).toBe('100%');
        expect(getComputedStyle(smallGrid).gridAutoRows).toBe('minmax(0, 1fr)');
        expect(getComputedStyle(smallGrid).minHeight).toBe(`${verticalMinHeight(count)}px`);
        const rings = [...mounted.container.querySelectorAll<HTMLElement>('[data-hoard-ring]')];
        expect(rings).toHaveLength(count);
        expect(rings[0].style.width || getComputedStyle(rings[0]).width).toBe(
          `${VERTICAL.minRing}px`
        );
        cleanup();
      }
    } finally {
      globalThis.ResizeObserver = origRO;
      if (w) Object.defineProperty(HTMLElement.prototype, 'clientWidth', w);
      if (h) Object.defineProperty(HTMLElement.prototype, 'clientHeight', h);
    }
  });
});

describe('HoardView', () => {
  const model = joinHoard({
    engines: engines(),
    clusters: clusters(),
    replication: replication('warn'),
  });

  it('draws one tile for each engine with its name, count and one section for each node', () => {
    const { container } = view(model);
    expect(container.querySelectorAll('[data-engine]')).toHaveLength(3);
    expect(
      container.querySelector('[data-engine="postgres"] [data-engine-count]')?.textContent
    ).toBe('13 dbs');
    expect(container.querySelector('[data-engine="kv"] [data-engine-count]')?.textContent).toBe(
      'no count'
    );
    expect(container.querySelectorAll('[data-engine="postgres"] [data-section]')).toHaveLength(3);
    expect(
      container
        .querySelector('[data-engine="postgres"] [data-section="n2"]')
        ?.getAttribute('data-section-status')
    ).toBe('warn');
    expect(container.querySelectorAll('[data-engine="postgres"] [data-primary-dot]')).toHaveLength(
      1
    );
    expect(
      container.querySelector('[data-engine="postgres"] [data-section="n2"] title')?.textContent
    ).toContain('n2');
  });

  it('draws a legend of the nodes and the summary, and no "more" row', () => {
    const { container } = view(model);
    expect([...container.querySelectorAll('[data-legend-node]')].map(n => n.textContent)).toEqual([
      'n1',
      'n2',
      'n3',
    ]);
    expect(container.querySelector('[data-hoard-summary]')?.textContent).toContain(
      '2 of 3 engines healthy, 13 databases'
    );
    expect(container.textContent).not.toMatch(/\+\s*\d+\s*more|\d+ more|Other/);
  });

  it('links each tile only to the HoardDB tab', () => {
    const { container } = view(model);
    const hrefs = [...container.querySelectorAll('a')].map(a => a.getAttribute('href'));
    expect(hrefs).toHaveLength(3);
    for (const h of hrefs) expect(h).toBe('/dashboards/ops/hoarddb');
  });

  it('has no link when the dashboard has no HoardDB tab', () => {
    const { container } = view(model, { base: '', dashboard: 'ops', tabs: [] });
    expect(container.querySelectorAll('a')).toHaveLength(0);
  });
});

const inst = (
  name: string,
  node: string,
  role: string,
  status = 'ok',
  reason?: string
): Record<string, unknown> => ({ name, node, role, status, ...(reason ? { reason } : {}) });

/** An engines panel with the live fields: a count and the instances for each row. */
const live = (critical = false) =>
  panel('engines', [
    {
      label: 'postgres',
      detail: 'cnpg, 3 instances',
      value: '14 dbs',
      status: critical ? 'warn' : 'ok',
      icon: { src: 'icons/pg.svg', alt: 'PostgreSQL' },
      count: { value: 14, unit: 'databases' },
      instances: [
        inst('db-1', 'node-a', 'primary'),
        inst('db-2', 'node-b', 'standby'),
        inst(
          'db-3',
          'node-c',
          'standby',
          critical ? 'critical' : 'ok',
          critical ? 'replication stopped' : undefined
        ),
      ],
    },
    {
      label: 'kv',
      detail: 'kv, 2 instances',
      value: '-',
      count: { value: 3, unit: 'namespaces' },
      instances: [inst('kv-0', 'node-a', 'primary'), inst('kv-1', 'node-b', 'replica')],
    },
    {
      label: 'objectstore',
      detail: 'single',
      value: '-',
      count: { value: 1, unit: 'buckets' },
      instances: [inst('os-0', 'node-a', 'single')],
    },
    {
      label: 'queue',
      detail: 'single',
      value: '-',
      count: { value: 2, unit: 'queues' },
      instances: [inst('q-0', 'node-a', 'single')],
    },
  ]);

describe('parsePanel: count and instances', () => {
  it('reads count and instances, and maps warning and critical', () => {
    const row = live(true).rows[0];
    expect(row.count).toEqual({ value: 14, unit: 'databases' });
    expect(row.instances?.map(i => [i.name, i.node, i.role, i.status, i.reason])).toEqual([
      ['db-1', 'node-a', 'primary', 'ok', undefined],
      ['db-2', 'node-b', 'standby', 'ok', undefined],
      ['db-3', 'node-c', 'standby', 'crit', 'replication stopped'],
    ]);
  });

  it('drops bad values and never throws', () => {
    const p = panel('engines', [
      {
        label: 'x',
        count: { value: 'many', unit: 'databases' },
        instances: [{ node: 'node-a' }, 7, { name: 'i-1', role: 'boss', status: 'fine' }],
      },
      { label: 'y', count: { value: -1, unit: 'queues' }, instances: [] },
      { label: 'z', count: 'five', instances: 'no' },
    ]);
    expect(p.rows[0].count).toBeUndefined();
    expect(p.rows[0].instances).toEqual([
      { name: 'i-1', node: '', role: 'unknown', status: 'unknown' },
    ]);
    expect(p.rows[1].count).toBeUndefined();
    expect(p.rows[1].instances).toBeUndefined();
    expect(p.rows[2].count).toBeUndefined();
    expect(p.rows[2].instances).toBeUndefined();
  });
});

describe('joinHoard with the live fields', () => {
  it('uses the count and one section for each instance, in the order of the source', () => {
    const m = joinHoard({ engines: live() });
    expect(m.engines.map(e => e.countText)).toEqual(['14 dbs', '3 ns', '1 bucket', '2 queues']);
    const pg = m.engines[0];
    expect(pg.fromInstances).toBe(true);
    expect(pg.nodes.map(n => [n.instance, n.name, n.role, n.primary, n.status])).toEqual([
      ['db-1', 'node-a', 'primary', true, 'ok'],
      ['db-2', 'node-b', 'standby', false, 'ok'],
      ['db-3', 'node-c', 'standby', false, 'ok'],
    ]);
    expect(m.engines[2].nodes[0].primary).toBe(true);
    expect(m.nodes).toEqual(['node-a', 'node-b', 'node-c']);
    expect(m.databases).toBe(14);
    expect(m.summary).toBe('4 of 4 engines healthy, 14 databases');
  });

  it('does not use the text join when the instances exist', () => {
    const m = joinHoard({
      engines: live(),
      clusters: clusters(),
      replication: replication('warn'),
      failback,
    });
    expect(m.engines[0].nodes.map(n => n.name)).toEqual(['node-a', 'node-b', 'node-c']);
    expect(m.engines[0].nodes.every(n => n.status === 'ok')).toBe(true);
  });

  it('makes the engine at least degraded when an instance is not ok', () => {
    const m = joinHoard({ engines: live(true) });
    const pg = m.engines[0];
    expect(pg.nodes[2].status).toBe('crit');
    expect(pg.nodes[2].note).toBe('replication stopped');
    expect(pg.status).toBe('warn');
    expect(pg.issue).toBe('db-3 on node-c down: replication stopped');
    expect(m.summary).toBe('3 of 4 engines healthy, 14 databases. Worst: postgres degraded');
    expect(m.summaryTitle).toContain('db-3 on node-c down: replication stopped');
    expect(m.nodeStatus['node-c']).toBe('crit');
  });

  it('raises an ok row to degraded for an instance that is not ok, and keeps a worse row status', () => {
    const rows = (rowStatus: string) =>
      panel('engines', [
        {
          label: 'kv',
          status: rowStatus,
          instances: [
            inst('kv-0', 'node-a', 'primary'),
            inst('kv-1', 'node-b', 'replica', 'unknown'),
          ],
        },
      ]);
    expect(joinHoard({ engines: rows('ok') }).engines[0].status).toBe('warn');
    expect(joinHoard({ engines: rows('crit') }).engines[0].status).toBe('crit');
  });

  it('formats the units', () => {
    expect(countText({ value: 1, unit: 'databases' })).toBe('1 db');
    expect(countText({ value: 0, unit: 'databases' })).toBe('0 dbs');
    expect(countText({ value: 1, unit: 'namespaces' })).toBe('1 ns');
    expect(countText({ value: 5, unit: 'buckets' })).toBe('5 buckets');
    expect(countText({ value: 2, unit: 'queues' })).toBe('2 queues');
    expect(countText({ value: 4, unit: 'streams' })).toBe('4 streams');
  });
});

describe('joinHoard without the live fields', () => {
  it('falls back to the value text, then to "no count"', () => {
    const m = joinHoard({
      engines: panel('engines', [
        { label: 'a', value: '13 dbs' },
        { label: 'b', value: '7 topics' },
        { label: 'c', value: '-' },
        { label: 'd', value: '' },
      ]),
    });
    expect(m.engines.map(e => e.countText)).toEqual(['13 dbs', '7 topics', 'no count', 'no count']);
    expect(m.engines.map(e => e.fromInstances)).toEqual([false, false, false, false]);
    expect(m.engines[0].databases).toBe(13);
  });

  it('keeps the count when only the count is missing, and the ring when only instances are missing', () => {
    const only = panel('engines', [
      {
        label: 'kv',
        detail: 'kv, 1 instances',
        count: { value: 3, unit: 'namespaces' },
        instances: [{ nothing: true }],
      },
    ]);
    const m = joinHoard({ engines: only });
    expect(m.engines[0].countText).toBe('3 ns');
    expect(m.engines[0].fromInstances).toBe(false);
    expect(m.engines[0].nodes.map(n => n.name)).toEqual(['instance 1']);
  });
});

describe('HoardView with the live fields', () => {
  it('shows the count under each icon and one coloured segment for each instance', () => {
    const { container } = view(joinHoard({ engines: live(true) }));
    const counts = [...container.querySelectorAll('[data-engine-count]')].map(n => n.textContent);
    expect(counts).toEqual(['14 dbs', '3 ns', '1 bucket', '2 queues']);
    const pg = container.querySelectorAll('[data-engine="postgres"] [data-section]');
    expect([...pg].map(n => n.getAttribute('data-section-status'))).toEqual(['ok', 'ok', 'crit']);
    expect(container.querySelectorAll('[data-engine="postgres"] [data-primary-dot]')).toHaveLength(
      1
    );
    expect(
      container.querySelectorAll('[data-engine="objectstore"] [data-primary-dot]')
    ).toHaveLength(1);
    expect(
      container.querySelector('[data-engine="postgres"]')?.getAttribute('data-engine-status')
    ).toBe('warn');
  });

  it('puts instance, node, role, status and reason in the segment tooltip and the icon tooltip', () => {
    const { container } = view(joinHoard({ engines: live(true) }));
    const seg = container.querySelector('[data-engine="postgres"] [data-instance="db-3"] title');
    expect(seg?.textContent).toBe(
      'postgres, instance db-3, node node-c, role standby, status down, reason: replication stopped'
    );
    const ok = container.querySelector('[data-engine="postgres"] [data-instance="db-1"] title');
    expect(ok?.textContent).toBe('postgres, instance db-1, node node-a, role primary, status ok');
    const icon = container.querySelector('[data-engine="postgres"] [data-ring-hit] title');
    expect(icon?.textContent).toContain('postgres: Degraded, 14 dbs');
    expect(icon?.textContent).toContain(
      'db-3, node node-c, role standby, status down, reason: replication stopped'
    );
    const m = joinHoard({ engines: live(true) });
    expect(icon?.textContent).toBe(engineTitle(m.engines[0]));
  });

  it('keeps the legend, the summary and no "more" or "Other" row', () => {
    const { container } = view(joinHoard({ engines: live(true) }));
    expect([...container.querySelectorAll('[data-legend-node]')].map(n => n.textContent)).toEqual([
      'node-a',
      'node-b',
      'node-c',
    ]);
    expect(container.querySelector('[data-hoard-summary]')?.textContent).toBe(
      '3 of 4 engines healthy, 14 databases. Worst: postgres degraded'
    );
    expect(container.textContent).not.toMatch(/\+\s*\d+\s*more|\d+ more|Other/);
  });

  it('shows recovering for warning instances with reason recovering while keeping warn status', () => {
    expect(nodeStatusWord('warn', 'recovering')).toBe('Recovering');
    expect(nodeStatusWord('warn', 'Recovering WAL')).toBe('Recovering');
    expect(nodeStatusWord('warn', 'replication lag')).toBe('Degraded');
    expect(nodeStatusWord('crit', 'recovering')).toBe('Down');

    const recoveringPanel = panel('engines', [
      {
        label: 'postgres',
        detail: 'cnpg, 3 instances',
        value: '14 dbs',
        status: 'warn',
        count: { value: 14, unit: 'databases' },
        instances: [
          inst('db-1', 'node-a', 'primary'),
          inst('db-2', 'node-b', 'standby'),
          inst('db-3', 'node-c', 'standby', 'warn', 'recovering'),
        ],
      },
      {
        label: 'kv',
        detail: 'kv, 2 instances',
        value: '-',
        count: { value: 3, unit: 'namespaces' },
        instances: [inst('kv-0', 'node-a', 'primary'), inst('kv-1', 'node-b', 'replica')],
      },
    ]);
    const m = joinHoard({ engines: recoveringPanel });
    expect(m.engines[0].status).toBe('warn');
    expect(m.engines[0].issue).toBe('db-3 on node-c recovering');
    expect(engineStatusWord(m.engines[0])).toBe('Recovering');

    const { container } = view(m);
    const seg = container.querySelector('[data-engine="postgres"] [data-instance="db-3"]');
    expect(seg?.getAttribute('data-section-status')).toBe('warn');
    expect(
      container.querySelector('[data-engine="postgres"]')?.getAttribute('data-engine-status')
    ).toBe('warn');
    expect(seg?.querySelector('title')?.textContent).toBe(
      'postgres, instance db-3, node node-c, role standby, status recovering'
    );
    const icon = container.querySelector('[data-engine="postgres"] [data-ring-hit] title');
    expect(icon?.textContent).toContain('postgres: Recovering, 14 dbs');
    expect(icon?.textContent).toContain('db-3, node node-c, role standby, status recovering');
    expect(icon?.textContent).not.toContain('reason: recovering');
    expect(
      container
        .querySelector('[data-engine="postgres"] svg[role="img"]')
        ?.getAttribute('aria-label')
    ).toContain('postgres: Recovering.');
    expect(container.querySelector('[data-hoard-summary]')?.textContent).toBe(
      '1 of 2 engines healthy, 14 databases. Worst: postgres recovering'
    );
  });

  it('keeps degraded for warning instances with another reason', () => {
    const lagPanel = panel('engines', [
      {
        label: 'postgres',
        detail: 'cnpg, 3 instances',
        value: '14 dbs',
        status: 'warn',
        count: { value: 14, unit: 'databases' },
        instances: [
          inst('db-1', 'node-a', 'primary'),
          inst('db-2', 'node-b', 'standby'),
          inst('db-3', 'node-c', 'standby', 'warn', 'replication lag'),
        ],
      },
    ]);
    const m = joinHoard({ engines: lagPanel });
    expect(m.engines[0].issue).toBe('db-3 on node-c degraded: replication lag');
    expect(engineStatusWord(m.engines[0])).toBe('Degraded');

    const { container } = view(m);
    const seg = container.querySelector('[data-engine="postgres"] [data-instance="db-3"]');
    expect(seg?.getAttribute('data-section-status')).toBe('warn');
    expect(seg?.querySelector('title')?.textContent).toBe(
      'postgres, instance db-3, node node-c, role standby, status degraded, reason: replication lag'
    );
    const icon = container.querySelector('[data-engine="postgres"] [data-ring-hit] title');
    expect(icon?.textContent).toContain('postgres: Degraded, 14 dbs');
    expect(icon?.textContent).toContain(
      'db-3, node node-c, role standby, status degraded, reason: replication lag'
    );
    expect(container.querySelector('[data-hoard-summary]')?.textContent).toBe(
      '0 of 1 engines healthy, 14 databases. Worst: postgres degraded'
    );
  });
});

describe('HoardDB status consistency (mo-gr15gn)', () => {
  it('evaluates isEngineHealthy and ringSectionStatus correctly', () => {
    expect(isEngineHealthy({ status: 'ok' })).toBe(true);
    expect(isEngineHealthy({ status: 'unknown' })).toBe(false);
    expect(isEngineHealthy({ status: 'warn' })).toBe(false);
    expect(isEngineHealthy({ status: 'crit' })).toBe(false);

    const allOk = [
      { name: 'node-a', status: 'ok' as const, primary: true },
      { name: 'node-b', status: 'ok' as const, primary: false },
    ];
    expect(ringSectionStatus({ status: 'ok', nodes: allOk }, 'ok')).toBe('ok');
    expect(ringSectionStatus({ status: 'unknown', nodes: allOk }, 'ok')).toBe('unknown');
    expect(ringSectionStatus({ status: 'warn', nodes: allOk }, 'ok')).toBe('warn');
    expect(ringSectionStatus({ status: 'crit', nodes: allOk }, 'ok')).toBe('crit');

    const oneBad = [
      { name: 'node-a', status: 'ok' as const, primary: true },
      { name: 'node-b', status: 'ok' as const, primary: false },
      { name: 'node-c', status: 'crit' as const, primary: false },
    ];
    expect(ringSectionStatus({ status: 'warn', nodes: oneBad }, 'ok')).toBe('ok');
    expect(ringSectionStatus({ status: 'warn', nodes: oneBad }, 'crit')).toBe('crit');
  });

  it('keeps unknown engine ring non-green when all instances report ok', () => {
    const p = panel('engines', [
      {
        label: 'engine-a',
        status: 'ok',
        instances: [inst('a-1', 'node-a', 'primary'), inst('a-2', 'node-b', 'standby')],
      },
      {
        label: 'engine-b',
        status: 'unknown',
        instances: [inst('b-1', 'node-a', 'primary'), inst('b-2', 'node-b', 'standby')],
      },
      {
        label: 'engine-c',
        status: 'ok',
        instances: [inst('c-1', 'node-a', 'single')],
      },
    ]);
    const m = joinHoard({ engines: p });
    expect(m.healthy).toBe(2);
    expect(m.engines[1].status).toBe('unknown');
    expect(m.engines[1].nodes.every(n => n.status === 'ok')).toBe(true);

    const { container } = view(m, undefined, true);
    expect(container.querySelector('[data-hoard-summary]')?.textContent).toBe('2 of 3 ok');

    const unknownSegs = [
      ...container.querySelectorAll('[data-engine="engine-b"] [data-section]'),
    ];
    expect(unknownSegs).toHaveLength(2);
    for (const seg of unknownSegs) {
      expect(seg.getAttribute('data-section-status')).toBe('unknown');
      expect(seg.getAttribute('opacity')).toBe('0.55');
      expect(seg.getAttribute('fill')).not.toMatch(/#2e7d32|#66bb6a/i);
      expect(seg.querySelector('title')?.textContent).toContain('status ok');
      expect(seg.querySelector('title')?.textContent).toContain('engine status unknown');
    }

    const greenRingCount = [...container.querySelectorAll('[data-engine]')].filter(tile => {
      const segs = [...tile.querySelectorAll('[data-section]')];
      return segs.length > 0 && segs.every(s => s.getAttribute('data-section-status') === 'ok');
    }).length;
    expect(greenRingCount).toBe(m.healthy);
  });

  it('keeps healthy peer segments green when another instance is degraded', () => {
    const p = panel('engines', [
      {
        label: 'engine-a',
        status: 'warn',
        instances: [
          inst('a-1', 'node-a', 'primary', 'ok'),
          inst('a-2', 'node-b', 'standby', 'ok'),
          inst('a-3', 'node-c', 'standby', 'crit', 'replication stopped'),
        ],
      },
    ]);
    const { container } = view(joinHoard({ engines: p }));
    const segs = [...container.querySelectorAll('[data-engine="engine-a"] [data-section]')];
    expect(segs.map(s => s.getAttribute('data-section-status'))).toEqual(['ok', 'ok', 'crit']);
    expect(segs[0].querySelector('title')?.textContent).not.toContain('engine status');
  });

  it('renders engine-level warn and crit rings in the engine colour when all instances report ok', () => {
    const p = panel('engines', [
      {
        label: 'engine-warn',
        status: 'warn',
        instances: [inst('w-1', 'node-a', 'primary'), inst('w-2', 'node-b', 'standby')],
      },
      {
        label: 'engine-crit',
        status: 'crit',
        instances: [inst('c-1', 'node-a', 'single')],
      },
    ]);
    const { container } = view(joinHoard({ engines: p }));
    const warnSegs = [
      ...container.querySelectorAll('[data-engine="engine-warn"] [data-section]'),
    ];
    expect(warnSegs.map(s => s.getAttribute('data-section-status'))).toEqual(['warn', 'warn']);
    for (const seg of warnSegs) {
      expect(seg.getAttribute('fill')).not.toMatch(/#2e7d32|#66bb6a/i);
      expect(seg.getAttribute('opacity')).toBe('1');
    }

    const critSegs = [
      ...container.querySelectorAll('[data-engine="engine-crit"] [data-section]'),
    ];
    expect(critSegs.map(s => s.getAttribute('data-section-status'))).toEqual(['crit']);
    expect(critSegs[0].getAttribute('fill')).not.toMatch(/#2e7d32|#66bb6a/i);
    expect(critSegs[0].getAttribute('opacity')).toBe('1');
  });

  it('propagates an unknown node status to the engine in the non-instance join path', () => {
    const m = joinHoard({
      engines: panel('engines', [
        { label: 'engine-a', detail: 'single, 2 instances', value: '2 dbs', status: 'ok' },
      ]),
      clusters: panel('clusters', [
        { label: 'engine-a', detail: 'nodes node-a, node-b, home node-a', value: '2/2', status: 'ok' },
      ]),
      replication: panel('replication', [
        { label: 'engine-a/rep-1', detail: 'node node-b', value: 'pending', status: 'unknown' },
      ]),
    });
    const eng = m.engines[0];
    expect(eng.fromInstances).toBe(false);
    expect(eng.nodes.find(n => n.name === 'node-b')?.status).toBe('unknown');
    expect(eng.status).toBe('unknown');
    expect(isEngineHealthy(eng)).toBe(false);
    expect(m.healthy).toBe(0);
  });
});
