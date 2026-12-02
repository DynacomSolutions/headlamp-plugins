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

const ESTIMATE_GLYPH = 0.7;

/** A width without a browser: a safe (wide) estimate for a sans font. */
export const estimateMeasure: TextMeasure = {
  width: (text, font) => text.length * font * ESTIMATE_GLYPH,
  exact: false,
};

const widths = new Map<string, number>();
/** The most widths that the cache holds. It is cleared when it is full. */
const MAX_CACHE = 500;

/** True when the font of `family` is loaded, or the browser has no way to tell. */
function fontsReady(weight: number, family: string): boolean {
  try {
    return document.fonts?.check(`${weight} 100px ${family}`) ?? true;
  } catch {
    return true;
  }
}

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
        // A width that the canvas took before the page font loaded is a width of the fallback
        // font. Keep it out of the cache, so the next measure uses the real font.
        if (fontsReady(weight, family)) {
          if (widths.size >= MAX_CACHE) widths.clear();
          widths.set(key, w100);
        }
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

/** The sizes to try, from `max` down to `min` in steps, and `min` itself as the last one. */
export function sizesFrom(max: number, min: number): number[] {
  const top = Math.max(max, min);
  const out: number[] = [];
  for (let s = top; s > min + 1e-9; s -= STEP) out.push(s);
  out.push(min);
  return out;
}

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
      for (const f of sizesFrom(o.maxFont, o.minFont)) {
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
  for (const size of sizesFrom(o.maxIcon, o.minIcon)) {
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

/** One line of the text in the centre hole of a ring. `rank` 0 is the line that stays longest. */
export interface HoleItem {
  id: string;
  text: string;
  /** The largest font size for this line. */
  base: number;
  weight: number;
  /** True when the text may break into two lines, at a space or a dash. */
  canSplit: boolean;
  rank: number;
}

/** One line to draw: the item that it belongs to, its text, its size and its centre height. */
export interface HoleLine {
  id: string;
  text: string;
  font: number;
  y: number;
}

const HOLE_LINE_HEIGHT = 1.15;
const HOLE_PAD = 3;
const SCALE_STEP = 0.05;

/** `text` in two parts at the space or dash nearest to its middle, or null when it has none. */
export function splitText(text: string): [string, string] | null {
  const mid = text.length / 2;
  let best = -1;
  for (let i = 1; i < text.length - 1; i++) {
    if (!/[\s\-/·>]/.test(text[i])) continue;
    if (best < 0 || Math.abs(i - mid) < Math.abs(best - mid)) best = i;
  }
  if (best < 0) return null;
  const cut = text[best] === ' ' ? best : best + 1;
  const a = text.slice(0, cut).trim();
  const b = text.slice(cut).trim();
  return a !== '' && b !== '' ? [a, b] : null;
}

/**
 * Lays out the text lines of a ring centre so that every line stays inside the hole. The lines
 * stack, centred on the middle. The fit tries all lines first. Each size goes down in steps from its
 * base to `minFont`. A long text may break into two lines, if its item allows it. When no size
 * fits, the item with the highest rank leaves, then the next. Nothing is ever cut with an ellipsis.
 * It returns no line when not even the first item fits at `minFont`.
 */
export function fitHole(
  items: ReadonlyArray<HoleItem>,
  o: { hole: number; minFont: number; measure: TextMeasure }
): HoleLine[] {
  const fitsLine = (text: string, font: number, weight: number, y: number): boolean => {
    const halfWidth = (o.measure.width(text, font, weight) * (weight >= 600 ? 1.08 : 1)) / 2;
    return Math.hypot(halfWidth, Math.abs(y) + font * 0.52) <= o.hole - HOLE_PAD;
  };
  const stack = (
    parts: Array<{ id: string; text: string; font: number; weight: number }>
  ): HoleLine[] | null => {
    const total = parts.reduce((s, p) => s + p.font * HOLE_LINE_HEIGHT, 0);
    let top = -total / 2;
    const out: HoleLine[] = [];
    for (const p of parts) {
      const h = p.font * HOLE_LINE_HEIGHT;
      const y = top + h / 2;
      if (!fitsLine(p.text, p.font, p.weight, y)) return null;
      out.push({ id: p.id, text: p.text, font: p.font, y });
      top += h;
    }
    return out;
  };
  const ranked = [...items].sort((a, b) => a.rank - b.rank);
  for (let keep = items.length; keep >= 1; keep--) {
    const kept = items.filter(i => ranked.slice(0, keep).includes(i));
    for (let scale = 1; ; scale -= SCALE_STEP) {
      const s = Math.max(scale, 0);
      for (const split of [false, true]) {
        const parts = kept.flatMap(i => {
          const floor = Math.min(i.base, o.minFont);
          const font = Math.max(i.base * s, floor);
          const two = split && i.canSplit ? splitText(i.text) : null;
          return (two ?? [i.text]).map(text => ({ id: i.id, text, font, weight: i.weight }));
        });
        const laid = stack(parts);
        if (laid) return laid;
      }
      if (s === 0) break;
    }
  }
  return [];
}
