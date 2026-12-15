/*
 * The zoom of a band ring. A ring draws three levels at once (node, category, child). A zoom path
 * names the arc that is the root of the ring now: the arcs below it become the three levels, so a
 * tap goes one arc deeper for as long as the data has arcs below. Pure functions, no React.
 *
 * The path is the key of each arc from the top: `[node]`, `[node, category]`, `[node, category,
 * child]` and deeper. The dashboard keeps it in the focus path as `[ringId, ...path]`.
 */
import type {
  SunburstCategory,
  SunburstChild,
  SunburstData,
  SunburstNode,
} from '../sunburst/geometry';

/** One arc at any depth. */
interface Item {
  key: string;
  label: string;
  value: number;
  detail?: string;
  children: Item[];
}

const fromChild = (c: SunburstChild): Item => ({
  key: c.key,
  label: c.label,
  value: c.value,
  detail: c.detail,
  children: (c.children ?? []).map(fromChild),
});
const fromCategory = (c: SunburstCategory): Item => ({
  key: c.key,
  label: c.label,
  value: c.value,
  detail: c.detail,
  children: (c.children ?? []).map(fromChild),
});
const fromNode = (n: SunburstNode): Item => ({
  key: n.key,
  label: n.label,
  value: n.used,
  children: n.categories.map(fromCategory),
});

const toChild = (i: Item): SunburstChild => ({
  key: i.key,
  label: i.label,
  value: i.value,
  ...(i.detail ? { detail: i.detail } : {}),
  ...(i.children.length > 0 ? { children: i.children.map(toChild) } : {}),
});
const toCategory = (i: Item): SunburstCategory => ({
  key: i.key,
  label: i.label,
  value: i.value,
  ...(i.detail ? { detail: i.detail } : {}),
  children: i.children.map(toChild),
});

/** The items from the root down the path, as far as the keys match. */
function walk(data: SunburstData, path: string[]): Item[] {
  const chain: Item[] = [];
  let level = (data.nodes ?? []).map(fromNode);
  for (const key of path) {
    const hit = level.find(i => i.key === key);
    if (!hit) break;
    chain.push(hit);
    level = hit.children;
  }
  return chain;
}

/** The part of the path that the data still has. A refresh may drop an arc that a path names. */
export function validPath(data: SunburstData, path: string[]): string[] {
  return walk(data, path).map(i => i.key);
}

/** Whether the arc at `path` has arcs below it, so a tap on it can zoom in. */
export function canZoom(data: SunburstData, path: string[]): boolean {
  const chain = walk(data, path);
  const last = chain[chain.length - 1];
  return chain.length === path.length && last !== undefined && last.children.length > 0;
}

/** The names from the top to the current root. Empty at the top. */
export function zoomNames(data: SunburstData, path: string[]): string[] {
  return walk(data, path).map(i => i.label);
}

/**
 * The data of a ring zoomed to `path`. The arcs below the root are the first ring, their children
 * the second and their grandchildren the third. The full circle is the root, so no free arc shows.
 * An empty path gives the data as it is.
 */
export function zoomData(data: SunburstData, path: string[]): SunburstData {
  const chain = walk(data, path);
  if (chain.length === 0) return data;
  const root = chain[chain.length - 1];
  const nodes: SunburstNode[] = root.children.map(i => ({
    key: i.key,
    label: i.label,
    capacity: i.value,
    used: i.value,
    categories: i.children.map(toCategory),
  }));
  const total = nodes.reduce((s, n) => s + n.used, 0);
  return { capacity: total, categories: nodes.flatMap(n => n.categories), nodes };
}

const SEP = '\u0000';

/**
 * The path that a tap on an arc zooms to, from the zoom path and the id of the arc (see `arcId` in
 * `NodeRing`). It is null for a free arc and for an arc with nothing below it: that tap only
 * highlights.
 */
export function pathForArc(data: SunburstData, path: string[], arcId: string): string[] | null {
  const [kind, nodeKey, categoryKey, key] = arcId.split(SEP);
  let next: string[];
  if (kind === 'node') next = [...path, nodeKey];
  else if (kind === 'category') next = [...path, nodeKey, categoryKey];
  else if (kind === 'child') next = [...path, nodeKey, categoryKey, key];
  else return null;
  return canZoom(data, next) ? next : null;
}

/** The focus path of the band: the ring id, then the zoom path. */
export const toFocus = (ring: string, path: string[]): string[] | null =>
  path.length === 0 ? null : [ring, ...path];

/** The zoom path of one ring in a focus path. Another ring, or no focus, gives the top. */
export const fromFocus = (focus: string[] | undefined, ring: string): string[] =>
  focus && focus[0] === ring ? focus.slice(1) : [];
