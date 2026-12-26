/*
 * Mobile layout helpers for dashboards. On narrow phone screens (< 640px) a tab with multiple
 * widgets shows a horizontally scrollable component sub-tab bar so each component gets the full
 * screen width with clean vertical and horizontal scrolling. Desktop and wide kiosk layouts stay
 * untouched.
 */
import React from 'react';
import { GRID_MARGIN, ROW_HEIGHT } from './layout';
import type { Section, WidgetInstance } from './spec/model';

/** Minimum grid rows used when computing a mobile All-mode slot height for a widget. */
export const MIN_MOBILE_WIDGET_ROWS = 6;

/** Explicit pixel height for a widget slot in the mobile All view, using the shared grid metrics. */
export function mobileWidgetHeight(widget: Pick<WidgetInstance, 'h'>): number {
  const rows = Math.max(1, widget.h || MIN_MOBILE_WIDGET_ROWS);
  return rows * ROW_HEIGHT + Math.max(0, rows - 1) * GRID_MARGIN[1];
}

/** Breakpoint (px) below which the dashboard uses the mobile single-column / sub-tab layout. */
export const MOBILE_BREAKPOINT_PX = 640;

/** Media query matching narrow mobile viewports (strictly below `MOBILE_BREAKPOINT_PX`). */
export const MOBILE_MEDIA_QUERY = `(max-width: ${MOBILE_BREAKPOINT_PX - 1}px)`;

/** Sub-tab id that shows every component stacked on mobile instead of a single component. */
export const ALL_COMPONENTS_ID = '__all__';

export interface MobileComponentItem {
  sectionId: string;
  sectionTitle: string;
  widget: WidgetInstance;
  label: string;
}

/**
 * Returns true when the viewport matches `query`. Falls back to `false` when `matchMedia` is not
 * available (SSR or default jsdom), keeping desktop layouts deterministic in tests.
 */
export function useIsMobileViewport(query = MOBILE_MEDIA_QUERY): boolean {
  const read = () =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(query).matches
      : false;
  const [matches, setMatches] = React.useState<boolean>(read);

  React.useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mql = window.matchMedia(query);
    const sync = () => setMatches(mql.matches);
    sync();
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', sync);
      return () => mql.removeEventListener('change', sync);
    }
    mql.addListener(sync);
    return () => mql.removeListener(sync);
  }, [query]);

  return matches;
}

/** Purely decorative widget types skipped as the default mobile sub-tab when data widgets exist. */
const DECORATIVE_WIDGET_TYPES = new Set(['core.header']);

export function isDecorativeWidget(widget: Pick<WidgetInstance, 'type'>): boolean {
  return DECORATIVE_WIDGET_TYPES.has(widget.type);
}

/**
 * Collects widgets from the tab's sections in reading order (section order, then row `y`, then
 * column `x`) for the mobile component sub-tab bar. Duplicate labels are disambiguated with their
 * section title (and a sequence number when duplicates share a section).
 */
export function collectTabComponents(
  sections: ReadonlyArray<Section>,
  titleOf: (widget: WidgetInstance) => string
): MobileComponentItem[] {
  const raw: MobileComponentItem[] = [];
  const labelCounts = new Map<string, number>();
  for (const section of sections) {
    const ordered = [...section.widgets].sort((a, b) => a.y - b.y || a.x - b.x);
    for (const widget of ordered) {
      const label = titleOf(widget);
      labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
      raw.push({
        sectionId: section.id,
        sectionTitle: section.title,
        widget,
        label,
      });
    }
  }
  const withSection = raw.map(item =>
    (labelCounts.get(item.label) ?? 0) > 1 && item.sectionTitle
      ? { ...item, label: `${item.label} (${item.sectionTitle})` }
      : item
  );
  const finalCounts = new Map<string, number>();
  for (const item of withSection) {
    finalCounts.set(item.label, (finalCounts.get(item.label) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  return withSection.map(item => {
    if ((finalCounts.get(item.label) ?? 0) <= 1) return item;
    const n = (seen.get(item.label) ?? 0) + 1;
    seen.set(item.label, n);
    return { ...item, label: `${item.label} ${n}` };
  });
}

/**
 * Resolves the active sub-tab id for the current list of components. Defaults to the first
 * non-decorative component when present so mobile opens on a useful, scrollable panel.
 */
export function resolveSelectedComponent(
  items: ReadonlyArray<MobileComponentItem>,
  selectedId: string
): string {
  if (selectedId === ALL_COMPONENTS_ID) return ALL_COMPONENTS_ID;
  if (items.some(item => item.widget.id === selectedId)) return selectedId;
  const preferred = items.find(item => !isDecorativeWidget(item.widget));
  return preferred?.widget.id ?? items[0]?.widget.id ?? ALL_COMPONENTS_ID;
}

const px = (v: string): number => Number.parseFloat(v) || 0;

function scrollParentOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (p.hasAttribute('data-kiosk-scroll')) return p;
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && p.clientHeight > 0) return p;
  }
  return null;
}

/**
 * Computes the height left under an element's top edge down to the bottom of the scrolling area,
 * accounting for scroll offset, bottom padding, and any footer band (matching `fillHeight.ts`).
 */
export function measureRemainingViewportHeight(el: HTMLElement): number | undefined {
  if (typeof window === 'undefined') return undefined;
  const scroller = scrollParentOf(el);
  const viewport = scroller
    ? scroller.clientHeight
    : window.visualViewport?.height || window.innerHeight || 0;
  if (viewport <= 0) return undefined;
  const rect = el.getBoundingClientRect();
  const base = scroller ? scroller.getBoundingClientRect().top : 0;
  const scrolled = scroller ? scroller.scrollTop : window.scrollY;
  const top = Math.max(0, rect.top - base + scrolled);
  let below = scroller ? px(getComputedStyle(scroller).paddingBottom) : 0;
  const page = el.closest<HTMLElement>('[data-dashboard-page]');
  if (page) below += px(getComputedStyle(page).paddingBottom);
  const root = page ?? el.ownerDocument;
  const footer = root.querySelector<HTMLElement>('[data-band="footer"]');
  if (footer) below += footer.offsetHeight;
  const next = Math.floor(viewport - top - below);
  return next > 0 ? next : undefined;
}

/**
 * Measures the remaining viewport height from an element's top edge so a single-component mobile
 * panel fills the visible screen without hardcoded pixel subtractions or double-scroll traps.
 */
export function useRemainingViewportHeight(
  el: HTMLElement | null,
  active: boolean
): number | undefined {
  const [height, setHeight] = React.useState<number | undefined>(undefined);

  React.useEffect(() => {
    if (!active || !el || typeof window === 'undefined') {
      setHeight(undefined);
      return undefined;
    }
    const measure = () => setHeight(measureRemainingViewportHeight(el));
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);
    window.visualViewport?.addEventListener('resize', measure);
    let ro: ResizeObserver | undefined;
    let mo: MutationObserver | undefined;
    const observed = new Set<Element>();
    const observeSiblings = () => {
      if (!ro) return;
      const page = el.closest<HTMLElement>('[data-dashboard-page]');
      const footer = (page ?? el.ownerDocument).querySelector<HTMLElement>('[data-band="footer"]');
      if (footer && !observed.has(footer)) {
        ro.observe(footer);
        observed.add(footer);
      }
      // Observe preceding siblings up to the dashboard page root so wrapped headers, alerts, or
      // dynamically inserted hints above trigger a re-measure without observing `el` itself.
      let cur: HTMLElement | null = el;
      while (cur && cur !== page) {
        let prev = cur.previousElementSibling;
        while (prev) {
          if (!observed.has(prev)) {
            ro.observe(prev);
            observed.add(prev);
          }
          prev = prev.previousElementSibling;
        }
        cur = cur.parentElement;
      }
    };
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measure);
      const scroller = scrollParentOf(el);
      if (scroller) {
        ro.observe(scroller);
        observed.add(scroller);
      }
      ro.observe(el.ownerDocument.documentElement);
      observed.add(el.ownerDocument.documentElement);
      observeSiblings();
    }
    if (typeof MutationObserver !== 'undefined') {
      mo = new MutationObserver(() => {
        observeSiblings();
        measure();
      });
      const page = el.closest<HTMLElement>('[data-dashboard-page]');
      let cur: HTMLElement | null = el.parentElement;
      while (cur) {
        mo.observe(cur, { childList: true });
        if (cur === page) break;
        cur = cur.parentElement;
      }
    }
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
      window.visualViewport?.removeEventListener('resize', measure);
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [el, active]);

  return height;
}
