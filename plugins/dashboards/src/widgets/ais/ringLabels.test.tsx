import { createTheme, ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { parsePanel } from '../panels/model';
import { agentPaint, contrastRatio } from './agentRings';
import { AgentsSunburst } from './AgentsSunburst';
import { agentsToSunburst } from './charts';
import { providerLogoKey } from './providerIcon';

afterEach(cleanup);

const row = (tool: string, fields: Record<string, unknown>) => ({
  label: tool,
  detail: 'x',
  value: '1h',
  status: 'ok',
  tool,
  ...fields,
});
const many = (n: number, tool: string, fields: Record<string, unknown>) =>
  Array.from({ length: n }, () => row(tool, fields));

// Four pools, so the fourth takes the orange pool colour. Idle agents and a long identity name.
const rows = [
  ...many(9, 'claude', { pool: 'pool-a', identity: 'red', identitySource: 'gateway-ledger' }),
  ...many(3, 'claude', {
    pool: 'pool-a',
    identity: null,
    identitySource: 'pod-idle',
    sessionIdentity: 'pool-session',
  }),
  ...many(4, 'codex', {
    pool: 'pool-b',
    identity: 'an-identity-with-a-very-long-name',
    identitySource: 'gateway-ledger',
  }),
  ...many(3, 'claude', { pool: 'pool-c', identity: 'c1', identitySource: 'gateway-ledger' }),
  ...many(6, 'claude', { pool: 'pool-d', identity: 'd1', identitySource: 'gateway-ledger' }),
  ...many(2, 'kimi', { pool: null, identity: 'solo', identitySource: 'config-dir' }),
];
const panel = parsePanel({
  version: 1,
  id: 'agents',
  title: 'Agents',
  status: 'ok',
  summary: '',
  stats: [],
  rows,
});

/** `rgb(r, g, b)` (as the DOM writes a colour) or `#rrggbb` as `#rrggbb`. */
const rgbHex = (c: string): string => {
  const m = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(c.trim());
  return m
    ? `#${[m[1], m[2], m[3]].map(v => Number(v).toString(16).padStart(2, '0')).join('')}`
    : c;
};

const draw = (mode: 'dark' | 'light') =>
  render(
    <ThemeProvider theme={createTheme({ palette: { mode } })}>
      <div style={{ width: 800, height: 600 }}>
        <AgentsSunburst agents={panel} swap={null} kiosk />
      </div>
    </ThemeProvider>
  );

describe('the ring labels of the agents sunburst', () => {
  it('never cuts a text with an ellipsis, and shows only whole names', () => {
    const { container } = draw('dark');
    const names = new Set(
      (agentsToSunburst(panel, null).nodes ?? []).flatMap(n => [
        n.label,
        ...n.categories.flatMap(c => [c.label, ...(c.children ?? []).map(k => k.label)]),
      ])
    );
    const shown = Array.from(container.querySelectorAll('svg[data-ring] text[data-ring-label]'));
    expect(shown.length).toBeGreaterThan(0);
    for (const t of shown) {
      expect(t.textContent).not.toMatch(/…|\.\.\./);
      expect(names.has(t.textContent ?? '')).toBe(true);
    }
  });

  it('shows idle agents as "Idle", not as "Identity not reported"', () => {
    const { container } = draw('dark');
    const ring = container.querySelector('svg[data-ring]')?.getAttribute('aria-label') ?? '';
    const arcs = Array.from(container.querySelectorAll('svg[data-ring] path[data-arc="category"]'));
    const labels = arcs.map(a => a.getAttribute('aria-label') ?? '');
    expect(labels.some(l => l.startsWith('pool-a > Idle: 3 agents'))).toBe(true);
    expect(labels.some(l => /not reported/.test(l))).toBe(false);
    expect(ring).not.toMatch(/not reported/);
  });

  it('shows no logo on a pool arc, whatever its name, and logos only on the provider ring', () => {
    for (const mode of ['dark', 'light'] as const) {
      const { container, unmount } = draw(mode);
      expect(
        container.querySelectorAll('g[data-label-arc="node"] svg[data-provider-icon]')
      ).toHaveLength(0);
      expect(
        container.querySelectorAll('g[data-label-arc="category"] svg[data-provider-icon]')
      ).toHaveLength(0);
      const providerLogos = container.querySelectorAll(
        'g[data-label-arc="child"] svg[data-provider-icon]'
      );
      expect(providerLogos.length).toBeGreaterThan(0);
      unmount();
    }
  });

  it('gives every provider arc its logo, with at least 3 to 1 contrast on every path', () => {
    for (const mode of ['dark', 'light'] as const) {
      const nodes = agentsToSunburst(panel, null).nodes ?? [];
      const paint = agentPaint(nodes, mode);
      const { container, unmount } = draw(mode);
      const groups = Array.from(container.querySelectorAll('g[data-label-arc="child"]'));
      expect(groups.length).toBeGreaterThan(0);
      let checked = 0;
      for (const g of groups) {
        const key = g.getAttribute('data-label-key') ?? '';
        const provider = key.slice(key.lastIndexOf('/') + 1);
        const fill = paint({
          kind: 'child',
          nodeKey: g.getAttribute('data-label-node') ?? '',
          categoryKey: key.slice(0, key.lastIndexOf('/')),
          key,
        })?.fill;
        expect(fill, key).toBeDefined();
        const icon = g.querySelector<SVGElement>('svg[data-provider-icon]');
        // A provider that has a logo must show it. An arc has a label only when its logo fits.
        expect(icon !== null, `${mode}: logo of ${provider} on ${key}`).toBe(
          providerLogoKey(provider) !== undefined
        );
        if (!icon) continue;
        const paths = Array.from(icon.querySelectorAll('path'));
        expect(paths.length).toBeGreaterThan(0);
        for (const p of paths) {
          const shown = p.getAttribute('fill') || icon.style.color;
          expect(
            contrastRatio(rgbHex(shown), fill as string),
            `${provider} on ${fill}`
          ).toBeGreaterThanOrEqual(3);
          checked += 1;
        }
      }
      expect(checked).toBeGreaterThan(0);
      unmount();
    }
  });

  it('keeps the centre text inside the hole, also for a very long pool name that is tapped', () => {
    const longRows = [
      ...many(5, 'claude', {
        pool: 'a-pool-with-a-very-long-name-that-cannot-fit-in-the-hole-of-the-ring',
        identity: 'an-identity-with-an-equally-long-name-for-the-test',
        identitySource: 'gateway-ledger',
      }),
      ...many(2, 'codex', { pool: 'pool-b', identity: 'red', identitySource: 'gateway-ledger' }),
    ];
    const longPanel = parsePanel({
      version: 1,
      id: 'agents',
      title: 'Agents',
      status: 'ok',
      summary: '',
      stats: [],
      rows: longRows,
    });
    const { container } = render(
      <ThemeProvider theme={createTheme({ palette: { mode: 'dark' } })}>
        <div style={{ width: 800, height: 600 }}>
          <AgentsSunburst agents={longPanel} swap={null} kiosk />
        </div>
      </ThemeProvider>
    );
    for (const key of ['a-pool-with-a-very-long-name-that-cannot-fit-in-the-hole-of-the-ring']) {
      fireEvent.click(
        container.querySelector(`path[data-arc="node"][data-key="${key}"]`) as Element
      );
      const lines = Array.from(container.querySelectorAll('[data-sunburst-centre] text'));
      expect(lines.length).toBeGreaterThan(0);
      for (const l of lines) {
        const font = Number(l.getAttribute('font-size'));
        const y = Number(l.getAttribute('y'));
        const half = ((l.textContent ?? '').length * font * 0.7) / 2;
        expect(Math.hypot(half, Math.abs(y) + font * 0.45)).toBeLessThanOrEqual(48);
        expect(l.textContent).not.toMatch(/…|\.\.\./);
      }
    }
  });
});
