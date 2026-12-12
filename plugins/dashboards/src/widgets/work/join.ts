/*
 * The model behind the work in flight widget (`work.inflight`). The agent panel `work-in-flight`
 * sends one header row for each of three sections (agent threads, pull requests, board rows blocked
 * on the owner) and the item rows of each, oldest first. The `meta` of a row says which section it
 * belongs to. This file turns that into a model and also holds the age text and the row budget of a
 * box with no scrollbar. A section whose source failed has `state: nodata`: it shows "No data" and
 * never a 0.
 */
import type { PanelModel, PanelRow, PanelStatus, Stat } from '../panels/model';

export type SectionId = 'threads' | 'prs' | 'boards';

export interface WorkItem {
  key: string;
  label: string;
  detail: string;
  status: PanelStatus;
  /** The text at the right: the age, or the count of a board. */
  right: string;
}

export interface WorkSection {
  id: SectionId;
  title: string;
  /** False: the source has no data. */
  ok: boolean;
  /** The count text of the section header, for example `21 running · 10 waiting · 1 failed`. */
  counts: string;
  items: WorkItem[];
}

export interface WorkModel {
  stats: Stat[];
  sections: WorkSection[];
  summary: string;
  status: PanelStatus;
}

const SECTIONS: Array<{ id: SectionId; title: string }> = [
  { id: 'threads', title: 'Agent threads' },
  { id: 'prs', title: 'Pull requests' },
  { id: 'boards', title: 'Board rows blocked on you' },
];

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

const num = (v: string | undefined): number | null => {
  if (v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

function countText(id: SectionId, counts: Array<number | null>): string {
  if (counts.some(c => c === null)) return 'No data';
  const [a, b, c] = counts as number[];
  if (id === 'threads') return `${a} running · ${b} waiting · ${c} failed`;
  if (id === 'prs') return `${a} open · ${b} green · ${c} failing`;
  return `${a} in ${b} ${b === 1 ? 'board' : 'boards'}`;
}

export function joinWork(panel: PanelModel | null | undefined, now: number = Date.now()): WorkModel {
  const rows: PanelRow[] = panel?.rows ?? [];
  const sections = SECTIONS.map(({ id, title }): WorkSection => {
    const head = rows.find(r => r.meta?.kind === 'section' && r.meta.section === id);
    const ok = !!head && head.meta?.state === 'ok';
    const counts = (head?.meta?.counts ?? '').split('|').map(num);
    const need = id === 'boards' ? 2 : 3;
    while (counts.length < need) counts.push(null);
    const items = ok
      ? rows
          .filter(r => r.meta?.kind === 'item' && r.meta.section === id)
          .map(
            (r, i): WorkItem => ({
              key: `${id}:${i}:${r.label}`,
              label: r.label,
              detail: r.detail,
              status: r.status,
              right: id === 'boards' ? r.value : formatAge(r.meta?.since, now),
            })
          )
      : [];
    return { id, title, ok, counts: ok ? countText(id, counts.slice(0, need)) : 'No data', items };
  });
  const stats = (panel?.stats ?? []).slice(0, 4);
  return {
    stats,
    sections,
    summary: panel?.summary ?? '',
    status: panel?.status ?? 'unknown',
  };
}

/** The height of one item row and one section header, in px. */
export const ITEM_HEIGHT = 42;
export const HEAD_HEIGHT = 28;

/**
 * How many rows of each section fit in `available` px, with no scrollbar. Every section that has
 * items keeps at least one row. The rest goes round by round, one row to each section that has
 * more, so a long section never starves a short one.
 */
export function rowBudget(
  lengths: ReadonlyArray<number>,
  available: number,
  headHeight = HEAD_HEIGHT,
  itemHeight = ITEM_HEIGHT
): number[] {
  const out = lengths.map(() => 0);
  let room = Math.floor((available - lengths.length * headHeight) / itemHeight);
  // One row for each section that has items.
  for (let i = 0; i < lengths.length && room > 0; i += 1) {
    if (lengths[i]! > 0) {
      out[i] = 1;
      room -= 1;
    }
  }
  // Then round by round, one row for each section that has more.
  while (room > 0) {
    let gave = false;
    for (let i = 0; i < lengths.length && room > 0; i += 1) {
      if (out[i]! < lengths[i]!) {
        out[i]! += 1;
        room -= 1;
        gave = true;
      }
    }
    if (!gave) break;
  }
  return out;
}
