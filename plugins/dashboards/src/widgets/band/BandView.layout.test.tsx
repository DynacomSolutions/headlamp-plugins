/* BandView stacks its table and rings below BAND_STACK_WIDTH on non-kiosk viewports. */
import { createTheme, ThemeProvider } from '@mui/material/styles';
import { cleanup, render } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { PanelRing } from '../panels/model';
import { BAND_STACK_WIDTH, BandView } from './BandView';

afterEach(cleanup);

function withBoxSize(width: number, height: number, run: () => void): void {
  const clientW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  const clientH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => width,
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => height,
  });
  try {
    run();
  } finally {
    if (clientW) Object.defineProperty(HTMLElement.prototype, 'clientWidth', clientW);
    if (clientH) Object.defineProperty(HTMLElement.prototype, 'clientHeight', clientH);
  }
}

const ring = (id: 'cpu' | 'memory', label: string, unit: string): PanelRing => ({
  id,
  label,
  unit,
  capacity: 20,
  used: 8,
  segments: [],
  nodes: [
    { key: 'node:a', label: 'worker-1', capacity: 10, used: 5, segments: [] },
    { key: 'node:b', label: 'worker-2', capacity: 10, used: 3, segments: [] },
  ],
});

const theme = createTheme({ palette: { mode: 'dark' } });
const renderBand = (kiosk = false) =>
  render(
    <ThemeProvider theme={theme}>
      <BandView
        cpu={ring('cpu', 'CPU', 'cores')}
        memory={ring('memory', 'Memory', 'GiB')}
        rings={['cpu', 'memory', 'storage', 'gpu']}
        data={{ errors: [] }}
        kiosk={kiosk}
      />
    </ThemeProvider>
  );

describe('BandView narrow viewport stacking', () => {
  it('stacks the table with horizontal scroll and 2-column rings at width 375', () => {
    withBoxSize(375, 420, () => {
      const { container } = renderBand(false);
      const root = container.querySelector('[data-usage-pair]') as HTMLElement;
      expect(root.getAttribute('data-band-stacked')).toBe('true');
      expect(root.getAttribute('role')).toBe('region');
      expect(root.getAttribute('tabindex')).toBe('0');
      const scroll = container.querySelector('[data-band-scroll]') as HTMLElement;
      expect(scroll).not.toBeNull();
      expect(scroll.getAttribute('role')).toBe('region');
      expect(scroll.getAttribute('tabindex')).toBe('0');
      const rings = container.querySelector('[data-band-rings]') as HTMLElement;
      expect(getComputedStyle(rings).display).toBe('grid');
      const expectedSide = Math.max(110, Math.min(180, Math.floor((375 - 8) / 2)));
      expect(expectedSide).toBeGreaterThanOrEqual(110);
      const svgs = [...rings.querySelectorAll<SVGSVGElement>('svg')];
      expect(svgs).toHaveLength(2);
      for (const svg of svgs) {
        const w = Number.parseFloat(svg.style.width || '0');
        expect(w).toBeGreaterThanOrEqual(110);
        expect(w).toBe(expectedSide);
      }
      const empties = [...rings.querySelectorAll<HTMLElement>('[data-band-empty]')];
      expect(empties).toHaveLength(2);
      for (const empty of empties) {
        expect(getComputedStyle(empty).width).toBe(`${expectedSide}px`);
      }
    });
  });

  it(`keeps the side-by-side layout at desktop width 1200 (>= ${BAND_STACK_WIDTH})`, () => {
    withBoxSize(1200, 400, () => {
      const { container } = renderBand(false);
      const root = container.querySelector('[data-usage-pair]') as HTMLElement;
      expect(root.getAttribute('data-band-stacked')).toBeNull();
      expect(container.querySelector('[data-band-scroll]')).toBeNull();
      const rings = container.querySelector('[data-band-rings]') as HTMLElement;
      expect(getComputedStyle(rings).display).toBe('flex');
    });
  });

  it('keeps the side-by-side layout in kiosk mode even at width 375', () => {
    withBoxSize(375, 420, () => {
      const { container } = renderBand(true);
      const root = container.querySelector('[data-usage-pair]') as HTMLElement;
      expect(root.getAttribute('data-band-stacked')).toBeNull();
      expect(container.querySelector('[data-band-scroll]')).toBeNull();
      const rings = container.querySelector('[data-band-rings]') as HTMLElement;
      expect(getComputedStyle(rings).display).toBe('flex');
    });
  });
});
