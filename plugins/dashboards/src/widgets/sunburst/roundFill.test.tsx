import { createTheme, ThemeProvider } from '@mui/material/styles';
import { cleanup, render } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentsSunburst } from '../ais/AgentsSunburst';
import { parsePanel } from '../panels/model';
import { ROUND_MARGIN } from './shared';
import { SunburstChart } from './SunburstChart';

afterEach(cleanup);

/** jsdom has no layout: give the chart box a size, as a screen of this size would. */
const client = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
const clientH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
let box = { w: 466, h: 466 };
beforeEach(() => {
  box = { w: 466, h: 466 };
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => box.w,
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => box.h,
  });
  return () => {
    if (client) Object.defineProperty(HTMLElement.prototype, 'clientWidth', client);
    if (clientH) Object.defineProperty(HTMLElement.prototype, 'clientHeight', clientH);
  };
});

const row = (tool: string, pool: string, identity: string) => ({
  label: tool,
  detail: 'x',
  value: '1h',
  status: 'ok',
  tool,
  pool,
  identity,
  identitySource: 'gateway-ledger',
});
const agents = parsePanel({
  version: 1,
  id: 'agents',
  title: 'Agents',
  status: 'ok',
  summary: '',
  stats: [],
  rows: [
    row('claude', 'pool-a', 'red'),
    row('codex', 'pool-b', 'blue'),
    row('claude', 'pool-a', 'red'),
  ],
});

const theme = createTheme({ palette: { mode: 'dark' } });
const category = {
  capacity: 100,
  categories: [
    { key: 'a', label: 'Alpha', value: 40, children: [{ key: 'a1', label: 'A one', value: 40 }] },
    { key: 'b', label: 'Beta', value: 20 },
  ],
};

describe('the round focus view of a sunburst', () => {
  for (const [name, draw] of [
    [
      'node first',
      (round: boolean) => <AgentsSunburst agents={agents} swap={null} kiosk fillRound={round} />,
    ],
    [
      'category first',
      (round: boolean) => (
        <SunburstChart
          data={category}
          title="CPU"
          format={v => String(v)}
          kiosk
          fillRound={round}
        />
      ),
    ],
  ] as const) {
    it(`${name}: draws only the rings, at least 90% of the short side, with a margin`, () => {
      const { container } = render(<ThemeProvider theme={theme}>{draw(true)}</ThemeProvider>);
      expect(container.querySelector('ul')).toBeNull();
      expect(container.querySelector('p, caption')).toBeNull();
      expect(container.textContent).not.toMatch(/running on all cluster nodes/);
      const svg = container.querySelector('svg') as SVGElement;
      const d = parseFloat(svg.style.width);
      expect(d).toBe(466 - 2 * ROUND_MARGIN);
      expect(d).toBeGreaterThanOrEqual(0.9 * 466 - 2 * ROUND_MARGIN);
      expect(d).toBeLessThanOrEqual(466 - 2 * ROUND_MARGIN);
    });

    it(`${name}: uses the shorter side of a box that is not square`, () => {
      box = { w: 480, h: 320 };
      const { container } = render(<ThemeProvider theme={theme}>{draw(true)}</ThemeProvider>);
      expect(parseFloat((container.querySelector('svg') as SVGElement).style.width)).toBe(
        320 - 2 * ROUND_MARGIN
      );
    });

    it(`${name}: keeps the legend when it is not the round focus view`, () => {
      const { container } = render(<ThemeProvider theme={theme}>{draw(false)}</ThemeProvider>);
      expect(container.querySelector('ul')).not.toBeNull();
    });
  }

  it('keeps the caption of the agents sunburst when it is not the round focus view', () => {
    const { container } = render(
      <ThemeProvider theme={theme}>
        <AgentsSunburst agents={agents} swap={null} kiosk />
      </ThemeProvider>
    );
    expect(container.querySelector('ul')).not.toBeNull();
  });
});

describe('the focus view of a sunburst on a landscape screen', () => {
  const landscape = () => {
    box = { w: 480, h: 320 };
  };
  it('node first: has no legend, no caption and no text on the arcs', () => {
    landscape();
    const { container } = render(
      <ThemeProvider theme={theme}>
        <AgentsSunburst agents={agents} swap={null} kiosk focused />
      </ThemeProvider>
    );
    expect(container.querySelector('ul')).toBeNull();
    expect(container.querySelector('[data-legend-row]')).toBeNull();
    expect(container.textContent).not.toMatch(/running on all cluster nodes/);
    expect(container.querySelector('text[data-node-label]')).toBeNull();
    expect(container.querySelector('[data-ring-label]')).toBeNull();
  });
  it('category first: has no legend', () => {
    landscape();
    const { container } = render(
      <ThemeProvider theme={theme}>
        <SunburstChart data={category} title="CPU" format={v => String(v)} kiosk focused />
      </ThemeProvider>
    );
    expect(container.querySelector('ul')).toBeNull();
    expect(container.querySelector('[data-legend-group]')).toBeNull();
  });
  it('keeps the legend in the normal view', () => {
    landscape();
    const { container } = render(
      <ThemeProvider theme={theme}>
        <SunburstChart data={category} title="CPU" format={v => String(v)} kiosk />
      </ThemeProvider>
    );
    expect(container.querySelector('[data-legend-group]')).not.toBeNull();
  });
});

