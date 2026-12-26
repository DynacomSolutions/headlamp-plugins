/*
 * Mobile layout helpers for dashboards. On narrow phone screens (< 640px) a tab with multiple
 * widgets shows a horizontally scrollable component sub-tab bar so each component gets the full
 * screen width with clean vertical and horizontal scrolling. Desktop and wide kiosk layouts stay
 * untouched.
 */
import React from 'react';
import type { Section, WidgetInstance } from './spec/model';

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
    const measure = () => {
      const vh = window.visualViewport?.height || window.innerHeight || 0;
      if (vh <= 0) {
        setHeight(undefined);
        return;
      }
      const top = Math.max(0, el.getBoundingClientRect().top);
      const next = Math.floor(vh - top);
      setHeight(next > 0 ? next : undefined);
    };
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);
    window.visualViewport?.addEventListener('resize', measure);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : undefined;
    if (ro && el.parentElement) ro.observe(el.parentElement);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
      window.visualViewport?.removeEventListener('resize', measure);
      ro?.disconnect();
    };
  }, [el, active]);

  return height;
}
