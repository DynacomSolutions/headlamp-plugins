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
import { formatAge, joinWork, rowBudget } from './join';
import { WorkView } from './WorkView';

afterEach(cleanup);

const NOW = Date.parse('2026-12-12T12:00:00Z');
const ago = (ms: number): string => new Date(NOW - ms).toISOString();
const MIN = 60_000;
const H = 60 * MIN;
const D = 24 * H;

const head = (section: string, counts: string, state = 'ok') => ({
  label: section,
  detail: '',
  value: '',
  status: 'ok',
  meta: { kind: 'section', section, state, counts },
});
const item = (section: string, label: string, detail: string, since: string, status = 'warn', value = '') => ({
  label,
  detail,
  value,
  status,
  meta: { kind: 'item', section, state: 'x', since },
});

const panel = (rows: unknown[], stats: unknown[] = []) =>
  parsePanel({ version: 1, id: 'work-in-flight', title: 'Work in flight', status: 'warn', summary: 'T3, GitHub and TASKS.md; oldest first', stats, rows });

const FULL = panel(
  [
    head('threads', '21|10|1'),
    item('threads', 'Glasshaven browser design', 'failed', ago(10 * H), 'crit'),
    item('threads', 'Resume stalled board', 'waiting on 2 background tasks', ago(97 * MIN)),
    head('prs', '126|41|20'),
    item('prs', 'app #872', 'green, not merged', ago(32 * D)),
    item('prs', 'app #947', 'CI failing', ago(24 * D), 'crit'),
    head('boards', '245|64'),
    item('boards', 'tap', 'lab devices, runner group, +170', '', 'warn', '172'),
  ],
  [
    { label: 'Waiting', value: '10', status: 'warn' },
    { label: 'Failed', value: '1', status: 'crit' },
    { label: 'Green PRs', value: '41', status: 'warn' },
    { label: 'On you', value: '245', status: 'warn' },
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
  it('builds the three sections with counts, ages and the board count', () => {
    const m = joinWork(FULL, NOW);
    expect(m.sections.map(s => s.counts)).toEqual([
      '21 running · 10 waiting · 1 failed',
      '126 open · 41 green · 20 failing',
      '245 in 64 boards',
    ]);
    expect(m.sections[0]!.items.map(i => [i.label, i.right])).toEqual([
      ['Glasshaven browser design', '10 h'],
      ['Resume stalled board', '97 min'],
    ]);
    expect(m.sections[1]!.items.map(i => i.right)).toEqual(['32 d', '24 d']);
    expect(m.sections[2]!.items[0]!.right).toBe('172');
    expect(m.stats.map(s => s.value)).toEqual(['10', '1', '41', '245']);
  });

  it('shows No data for a section whose source failed, never 0', () => {
    const m = joinWork(panel([head('threads', '||', 'nodata'), head('prs', '3|1|0'), head('boards', '||', 'nodata')]), NOW);
    expect(m.sections.map(s => s.counts)).toEqual(['No data', '3 open · 1 green · 0 failing', 'No data']);
    expect(m.sections[0]!.ok).toBe(false);
    expect(m.sections[0]!.items).toEqual([]);
  });

  it('treats a missing header and a missing panel as no data', () => {
    expect(joinWork(panel([]), NOW).sections.every(s => s.counts === 'No data')).toBe(true);
    expect(joinWork(null, NOW).sections.every(s => !s.ok)).toBe(true);
  });

  it('keeps the order the agent sent (oldest first)', () => {
    const m = joinWork(FULL, NOW);
    expect(m.sections[1]!.items.map(i => i.label)).toEqual(['app #872', 'app #947']);
  });
});

describe('rowBudget', () => {
  it('gives every section with items one row, then the rest round by round', () => {
    expect(rowBudget([5, 1, 9], 3 * 28 + 6 * 42)).toEqual([3, 1, 2]);
    expect(rowBudget([5, 0, 9], 3 * 28 + 4 * 42)).toEqual([2, 0, 2]);
  });
  it('shows every row when they fit, and none when only headers fit', () => {
    expect(rowBudget([1, 2, 1], 10_000)).toEqual([1, 2, 1]);
    expect(rowBudget([4, 4, 4], 3 * 28)).toEqual([0, 0, 0]);
  });
});

describe('WorkView', () => {
  const view = (fit: boolean) =>
    render(
      <ThemeProvider theme={createTheme({ palette: { mode: 'dark' } })}>
        <WorkView model={joinWork(FULL, NOW)} fit={fit} />
      </ThemeProvider>
    );

  it('draws plain text only: no link, no new window', () => {
    const { container } = view(false);
    expect(container.querySelectorAll('a, [href], [target]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-work-section]')).toHaveLength(3);
    expect(container.querySelectorAll('[data-work-item]')).toHaveLength(5);
    expect(container.textContent).toContain('21 running · 10 waiting · 1 failed');
    expect(container.textContent).toContain('waiting on 2 background tasks');
  });

  it('draws No data in a section and its tile text', () => {
    const m = joinWork(panel([head('threads', '||', 'nodata'), head('prs', '3|1|0'), head('boards', '1|1'), item('boards', 'tap', 'x', '', 'warn', '1')], [{ label: 'Waiting', value: 'No data', status: 'unknown' }]), NOW);
    const { container } = render(
      <ThemeProvider theme={createTheme({ palette: { mode: 'dark' } })}>
        <WorkView model={m} fit={false} />
      </ThemeProvider>
    );
    expect(container.querySelector('[data-work-section="threads"]')!.textContent).toContain('No data');
    expect(container.querySelector('[data-work-section="threads"]')!.textContent).not.toMatch(/\b0\b/);
    expect(container.textContent).toContain('No data');
  });
});
