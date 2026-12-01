/*
 * Fits the label of one sunburst arc (text, logo, or both) inside the arc. Pure functions, no React.
 *
 * The rule: nothing of a label crosses an edge of its arc, neither the inner and outer circle nor the
 * two radial edges. A label is a rectangle (the logo, a gap and the text) that lies on the middle
 * circle of the arc, along the tangent or along the radius. The rectangle fits when all four corners
 * stay inside the arc, minus a pad for the stroke. The text size is the largest one that fits, and
 * it never goes under a minimum that is readable on screen. Under the minimum the text goes and the
 * logo stays. When the logo does not fit either, nothing shows. Text is never cut with an ellipsis.
 */

/** The text of a label is not taller than this share of its font size. */
export const TEXT_HEIGHT = 0.9;
/** The logo beside a text is this multiple of the font size. */
export const ICON_PER_FONT = 1.3;
/** The gap between a logo and its text, as a share of the font size. */
export const GAP_PER_FONT = 0.35;
/** The space kept free inside every edge, in viewBox units. It covers the stroke of the arc. */
export const EDGE_PAD = 1.2;

export interface ArcBox {
  inner: number;
  outer: number;
  start: number;
  end: number;
}

export type Along = 'tangent' | 'radial';

/**
 * True when a rectangle fits inside the arc. Its centre is on the middle circle of the arc and at
 * the middle angle. `length` runs along the tangent or along the radius, `thickness` across it.
 */
export function rectFits(
  box: ArcBox,
  along: Along,
  length: number,
  thickness: number,
  pad = EDGE_PAD
): boolean {
  const r = (box.inner + box.outer) / 2;
  const radial = along === 'radial' ? length : thickness;
  const tangent = along === 'radial' ? thickness : length;
  // The inner edge of the rectangle is nearest to the centre in the middle of that edge.
  if (r - radial / 2 < box.inner + pad) return false;
  const half = Math.min(box.end - box.start, 2 * Math.PI) / 2;
  const full = half >= Math.PI - 1e-9;
  for (const dr of [-radial / 2, radial / 2]) {
    for (const dt of [-tangent / 2, tangent / 2]) {
      const radius = Math.hypot(r + dr, dt);
      if (radius > box.outer - pad) return false;
      if (full) continue;
      // The angle that the corner takes from the middle of the arc, less the pad at that radius.
      const angle = Math.atan2(Math.abs(dt), r + dr);
      if (angle + pad / Math.max(radius, 1e-6) > half) return false;
    }
  }
  return true;
}

/** Measures the width of a text in viewBox units. `exact` is true for a real font measurement. */
export interface TextMeasure {
  width: (text: string, font: number, weight: number) => number;
  exact: boolean;
}

const ESTIMATE_GLYPH = 0.6;

/** A width without a browser: a safe estimate for a sans font. */
export const estimateMeasure: TextMeasure = {
  width: (text, font) => text.length * font * ESTIMATE_GLYPH,
  exact: false,
};

const widths = new Map<string, number>();

/**
 * A measure that asks the browser canvas for the width in the page font. It falls back to the
 * estimate where there is no canvas (a test in jsdom, or a server).
 */
export function canvasMeasure(family: string): TextMeasure {
  if (typeof document === 'undefined' || /jsdom/i.test(globalThis.navigator?.userAgent ?? '')) {
    return estimateMeasure;
  }
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = document.createElement('canvas').getContext('2d');
  } catch {
    ctx = null;
  }
  if (!ctx) return estimateMeasure;
  const c = ctx;
  return {
    exact: true,
    width: (text, font, weight) => {
      const key = `${weight}|${family}|${text}`;
      let w100 = widths.get(key);
      if (w100 === undefined) {
        c.font = `${weight} 100px ${family}`;
        w100 = c.measureText(text).width;
        widths.set(key, w100);
      }
      // One per cent of safety, because the page may rasterise a little wider than the canvas.
      return (w100 * font * 1.01) / 100;
    },
  };
}

export interface FitOptions {
  text: string;
  /** True when the arc has a logo to show. */
  hasIcon: boolean;
  weight: number;
  /** The largest and the smallest text size, in viewBox units. */
  maxFont: number;
  minFont: number;
  /** The largest and the smallest logo size when only the logo shows, in viewBox units. */
  maxIcon: number;
  minIcon: number;
  measure: TextMeasure;
}

export interface FittedLabel {
  /** The text, or an empty string when only the logo shows. Always the whole text, never cut. */
  text: string;
  /** The font size in viewBox units. 0 when there is no text. */
  font: number;
  /** The logo side in viewBox units. 0 when there is no logo. */
  icon: number;
  along: Along;
  /** The width of the text in viewBox units. 0 when there is no text. */
  textWidth: number;
  /** The gap between the logo and the text. */
  gap: number;
  /** The whole length of the label, from the first edge of the logo or the text to the last. */
  length: number;
  /** True when `textWidth` comes from a real font measurement, so it can be forced on the text. */
  exact: boolean;
}

const STEP = 0.2;
const ORIENTATIONS: Along[] = ['tangent', 'radial'];

/**
 * The label of an arc, or null when nothing fits. A text with a logo shows both at the largest text
 * size from `maxFont` down to `minFont`. Below `minFont` only the logo shows, at the largest size
 * from `maxIcon` down to `minIcon`. An arc with no logo shows its text or nothing. Of the two
 * directions, along the tangent and along the radius, the one with the larger size wins, and the
 * tangent wins a tie.
 */
export function fitRingLabel(box: ArcBox, o: FitOptions): FittedLabel | null {
  let best: FittedLabel | null = null;
  if (o.text !== '') {
    for (const along of ORIENTATIONS) {
      for (let font = Math.max(o.maxFont, o.minFont); font >= o.minFont - 1e-9; font -= STEP) {
        const f = Math.max(font, o.minFont);
        const textWidth = o.measure.width(o.text, f, o.weight);
        const icon = o.hasIcon ? f * ICON_PER_FONT : 0;
        const gap = o.hasIcon ? f * GAP_PER_FONT : 0;
        const length = icon + gap + textWidth;
        const thickness = Math.max(icon, f * TEXT_HEIGHT);
        if (rectFits(box, along, length, thickness)) {
          if (!best || f > best.font + 1e-9) {
            best = {
              text: o.text,
              font: f,
              icon,
              along,
              textWidth,
              gap,
              length,
              exact: o.measure.exact,
            };
          }
          break;
        }
      }
    }
    if (best) return best;
  }
  if (!o.hasIcon) return null;
  for (let icon = Math.max(o.maxIcon, o.minIcon); icon >= o.minIcon - 1e-9; icon -= STEP) {
    const size = Math.max(icon, o.minIcon);
    if (rectFits(box, 'tangent', size, size)) {
      return {
        text: '',
        font: 0,
        icon: size,
        along: 'tangent',
        textWidth: 0,
        gap: 0,
        length: size,
        exact: o.measure.exact,
      };
    }
  }
  return null;
}
