import { cleanup, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { fitCount, FitRows, MORE_HEIGHT } from './FitRows';
import { mockFitSizes, shownRows } from './fitTestUtil';

describe('fitCount', () => {
  it('shows every row that fits, with no "+N more" room', () => {
    expect(fitCount([30, 30, 30], 90)).toBe(3);
    expect(fitCount([], 0)).toBe(0);
  });
  it('keeps room for the "+N more" line when a row is hidden', () => {
    expect(fitCount([30, 30, 30, 30], 100)).toBe(2);
    expect(fitCount([30, 30, 30, 30], 100 - MORE_HEIGHT - 1)).toBe(1);
    expect(fitCount([30, 30, 30, 30], 30 + MORE_HEIGHT)).toBe(1);
  });
  it('shows no row that is cut', () => {
    expect(fitCount([50, 50], 60)).toBe(0);
  });
  it('counts rows of different heights', () => {
    expect(fitCount([20, 60, 20, 20], 20 + 60 + MORE_HEIGHT)).toBe(2);
  });
});

describe('FitRows', () => {
  let restore = () => {};
  afterEach(() => {
    cleanup();
    restore();
  });
  const rows = (n: number) =>
    Array.from({ length: n }, (_, i) => (
      <span key={i} data-row={i}>
        row {i}
      </span>
    ));

  it('shows only the rows that fit and "+N more"', () => {
    restore = mockFitSizes(150, 40);
    const { container } = render(<FitRows rows={rows(10)} label="List" />);
    // 150 - 20 (more line) = 130, so 3 rows of 40.
    expect(shownRows(container)).toHaveLength(3);
    expect(screen.getByText('+7 more')).toBeTruthy();
    // The hidden rows are out of the flow and invisible.
    const hidden = Array.from(container.querySelectorAll('[data-fit-row][aria-hidden="true"]'));
    expect(hidden).toHaveLength(7);
    expect(getComputedStyle(hidden[0]).visibility).toBe('hidden');
  });

  it('shows every row and no "+N more" when all fit', () => {
    restore = mockFitSizes(400, 40);
    const { container } = render(<FitRows rows={rows(5)} />);
    expect(shownRows(container)).toHaveLength(5);
    expect(container.querySelector('[data-fit-more]')).toBeNull();
  });

  it('counts the gap in the row height', () => {
    restore = mockFitSizes(150, 40);
    const { container } = render(<FitRows rows={rows(10)} gap={6} />);
    expect(shownRows(container)).toHaveLength(3);
    expect(getComputedStyle(shownRows(container)[0]).paddingBottom).toBe('6px');
  });
});
