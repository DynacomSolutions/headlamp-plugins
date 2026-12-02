import { describe, expect, it } from 'vitest';
import {
  ArcBox,
  estimateMeasure,
  fitHole,
  FitOptions,
  fitRingLabel,
  FittedLabel,
  HoleItem,
  rectFits,
  sizesFrom,
  splitText,
  TEXT_HEIGHT,
} from './ringFit';

const options = (over: Partial<FitOptions>): FitOptions => ({
  text: 'Identity',
  hasIcon: false,
  weight: 500,
  maxFont: 6.5,
  minFont: 4,
  maxIcon: 10,
  minIcon: 5,
  measure: estimateMeasure,
  ...over,
});

const OUTER_RING = { inner: 80, outer: 96 };
const arc = (degrees: number, ring = OUTER_RING): ArcBox => ({
  ...ring,
  start: 0.3,
  end: 0.3 + (degrees * Math.PI) / 180,
});

/** Samples the points of the rectangle of a fitted label and checks that each is inside the arc. */
function insideArc(box: ArcBox, fit: FittedLabel): boolean {
  const r = (box.inner + box.outer) / 2;
  const mid = (box.start + box.end) / 2;
  const radial = fit.along === 'radial' ? fit.length : Math.max(fit.icon, fit.font * TEXT_HEIGHT);
  const tangent = fit.along === 'radial' ? Math.max(fit.icon, fit.font * TEXT_HEIGHT) : fit.length;
  for (let i = 0; i <= 12; i++) {
    for (let j = 0; j <= 12; j++) {
      const dr = (i / 12 - 0.5) * radial;
      const dt = (j / 12 - 0.5) * tangent;
      const radius = Math.hypot(r + dr, dt);
      const angle = mid + Math.atan2(dt, r + dr);
      if (radius < box.inner || radius > box.outer) return false;
      if (angle < box.start || angle > box.end) return false;
    }
  }
  return true;
}

describe('rectFits', () => {
  it('fits a small rectangle in the middle of a wide arc', () => {
    expect(rectFits(arc(60), 'tangent', 20, 5)).toBe(true);
  });
  it('rejects a rectangle that is longer than the arc', () => {
    expect(rectFits(arc(10), 'tangent', 40, 5)).toBe(false);
  });
  it('rejects a rectangle that is thicker than the ring', () => {
    expect(rectFits(arc(90), 'tangent', 10, 20)).toBe(false);
  });
  it('lets a long rectangle run along the radius of a narrow arc', () => {
    const narrow = arc(25, { inner: 20, outer: 60 });
    expect(rectFits(narrow, 'tangent', 30, 5)).toBe(false);
    expect(rectFits(narrow, 'radial', 30, 5)).toBe(true);
  });
  it('treats a full circle as having no side edges', () => {
    const full: ArcBox = { inner: 40, outer: 60, start: 0, end: 2 * Math.PI };
    expect(rectFits(full, 'tangent', 30, 6)).toBe(true);
  });
});

describe('fitRingLabel', () => {
  it('keeps the largest size when there is room', () => {
    const fit = fitRingLabel(arc(120), options({}));
    expect(fit?.text).toBe('Identity');
    expect(fit?.font).toBeCloseTo(6.5);
  });
  it('shrinks the text as the arc gets narrower, and never below the minimum', () => {
    const sizes = [120, 60, 40, 30, 24, 20].map(deg => fitRingLabel(arc(deg), options({}))?.font);
    const shown = sizes.filter((s): s is number => s !== undefined);
    expect(shown.length).toBeGreaterThan(2);
    for (let i = 1; i < shown.length; i++) expect(shown[i]).toBeLessThanOrEqual(shown[i - 1]);
    for (const s of shown) expect(s).toBeGreaterThanOrEqual(4 - 1e-9);
  });
  it('shows nothing, never a cut text, when a text with no logo does not fit', () => {
    expect(fitRingLabel(arc(6), options({ text: 'Identity not reported' }))).toBeNull();
  });
  it('drops the text and keeps the logo under the minimum size', () => {
    const fit = fitRingLabel(arc(14), options({ text: 'Anthropic', hasIcon: true }));
    expect(fit).not.toBeNull();
    expect(fit?.text).toBe('');
    expect(fit?.icon).toBeGreaterThanOrEqual(5);
  });
  it('drops the logo too when it does not fit', () => {
    expect(fitRingLabel(arc(2), options({ text: 'Anthropic', hasIcon: true }))).toBeNull();
  });
  it('never returns a text that differs from the whole label', () => {
    for (let deg = 1; deg <= 180; deg += 3) {
      for (const text of ['Direct Identity', 'pool-alpha', 'Idle', 'Pi', 'Identity not reported']) {
        const fit = fitRingLabel(arc(deg), options({ text, hasIcon: deg % 2 === 0 }));
        if (fit && fit.text !== '') expect(fit.text).toBe(text);
        if (fit) expect(fit.text).not.toMatch(/…|\.\.\./);
      }
    }
  });
  it('keeps every label inside its arc, for many arcs and both directions', () => {
    let radial = 0;
    for (const ring of [
      { inner: 80, outer: 96 },
      { inner: 63, outer: 79 },
      { inner: 48, outer: 62 },
    ]) {
      for (let deg = 3; deg <= 360; deg += 7) {
        for (const text of ['Idle', 'pool-alpha', 'Direct Identity', 'OpenAI']) {
          for (const hasIcon of [false, true]) {
            const box = arc(deg, ring);
            const fit = fitRingLabel(box, options({ text, hasIcon, minFont: 3.5 }));
            if (!fit) continue;
            if (fit.along === 'radial') radial += 1;
            expect(insideArc(box, fit)).toBe(true);
          }
        }
      }
    }
    expect(radial).toBeGreaterThan(0);
  });
  it('raises the largest size to the minimum on a small ring, so the text still shows', () => {
    const fit = fitRingLabel(arc(120), options({ maxFont: 3, minFont: 8, text: 'Idle' }));
    expect(fit?.font).toBeCloseTo(8);
  });
});

describe('sizesFrom', () => {
  it('goes down in steps and always ends on the minimum itself', () => {
    const s = sizesFrom(6.5, 4.1);
    expect(s[0]).toBeCloseTo(6.5);
    expect(s[s.length - 1]).toBe(4.1);
    expect(sizesFrom(3, 8)).toEqual([8]);
  });
  it('lets a label fit at exactly the minimum size when no step size fits', () => {
    // A rectangle that fits at 4.1 but not at the step above it.
    const box = arc(40);
    const fit = fitRingLabel(box, options({ text: 'Idle', minFont: 4.1, maxFont: 4.25 }));
    expect(fit).not.toBeNull();
    const wide = fitRingLabel(box, options({ text: 'Idle', minFont: 4.1, maxFont: 4.1 }));
    expect(wide?.font).toBe(4.1);
  });
});

describe('fitHole', () => {
  const HOLE = 48;
  const item = (
    id: string,
    text: string,
    base: number,
    rank: number,
    canSplit = true
  ): HoleItem => ({
    id,
    text,
    base,
    weight: id === 'value' ? 600 : 400,
    canSplit,
    rank,
  });
  const three = (label: string, sub: string): HoleItem[] => [
    item('label', label, 9.5, 1),
    item('value', '61', 22, 0, false),
    item('sub', sub, 8, 2),
  ];
  const inside = (lines: ReturnType<typeof fitHole>, minFont: number): void => {
    const baseOf: Record<string, number> = { label: 9.5, value: 22, sub: 8 };
    for (const l of lines) {
      const weightFactor = l.id === 'value' ? 1.08 : 1;
      const half = (l.text.length * l.font * 0.7 * weightFactor) / 2;
      expect(Math.hypot(half, Math.abs(l.y) + l.font * 0.52)).toBeLessThanOrEqual(HOLE - 3 + 1e-6);
      expect(l.font).toBeGreaterThanOrEqual(Math.min(baseOf[l.id] ?? minFont, minFont) - 1e-9);
      expect(l.text).not.toMatch(/…|\.\.\./);
    }
  };
  it('keeps the base sizes when the text is short', () => {
    const lines = fitHole(three('Agents', 'agents'), {
      hole: HOLE,
      minFont: 4,
      measure: estimateMeasure,
    });
    expect(lines.map(l => l.id)).toEqual(['label', 'value', 'sub']);
    expect(lines.find(l => l.id === 'value')?.font).toBeCloseTo(22);
    inside(lines, 4);
  });
  it('never leaves the hole for a very long name, for many sizes of the minimum', () => {
    for (const minFont of [3, 4.2, 6, 9, 12]) {
      for (const label of [
        'x'.repeat(60),
        'an-identity-with-a-very-long-name',
        'Identity not reported',
      ]) {
        const lines = fitHole(three(label, `${label} · 36%`), {
          hole: HOLE,
          minFont,
          measure: estimateMeasure,
        });
        inside(lines, minFont);
      }
    }
  });
  it('breaks a long name into two lines before it drops it', () => {
    const lines = fitHole(three('an-identity-with-a-very-long-name', 'agents'), {
      hole: HOLE,
      minFont: 6,
      measure: estimateMeasure,
    });
    const label = lines.filter(l => l.id === 'label');
    expect(label.length).toBe(2);
    expect(label.map(l => l.text).join('')).toBe('an-identity-with-a-very-long-name');
  });
  it('leaves out a line that cannot fit, and keeps the value last', () => {
    const lines = fitHole(three('x'.repeat(80), 'y'.repeat(80)), {
      hole: HOLE,
      minFont: 9,
      measure: estimateMeasure,
    });
    expect(lines.map(l => l.id)).toEqual(['value']);
    expect(fitHole(three('a', 'b'), { hole: 4, minFont: 9, measure: estimateMeasure })).toEqual([]);
  });
  it('splits at the space or the dash nearest to the middle', () => {
    expect(splitText('pool-with-a-long-name')?.join('|')).toBe('pool-with-a-|long-name');
    expect(splitText('abcdef')).toBeNull();
  });
  it('keeps 100+ CPU values inside the hole and never inflates items above base', () => {
    for (const value of ['105 cores', '128.50 cores', '100%']) {
      const items: HoleItem[] = [
        item('label', 'CPU', 9.5, 1),
        item('value', value, 22, 0, false),
        item('sub', 'of 160 cores (80%)', 8, 2),
      ];
      for (const minFont of [4, 5, 10]) {
        const lines = fitHole(items, { hole: HOLE, minFont, measure: estimateMeasure });
        inside(lines, minFont);
        for (const l of lines) {
          const orig = items.find(i => i.id === l.id)!;
          expect(l.font).toBeLessThanOrEqual(orig.base + 1e-9);
        }
      }
    }
  });
});
