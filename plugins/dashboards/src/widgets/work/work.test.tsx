import { createTheme, ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render } from '@testing-library/react';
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
import { flattenTree, formatAge, joinWork } from './join';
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

describe('WorkView', () => {
  const view = (compact = false, model = joinWork(FULL, NOW)) =>
    render(
      <ThemeProvider theme={createTheme({ palette: { mode: 'dark' } })}>
        <WorkView model={model} compact={compact} />
      </ThemeProvider>
    );

  it('draws plain text only inside a vertical ScrollArea with horizontal overflow clipped', () => {
    const { container } = view(false);
    expect(container.querySelectorAll('a, [href], [target]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-work-item]')).toHaveLength(3);
    expect(container.textContent).toContain('node-b · waiting on 2 background tasks');
    expect(container.querySelector('[data-work-more]')).toBeNull();
    const area = container.querySelector('[data-scroll-area]') as HTMLElement;
    expect(area).not.toBeNull();
    expect(area.getAttribute('aria-label')).toBe('Work in flight');
    expect(getComputedStyle(area).overflowY).toBe('auto');
    expect(getComputedStyle(area).overflowX).toBe('hidden');
    const list = area.firstElementChild as HTMLElement;
    expect(list.hasAttribute('data-work-list')).toBe(true);
    expect(getComputedStyle(list).minWidth).toMatch(/^0(px)?$/);
    expect(getComputedStyle(list).overflowX).toBe('hidden');
  });

  it('keeps all rows scrollable in compact/kiosk mode with no +N more cutoff', () => {
    const many = panel(
      Array.from({ length: 25 }, (_, i) =>
        item(`Long running task ${i + 1}`, 'worker-1', 'waiting on check', ago((i + 1) * MIN))
      )
    );
    const { container } = view(true, joinWork(many, NOW));
    expect(container.querySelector('[data-scroll-area]')).not.toBeNull();
    expect(container.querySelectorAll('[data-work-item]')).toHaveLength(25);
    expect(container.querySelector('[data-work-more]')).toBeNull();
  });

  it('draws No data in the tiles', () => {
    const m = joinWork(panel([], [{ label: 'Running', value: 'No data', status: 'unknown' }]), NOW);
    const { container } = view(false, m);
    expect(container.textContent).toContain('No data');
    expect(container.querySelectorAll('[data-work-item]')).toHaveLength(0);
  });
});

const thread = (
  id: string,
  title: string,
  state: 'running' | 'waiting' | 'failed',
  project: string,
  extra: { parent?: string; node?: string; since?: string; icon?: boolean } = {}
) => ({
  label: title,
  detail: '',
  value: '',
  status: state === 'failed' ? 'crit' : state === 'waiting' ? 'warn' : 'ok',
  ...(extra.icon === false ? {} : { icon: { src: `icons/work/n1/${project}.svg`, alt: project } }),
  meta: {
    kind: 'item',
    state,
    node: extra.node ?? 'n1',
    since: extra.since ?? ago(H),
    threadId: id,
    projectId: project,
    projectTitle: `Project ${project}`,
    parentId: extra.parent ?? '',
  },
});

const TREE = panel([
  thread('f1', 'Failed in B', 'failed', 'b'),
  thread('w1', 'Wait in A', 'waiting', 'a'),
  thread('r1', 'Run in A', 'running', 'a'),
  thread('c1', 'Child of run', 'running', 'a', { parent: 'r1' }),
  thread('c2', 'Grandchild', 'running', 'a', { parent: 'c1' }),
  thread('o1', 'Orphan child', 'running', 'b', { parent: 'gone' }),
]);

describe('work tree', () => {
  it('groups threads by project, worst project first, and counts each state', () => {
    const m = joinWork(TREE, NOW);
    expect(m.projects.map(p => [p.title, p.failed, p.waiting, p.running])).toEqual([
      ['Project b', 1, 0, 1],
      ['Project a', 0, 1, 3],
    ]);
    expect(m.projects[0]!.icon).toEqual({ src: 'icons/work/n1/b.svg', alt: 'b' });
  });

  it('keeps the agent order in a project and nests delegated children under their parent', () => {
    const m = joinWork(TREE, NOW);
    const a = m.projects.find(p => p.key === 'Project a')!;
    expect(a.roots.map(n => n.item.title)).toEqual(['Wait in A', 'Run in A']);
    const run = a.roots[1]!;
    expect(run.children.map(n => n.item.title)).toEqual(['Child of run']);
    expect(run.children[0]!.children.map(n => n.item.title)).toEqual(['Grandchild']);
    // A child whose parent is not in the list stays at the top of its project.
    expect(m.projects[0]!.roots.map(n => n.item.title)).toEqual(['Failed in B', 'Orphan child']);
  });

  it('never loops on a parent cycle and puts a thread with no project in No project', () => {
    const m = joinWork(
      panel([
        thread('x', 'X', 'running', 'p', { parent: 'y' }),
        thread('y', 'Y', 'running', 'p', { parent: 'x' }),
        { ...thread('z', 'Z', 'waiting', '', { icon: false }), meta: { kind: 'item', state: 'waiting', node: 'n1', since: '', threadId: 'z', parentId: '' } },
      ]),
      NOW
    );
    const p = m.projects.find(q => q.key === 'Project p')!;
    expect(flattenTree([p], new Set()).filter(l => l.kind === 'thread')).toHaveLength(2);
    expect(m.projects.find(q => q.title === 'No project')!.waiting).toBe(1);
  });

  it('hides the lines under a folded project or thread', () => {
    const m = joinWork(TREE, NOW);
    const all = flattenTree(m.projects, new Set());
    expect(all.filter(l => l.kind === 'project')).toHaveLength(2);
    expect(all.filter(l => l.kind === 'thread')).toHaveLength(6);
    expect(flattenTree(m.projects, new Set(['p:Project a'])).filter(l => l.kind === 'thread')).toHaveLength(2);
    expect(flattenTree(m.projects, new Set(['t:n1:r1'])).filter(l => l.kind === 'thread')).toHaveLength(4);
  });

  const view = (compact = false) =>
    render(
      <ThemeProvider theme={createTheme({ palette: { mode: 'dark' } })}>
        <WorkView model={joinWork(TREE, NOW)} compact={compact} />
      </ThemeProvider>
    );

  it('draws projects with counts, indents children and folds on a click, with plain text only', () => {
    const { container } = view(false);
    expect(container.querySelectorAll('a, [href], [target]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-work-project]')).toHaveLength(2);
    expect(container.querySelector('[data-work-project-counts]')!.textContent).toBe('1 failed · 1 running');
    const depths = Array.from(container.querySelectorAll('[data-work-item]')).map(e => e.getAttribute('data-work-depth'));
    expect(depths).toEqual(['0', '0', '0', '0', '1', '2']);
    expect(container.textContent).toContain('n1');
    fireEvent.click(container.querySelector('button[aria-label="Fold Project a"]')!);
    expect(container.querySelectorAll('[data-work-item]')).toHaveLength(2);
    expect(container.querySelector('button[aria-label="Expand Project a"]')!.getAttribute('aria-expanded')).toBe('false');
  });

  it('indents one 14px step for each tree level, as the runner pools tree does', () => {
    const { container } = view(false);
    expect(getComputedStyle(container.querySelector('[data-work-project]')!).paddingLeft).toBe('0px');
    const pads = Array.from(container.querySelectorAll('[data-work-item]')).map(e => getComputedStyle(e).paddingLeft);
    expect(pads).toEqual(['14px', '14px', '14px', '14px', '28px', '42px']);
  });

  it('shows a letter when the project icon is not loaded', () => {
    const { container } = view(false);
    expect(container.querySelector('[data-work-project-icon]')!.textContent).toBe('P');
  });
});
