/*
 * The model behind the work in flight widget (`work.inflight`). The agent panel `work-in-flight`
 * sends one item row for each agent thread that is not idle, already in the right order (failed
 * first, then waiting, then running, the longest first). The `meta` of a row holds the thread
 * state, the node and the ISO time since the thread is in that state. This file turns that into a
 * model and also holds the age text and the row budget of a box with no scrollbar.
 */
import type { PanelModel, PanelRow, PanelStatus, Stat } from '../panels/model';

export interface WorkItem {
  key: string;
  title: string;
  node: string;
  reason: string;
  status: PanelStatus;
  /** How long the thread is in this state, for example `97 min`. */
  age: string;
}

export interface WorkModel {
  stats: Stat[];
  items: WorkItem[];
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

export function joinWork(panel: PanelModel | null | undefined, now: number = Date.now()): WorkModel {
  const rows: PanelRow[] = panel?.rows ?? [];
  const items = rows
    .filter(r => r.meta?.kind === 'item')
    .map(
      (r, i): WorkItem => ({
        key: `${i}:${r.label}`,
        title: r.label,
        node: r.meta?.node ?? '',
        reason: r.detail,
        status: r.status,
        age: formatAge(r.meta?.since, now),
      })
    );
  return { stats: (panel?.stats ?? []).slice(0, 3), items, summary: panel?.summary ?? '', status: panel?.status ?? 'unknown' };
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
