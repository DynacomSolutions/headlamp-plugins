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

/**
 * Collects widgets from the tab's sections in reading order (section order, then row `y`, then
 * column `x`) for the mobile component sub-tab bar.
 */
export function collectTabComponents(
  sections: ReadonlyArray<Section>,
  titleOf: (widget: WidgetInstance) => string
): MobileComponentItem[] {
  const items: MobileComponentItem[] = [];
  for (const section of sections) {
    const ordered = [...section.widgets].sort((a, b) => a.y - b.y || a.x - b.x);
    for (const widget of ordered) {
      items.push({
        sectionId: section.id,
        sectionTitle: section.title,
        widget,
        label: titleOf(widget),
      });
    }
  }
  return items;
}

/**
 * Resolves the active sub-tab id for the current list of components. Defaults to the first
 * component so mobile opens on one spacious, scrollable panel instead of a cramped stack.
 */
export function resolveSelectedComponent(
  items: ReadonlyArray<MobileComponentItem>,
  selectedId: string
): string {
  if (selectedId === ALL_COMPONENTS_ID) return ALL_COMPONENTS_ID;
  if (items.some(item => item.widget.id === selectedId)) return selectedId;
  return items[0]?.widget.id ?? ALL_COMPONENTS_ID;
}
