import { createTheme, ThemeProvider } from '@mui/material/styles';
import { cleanup, render } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: vi.fn(), clusterRequest: vi.fn() },
  ConfigStore: class {
    useConfig() {
      return () => undefined;
    }
  },
}));

import { parsePanel } from '../panels/model';
import { formatAge, joinWork, visibleRows } from './join';
import { WorkView } from './WorkView';

afterEach(cleanup);

const NOW = Date.parse('2026-12-12T12:00:00Z');
const ago = (ms: number): string => new Date(NOW - ms).toISOString();
const MIN = 60_000;
const H = 60 * MIN;
const D = 24 * H;

const item = (label: string, node: string, detail: string, since: string, status = 'warn') => ({
  label,
  detail,
  value: '',
  status,
  meta: { kind: 'item', state: 'x', node, since },
});

const panel = (rows: unknown[], stats: unknown[] = []) =>
  parsePanel({ version: 1, id: 'work-in-flight', title: 'Work in flight', status: 'warn', summary: 'Agent threads', stats, rows });

const FULL = panel(
  [
    item('Design review', 'node-a', 'failed', ago(10 * H), 'crit'),
    item('Resume stalled board', 'node-b', 'waiting on 2 background tasks', ago(97 * MIN)),
    item('Build plugin', 'node-a', '', ago(30 * MIN), 'ok'),
  ],
  [
    { label: 'Running', value: '1', status: 'ok' },
    { label: 'Waiting', value: '1', status: 'warn' },
    { label: 'Failed', value: '1', status: 'crit' },
  ]
);

describe('formatAge', () => {
  it('uses minutes, hours and days', () => {
    expect(formatAge(ago(10_000), NOW)).toBe('now');
    expect(formatAge(ago(97 * MIN), NOW)).toBe('97 min');
    expect(formatAge(ago(119 * MIN), NOW)).toBe('119 min');
    expect(formatAge(ago(120 * MIN), NOW)).toBe('2 h');
    expect(formatAge(ago(47 * H), NOW)).toBe('47 h');
    expect(formatAge(ago(48 * H), NOW)).toBe('2 d');
    expect(formatAge(ago(32 * D + H), NOW)).toBe('32 d');
  });
  it('is empty for a missing, bad or future time', () => {
    expect(formatAge('', NOW)).toBe('');
    expect(formatAge(undefined, NOW)).toBe('');
    expect(formatAge('not a time', NOW)).toBe('');
    expect(formatAge(new Date(NOW + 5 * MIN).toISOString(), NOW)).toBe('');
  });
});

describe('joinWork', () => {
  it('keeps the order of the agent and adds node, reason and age', () => {
    const m = joinWork(FULL, NOW);
    expect(m.items.map(i => [i.title, i.node, i.reason, i.age])).toEqual([
      ['Design review', 'node-a', 'failed', '10 h'],
      ['Resume stalled board', 'node-b', 'waiting on 2 background tasks', '97 min'],
      ['Build plugin', 'node-a', '', '30 min'],
    ]);
    expect(m.stats.map(s => s.value)).toEqual(['1', '1', '1']);
  });

  it('keeps the No data tiles and has no rows for a missing panel', () => {
    const m = joinWork(panel([], [{ label: 'Running', value: 'No data', status: 'unknown' }]), NOW);
    expect(m.stats[0]!.value).toBe('No data');
    expect(m.items).toEqual([]);
    expect(joinWork(null, NOW).items).toEqual([]);
  });
});

describe('visibleRows', () => {
  it('shows every row when they fit', () => {
    expect(visibleRows(3, 3 * 42)).toBe(3);
    expect(visibleRows(0, 0)).toBe(0);
  });
  it('keeps room for the +N more line when rows are cut', () => {
    expect(visibleRows(20, 10 * 42)).toBe(9);
    expect(visibleRows(5, 10)).toBe(0);
  });
});

describe('WorkView', () => {
  const view = (fit: boolean, model = joinWork(FULL, NOW)) =>
    render(
      <ThemeProvider theme={createTheme({ palette: { mode: 'dark' } })}>
        <WorkView model={model} fit={fit} />
      </ThemeProvider>
    );

  it('draws plain text only: no link, no new window', () => {
    const { container } = view(false);
    expect(container.querySelectorAll('a, [href], [target]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-work-item]')).toHaveLength(3);
    expect(container.textContent).toContain('node-b · waiting on 2 background tasks');
    expect(container.querySelector('[data-work-more]')).toBeNull();
  });

  it('draws No data in the tiles', () => {
    const m = joinWork(panel([], [{ label: 'Running', value: 'No data', status: 'unknown' }]), NOW);
    const { container } = view(false, m);
    expect(container.textContent).toContain('No data');
    expect(container.querySelectorAll('[data-work-item]')).toHaveLength(0);
  });
});
