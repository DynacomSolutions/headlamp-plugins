/*
 * The model behind the work in flight widget (`work.inflight`). The agent panel `work-in-flight`
 * sends one item row for each agent thread that is not idle, already in the right order (failed
 * first, then waiting, then running, the longest first). The `meta` of a row holds the thread
 * state, the node and the ISO time since the thread is in that state. This file turns that into a
 * model and also holds the age text and the row budget of a box with no scrollbar.
 */
import type { PanelModel, PanelRow, PanelRowIcon, PanelStatus, Stat } from '../panels/model';

export interface WorkItem {
  key: string;
  /** The key of the thread inside its node, and of its parent thread ('' for a top-level thread). */
  id: string;
  parentId: string;
  node: string;
  /** The state word of the agent: `running`, `waiting` or `failed`. */
  state: string;
  title: string;
  reason: string;
  status: PanelStatus;
  /** The project of the thread: its id and title, and the icon path of its project. */
  projectId: string;
  projectTitle: string;
  icon?: PanelRowIcon;
  /** How long the thread is in this state, for example `97 min`. */
  age: string;
}

/** A thread with the delegated children that sit under it. */
export interface WorkNode {
  item: WorkItem;
  children: WorkNode[];
}

/** Level 1 of the tree: a project, its counts and its threads. */
export interface WorkProject {
  key: string;
  title: string;
  icon?: PanelRowIcon;
  running: number;
  waiting: number;
  failed: number;
  roots: WorkNode[];
}

export interface WorkModel {
  stats: Stat[];
  items: WorkItem[];
  projects: WorkProject[];
  summary: string;
  status: PanelStatus;
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** "now", "97 min", "10 h", "32 d". Empty for a time that is missing or in the future. */
export function formatAge(since: string | undefined, now: number): string {
  const t = since ? Date.parse(since) : NaN;
  if (!Number.isFinite(t)) return '';
  const ms = now - t;
  if (ms < 0) return '';
  if (ms < MIN) return 'now';
  if (ms < 120 * MIN) return `${Math.floor(ms / MIN)} min`;
  if (ms < 48 * HOUR) return `${Math.floor(ms / HOUR)} h`;
  return `${Math.floor(ms / DAY)} d`;
}

/** The name of the group of threads that tell no project. */
export const NO_PROJECT = 'No project';

/**
 * The tree: projects, then their threads in the order of the agent (failed first, then waiting, then
 * running, the longest first), with a delegated child under its parent thread. A child whose parent
 * is not in the list (idle, settled, or on another node) stays at the top of its project. Projects
&, then those with waiting threads, then those with running ones.
 */
export function buildTree(items: WorkItem[]): WorkProject[] {
  const projects = new Map<string, WorkProject>();
  for (const item of items) {
    const key = item.projectTitle || item.projectId || '';
    let project = projects.get(key);
    if (!project) {
      project = { key, title: item.projectTitle || item.projectId || NO_PROJECT, icon: undefined, running: 0, waiting: 0, failed: 0, roots: [] };
      projects.set(key, project);
    }
    if (!project.icon && item.icon) project.icon = item.icon;
    if (item.state === 'running' || item.state === 'waiting' || item.state === 'failed') project[item.state] += 1;
  }
  for (const [key, project] of projects) {
    const list: WorkNode[] = items.filter(i => (i.projectTitle || i.projectId || '') === key).map(item => ({ item, children: [] }));
    const nodes = new Map<string, WorkNode>();
    for (const n of list) if (n.item.id) nodes.set(`${n.item.node}\0${n.item.id}`, n);
    const taken = new Set<WorkNode>();
    for (const n of list) {
      const parent = n.item.parentId ? nodes.get(`${n.item.node}\0${n.item.parentId}`) : undefined;
      // A thread is never its own ancestor: a parent loop keeps the threads at the top.
      if (parent && parent !== n && !isAncestor(n, parent, nodes)) {
        parent.children.push(n);
        taken.add(n);
      }
    }
    project.roots = list.filter(n => !taken.has(n));
  }
  return Array.from(projects.values()).sort(
    (a, b) => b.failed - a.failed || b.waiting - a.waiting || b.running - a.running || a.title.localeCompare(b.title)
  );
}

/** True when `maybe` sits below `node` already (so adding `node` below `maybe` would make a loop). */
function isAncestor(node: WorkNode, maybe: WorkNode, nodes: Map<string, WorkNode>): boolean {
  const seen = new Set<WorkNode>();
  for (let cur: WorkNode | undefined = maybe; cur && !seen.has(cur); ) {
    if (cur === node) return true;
    seen.add(cur);
    cur = cur.item.parentId ? nodes.get(`${cur.item.node}\0${cur.item.parentId}`) : undefined;
  }
  return false;
}

/** One visible line of the tree, top to bottom. */
export type WorkLine =
  | { kind: 'project'; key: string; project: WorkProject }
  | { kind: 'thread'; key: string; item: WorkItem; depth: number; hasChildren: boolean };

export const projectKey = (p: WorkProject): string => `p:${p.key}`;
export const nodeKey = (n: WorkNode): string => `t:${n.item.node}:${n.item.id || n.item.key}`;

/** The lines to draw. A folded project or thread hides everything under it. */
export function flattenTree(projects: WorkProject[], folded: ReadonlySet<string>): WorkLine[] {
  const out: WorkLine[] = [];
  const walk = (nodes: WorkNode[], depth: number): void => {
    for (const n of nodes) {
      const key = nodeKey(n);
      out.push({ kind: 'thread', key, item: n.item, depth, hasChildren: n.children.length > 0 });
      if (n.children.length > 0 && !folded.has(key)) walk(n.children, depth + 1);
    }
  };
  for (const p of projects) {
    out.push({ kind: 'project', key: projectKey(p), project: p });
    if (!folded.has(projectKey(p))) walk(p.roots, 0);
  }
  return out;
}

export function joinWork(panel: PanelModel | null | undefined, now: number = Date.now()): WorkModel {
  const rows: PanelRow[] = panel?.rows ?? [];
  const items = rows
    .filter(r => r.meta?.kind === 'item')
    .map(
      (r, i): WorkItem => ({
        key: `${i}:${r.label}`,
        id: r.meta?.threadId ?? '',
        parentId: r.meta?.parentId ?? '',
        node: r.meta?.node ?? '',
        state: r.meta?.state ?? '',
        title: r.label,
        reason: r.detail,
        status: r.status,
        projectId: r.meta?.projectId ?? '',
        projectTitle: r.meta?.projectTitle ?? '',
        icon: r.icon,
        age: formatAge(r.meta?.since, now),
      })
    );
  return { stats: (panel?.stats ?? []).slice(0, 3), items, projects: buildTree(items), summary: panel?.summary ?? '', status: panel?.status ?? 'unknown' };
}

/** The height of one row and of the "+N more" line, in px. */
export const ITEM_HEIGHT = 42;
export const MORE_HEIGHT = 22;

/**
 * How many of `total` rows fit in `available` px, with no scrollbar. When not all rows fit, the
 * last line is "+N more", so it takes room too.
 */
export function visibleRows(total: number, available: number, itemHeight = ITEM_HEIGHT, moreHeight = MORE_HEIGHT): number {
  if (total * itemHeight <= available) return total;
  return Math.max(0, Math.floor((available - moreHeight) / itemHeight));
}
