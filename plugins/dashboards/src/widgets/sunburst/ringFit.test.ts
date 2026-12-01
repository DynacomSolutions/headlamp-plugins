import { describe, expect, it } from 'vitest';
import {
  ArcBox,
  estimateMeasure,
  FitOptions,
  fitRingLabel,
  FittedLabel,
  rectFits,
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
      for (const text of [
        'Direct Identity',
        'dynacom-pool',
        'Idle',
        'Pi',
        'Identity not reported',
      ]) {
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
        for (const text of ['Idle', 'claude-pool', 'Direct Identity', 'OpenAI']) {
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
