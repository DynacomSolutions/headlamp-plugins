/* The centre tap rule (see `centreTap.tsx`) in every chart family of the dashboards. */
import { createTheme, ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentsSunburst } from '../ais/AgentsSunburst';
import { parsePanel } from '../panels/model';
import { centreAction, centreActionLabel, runCentreTap } from './centreTap';
import { SunburstChart } from './SunburstChart';
import { UsagePair } from './UsagePair';

afterEach(cleanup);

/** jsdom has no layout: give every box a size, so the focus view draws its rings. */
const client = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
const clientH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => 600,
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => 400,
  });
  return () => {
    if (client) Object.defineProperty(HTMLElement.prototype, 'clientWidth', client);
    if (clientH) Object.defineProperty(HTMLElement.prototype, 'clientHeight', clientH);
  };
});

const theme = createTheme({ palette: { mode: 'dark' } });
const wrap = (ui: React.ReactNode) => <ThemeProvider theme={theme}>{ui}</ThemeProvider>;

describe('centreAction', () => {
  it('clears a selection first, then goes up, then does nothing', () => {
    expect(centreAction(true, true)).toBe('clear');
    expect(centreAction(true, false)).toBe('clear');
    expect(centreAction(false, true)).toBe('up');
    expect(centreAction(false, false)).toBe('none');
    expect(centreAction(false)).toBe('none');
  });
  it('names the tap and runs only the matching callback', () => {
    expect(centreActionLabel('clear')).toBe('Clear the selection');
    expect(centreActionLabel('up')).toBe('Up one level');
    const calls: string[] = [];
    const clear = () => calls.push('clear');
    const up = () => calls.push('up');
    runCentreTap('clear', clear, up);
    runCentreTap('up', clear, up);
    runCentreTap('none', clear, up);
    expect(calls).toEqual(['clear', 'up']);
  });
});

const category = {
  capacity: 100,
  categories: [
    { key: 'a', label: 'Alpha', value: 40, children: [{ key: 'a1', label: 'A one', value: 40 }] },
    { key: 'b', label: 'Beta', value: 20 },
  ],
};
const centre = (c: HTMLElement) => c.querySelector('[data-centre-tap]') as Element | null;
const centreText = (c: HTMLElement) => c.querySelector('[data-sunburst-centre]')?.textContent ?? '';

describe('the category sunburst', () => {
  const draw = () =>
    render(wrap(<SunburstChart data={category} title="CPU" format={v => String(v)} kiosk />));

  it('has no centre button while nothing is selected', () => {
    const { container } = draw();
    expect(centre(container)).toBeNull();
  });
  it('clears the selection on a tap of the centre, back to the top level', () => {
    const { container } = draw();
    fireEvent.click(container.querySelector('[data-arc="category"][data-key="a"]') as Element);
    expect(centreText(container)).toContain('Alpha');
    const tap = centre(container) as Element;
    expect(tap.getAttribute('role')).toBe('button');
    expect(tap.getAttribute('aria-label')).toBe('Clear the selection');
    fireEvent.click(tap);
    expect(centreText(container)).toContain('CPU');
    expect(centreText(container)).not.toContain('Alpha');
    expect(centre(container)).toBeNull();
  });
  it('clears with the keyboard (Enter and Space)', () => {
    for (const key of ['Enter', ' ']) {
      const { container } = draw();
      fireEvent.click(container.querySelector('[data-arc="category"][data-key="b"]') as Element);
      fireEvent.keyDown(centre(container) as Element, { key });
      expect(centreText(container)).toContain('CPU');
      cleanup();
    }
  });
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
  rows: [row('claude', 'pool-a', 'red'), row('codex', 'pool-b', 'blue')],
});

describe('the node sunburst (the AIS agents chart)', () => {
  it('clears the selection on a tap of the centre', () => {
    const { container } = render(wrap(<AgentsSunburst agents={agents} swap={null} kiosk />));
    expect(centre(container)).toBeNull();
    const arc = container.querySelector('path[data-arc="node"]') as Element;
    fireEvent.click(arc);
    const before = centreText(container);
    const tap = centre(container) as Element;
    expect(tap.getAttribute('aria-label')).toBe('Clear the selection');
    fireEvent.click(tap);
    expect(centre(container)).toBeNull();
    expect(centreText(container)).not.toBe(before);
    expect(centreText(container)).toContain('Agents');
  });
});

const cat = (key: string, label: string, value: number) => ({ key, label, value });
const ring = (title: string) => ({
  title,
  format: (v: number) => `${v}`,
  data: {
    capacity: 100,
    categories: [cat('k8s', 'Kubernetes', 40)],
    nodes: [
      {
        key: 'node:worker-1',
        label: 'worker-1',
        capacity: 100,
        used: 40,
        categories: [cat('k8s', 'Kubernetes', 40)],
      },
    ],
  },
});

describe('the usage pair', () => {
  for (const focused of [false, true]) {
    it(`clears the selection on a tap of a centre (${focused ? 'focus view' : 'normal'})`, () => {
      const { container } = render(
        wrap(<UsagePair first={ring('CPU')} second={ring('Memory')} kiosk focused={focused} />)
      );
      expect(container.querySelectorAll('[data-centre-tap]')).toHaveLength(0);
      fireEvent.click(container.querySelector('path[data-arc="category"]') as Element);
      expect(container.querySelectorAll('[data-centre-tap]').length).toBeGreaterThan(0);
      fireEvent.click(container.querySelector('[data-centre-tap]') as Element);
      expect(container.querySelectorAll('[data-centre-tap]')).toHaveLength(0);
    });
  }
});
