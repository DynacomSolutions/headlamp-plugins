import { createTheme, ThemeProvider } from '@mui/material/styles';
import { cleanup, render } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { parsePanel } from '../panels/model';
import { agentPaint, contrastRatio } from './agentRings';
import { AgentsSunburst } from './AgentsSunburst';
import { agentsToSunburst } from './charts';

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
    sessionIdentity: 'claude-pool',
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

  it('draws a provider logo in a colour that has at least 3 to 1 contrast with its arc', () => {
    for (const mode of ['dark', 'light'] as const) {
      const nodes = agentsToSunburst(panel, null).nodes ?? [];
      const paint = agentPaint(nodes, mode);
      const { container, unmount } = draw(mode);
      for (const g of Array.from(container.querySelectorAll('g[data-label-arc="child"]'))) {
        const fill = paint({
          kind: 'child',
          nodeKey: g.getAttribute('data-label-node') ?? '',
          categoryKey: (g.getAttribute('data-label-key') ?? '').split('/')[0],
          key: g.getAttribute('data-label-key') ?? '',
        })?.fill;
        const icon = g.querySelector<SVGElement>('svg[data-provider-icon]');
        if (!icon || !fill) continue;
        // A path with its own fill, else the ink of the logo (`currentColor`).
        const shown = icon.querySelector('path')?.getAttribute('fill') || icon.style.color;
        expect(contrastRatio(rgbHex(shown), fill)).toBeGreaterThanOrEqual(3);
      }
      unmount();
    }
  });
});
