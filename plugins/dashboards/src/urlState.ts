/*
 * The whole view lives in the URL, so the URL alone reproduces it.
 *
 *   /dashboards                       the list
 *   /dashboards/<name>                a dashboard, first tab
 *   /dashboards/<name>/<tab>          a dashboard, one tab
 *   /dashboards/<name>/<tab>/<a>/<b>  a thing that a widget focuses on (see `focus`), for example
 *                                     `/dashboards/ops/incidents/group/HighCPU`
 *
 * Content identity (dashboard and tab) is in the path and changes with history push. View
 * options are in the query and change with history replace:
 *
 *   edit=1      edit mode
 *   kiosk=1     full screen
 *   view=<id>   a saved view of filter values
 *   refresh=<s> automatic refresh in seconds (0 for off, any whole number up to 86400, 1 to 4 count as 5);
 *               without it the dashboard's own setting
 *   widget=<id> focus view: a kiosk view of the one widget with this instance id, for tiny screens
 *   title=0     with widget: hide the title row of the widget
 *   round=1     with widget: a round screen, so the content stays inside the inscribed square
 *   ring=cpu|memory  with widget: show only this ring of a widget with two rings (CPU and memory)
 *   subtab=<id> active mobile component sub-tab id (or __all__)
 *   ns=a,b      namespaces        node=a,b   nodes
 *   sel=<text>  label selector    range=<r>  time range
 *   w.<widget id>=<text>  the view state of one widget, for example which rows of a list are open.
 *               A widget may add parts: w.<widget id>.<part>=<text>.
 *               The widget owns the text. The page never reads it and keeps it when it rewrites the query.
 *
 * A filter key that is in the URL overrides the saved view (or the dashboard default), even
 * with an empty value, so "no namespace" can be told from "not set". Items are percent
 * encoded, so a comma inside a value survives the round trip.
 */
import type { DashboardFilters } from './contract';
import { DashboardSpec, defaultFilters, TIME_RANGES } from './spec/model';

export const BASE_PATH = '/dashboards';

export interface DashboardPath {
  /** The dashboard (ConfigMap) name, or '' on the list page. */
  name: string;
  /** The tab id, or '' for the first tab. */
  tab: string;
  /**
   * The segments after the tab: what a widget focuses on, for example a selected incident. The
   * dashboard keeps them opaque. It needs a tab in the path, so the page writes the first tab id.
   */
  focus?: string[];
}

/** The rings that `ring=` can pick. */
export type FocusRing = 'cpu' | 'memory';

export interface DashboardQuery {
  edit: boolean;
  kiosk: boolean;
  /** Instance id of the one widget in the focus view, or ''. */
  widget: string;
  /** False when `title=0` hides the title row of the focus view. */
  title: boolean;
  /** True when `round=1` fits the focus view to a round screen. */
  round: boolean;
  /** The one ring of the focus view, from `ring=`, or ''. It counts only with `widget`. */
  ring: FocusRing | '';
  /** Active mobile component sub-tab id, from `subtab=`, or ''. */
  subtab: string;
  /** Saved view id, or ''. */
  view: string;
  /** Automatic refresh in seconds given in the URL, or undefined to use the dashboard's own. */
  refresh: number | undefined;
  /** Filter keys given in the URL. A missing key follows the view or the default. */
  filters: Partial<DashboardFilters>;
}

/** Decodes a URL part. Text that is not valid percent-encoding stays as it is, so it cannot throw. */
export const safeDecode = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/** Headlamp puts every cluster route under /c/<cluster>. The pattern keeps that prefix apart. */
const PATH_PATTERN = /^((?:\/c\/[^/]+)?)\/dashboards(?:\/(.*))?$/;

/** The part of the path before /dashboards: "/c/<cluster>" in Headlamp, or "" outside a cluster. */
export function pathBase(pathname: string): string {
  return PATH_PATTERN.exec(pathname)?.[1] ?? '';
}

export function parsePath(pathname: string): DashboardPath {
  const rest = PATH_PATTERN.exec(pathname)?.[2] ?? '';
  const [name = '', tab = ''] = rest.split('/').filter(Boolean).map(safeDecode);
  return { name, tab };
}

/** The focus segments of a path, decoded. Empty when the path has none or has no tab. */
export function parseFocus(pathname: string): string[] {
  const rest = PATH_PATTERN.exec(pathname)?.[2] ?? '';
  return rest.split('/').filter(Boolean).slice(2).map(safeDecode);
}

/** A path to the list or to a dashboard. `base` is the cluster prefix from `pathBase`. */
export function buildPath(p: DashboardPath, base = ''): string {
  if (!p.name) return `${base}${BASE_PATH}`;
  const focus = (p.focus ?? []).filter(Boolean);
  // A focus needs a tab segment before it. The caller names the first tab when the URL had none.
  const tab = p.tab || focus.length ? `/${encodeURIComponent(p.tab)}` : '';
  const tail = focus.map(f => `/${encodeURIComponent(f)}`).join('');
  return `${base}${BASE_PATH}/${encodeURIComponent(p.name)}${tab}${tail}`;
}

const sameList = (a: string[], b: string[]): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);
const list = (v: string): string[] => (v ? v.split(',').filter(Boolean).map(safeDecode) : []);
const enc = (xs: string[]): string => xs.map(encodeURIComponent).join(',');

/** Longest URL refresh override: one day. */
export const MAX_REFRESH_SECONDS = 86400;
/** The shortest interval that is not off. A shorter value counts as this. */
export const MIN_REFRESH_SECONDS = 5;

/** A URL refresh value in seconds: 0, or 5 to 86400 (1 to 4 count as 5). Anything else is undefined. */
export function parseRefreshSeconds(r: string | null): number | undefined {
  if (r === null || !/^\d{1,6}$/.test(r)) return undefined;
  const n = Number(r);
  if (n > MAX_REFRESH_SECONDS) return undefined;
  return n > 0 && n < MIN_REFRESH_SECONDS ? MIN_REFRESH_SECONDS : n;
}

export function parseQuery(search: string): DashboardQuery {
  const p = new URLSearchParams(search);
  const filters: Partial<DashboardFilters> = {};
  if (p.has('ns')) filters.namespaces = list(p.get('ns') ?? '');
  if (p.has('node')) filters.nodes = list(p.get('node') ?? '');
  if (p.has('sel')) filters.labelSelector = p.get('sel') ?? '';
  const range = p.get('range');
  if (range && (TIME_RANGES as ReadonlyArray<string>).includes(range))
    filters.range = range as DashboardFilters['range'];
  const r = p.get('refresh');
  const refresh = parseRefreshSeconds(r);
  const ring = p.get('ring');
  return {
    edit: p.get('edit') === '1',
    kiosk: p.get('kiosk') === '1',
    widget: p.get('widget') ?? '',
    title: p.get('title') !== '0',
    round: p.get('round') === '1',
    ring: p.has('widget') && (ring === 'cpu' || ring === 'memory') ? ring : '',
    subtab: p.get('subtab') ?? '',
    view: p.get('view') ?? '',
    refresh,
    filters,
  };
}

/** The filter values a query gives, on top of a base (the saved view or the spec default). */
export function resolveFilters(
  base: DashboardFilters,
  given: Partial<DashboardFilters>
): DashboardFilters {
  return {
    namespaces: given.namespaces ?? base.namespaces,
    nodes: given.nodes ?? base.nodes,
    labelSelector: given.labelSelector ?? base.labelSelector,
    range: given.range ?? base.range,
  };
}

/** The base for a query: the named saved view's filters, else the dashboard default. */
export function baseFilters(spec: DashboardSpec | undefined, view: string): DashboardFilters {
  if (!spec) return defaultFilters();
  return spec.views.find(v => v.id === view)?.filters ?? spec.filters;
}

/** The prefix of the query keys that belong to one widget: `w.<widget id>`. */
export const WIDGET_PARAM_PREFIX = 'w.';

/** The query key of the view state of one widget, or of one named part of it: `w.<id>.<part>`. */
export const widgetParam = (instanceId: string, part = ''): string =>
  `${WIDGET_PARAM_PREFIX}${instanceId}${part ? `.${part}` : ''}`;

/**
 * A query string with the leading "?", or "" for the plain view. Only differences are written.
 * `keep` is the current query (`location.search`): every param in it whose key starts with `w.`
 * is copied as it is, so a widget keeps its own state when the page rewrites the query.
 */
export function serialiseQuery(
  q: {
    edit: boolean;
    kiosk: boolean;
    widget?: string;
    title?: boolean;
    round?: boolean;
    ring?: FocusRing | '';
    subtab?: string;
    view: string;
    refresh?: number;
    filters: DashboardFilters;
  },
  base: DashboardFilters,
  keep = ''
): string {
  const p = new URLSearchParams();
  if (q.edit) p.set('edit', '1');
  if (q.kiosk) p.set('kiosk', '1');
  if (q.widget) {
    p.set('widget', q.widget);
    if (q.title === false) p.set('title', '0');
    if (q.round) p.set('round', '1');
    if (q.ring) p.set('ring', q.ring);
  }
  if (q.subtab) p.set('subtab', q.subtab);
  if (q.view) p.set('view', q.view);
  if (q.refresh !== undefined) p.set('refresh', String(q.refresh));
  if (!sameList(q.filters.namespaces, base.namespaces)) p.set('ns', enc(q.filters.namespaces));
  if (!sameList(q.filters.nodes, base.nodes)) p.set('node', enc(q.filters.nodes));
  if (q.filters.labelSelector !== base.labelSelector) p.set('sel', q.filters.labelSelector);
  if (q.filters.range !== base.range) p.set('range', q.filters.range);
  for (const [key, value] of new URLSearchParams(keep)) {
    if (key.startsWith(WIDGET_PARAM_PREFIX)) p.append(key, value);
  }
  const out = p.toString();
  return out ? `?${out}` : '';
}
