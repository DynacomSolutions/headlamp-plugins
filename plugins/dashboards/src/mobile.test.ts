import { act, render } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { GRID_MARGIN, ROW_HEIGHT } from './layout';
import {
  ALL_COMPONENTS_ID,
  collectTabComponents,
  measureRemainingViewportHeight,
  MIN_MOBILE_WIDGET_ROWS,
  mobileWidgetHeight,
  resolveSelectedComponent,
  useRemainingViewportHeight,
} from './mobile';
import { emptySection, Section, WidgetInstance } from './spec/model';

const widget = (
  id: string,
  x: number,
  y: number,
  title = '',
  type = 'core.header'
): WidgetInstance => ({
  id,
  type,
  title,
  config: {},
  x,
  y,
  w: 6,
  h: 4,
});

describe('collectTabComponents', () => {
  it('orders widgets by section order, then row y, then column x', () => {
    const s1: Section = {
      ...emptySection('Top'),
      id: 'sec-1',
      widgets: [widget('w-b', 6, 0, 'B'), widget('w-a', 0, 0, 'A'), widget('w-c', 0, 4)],
    };
    const s2: Section = {
      ...emptySection('Bottom'),
      id: 'sec-2',
      widgets: [widget('w-d', 0, 0, 'D')],
    };
    const items = collectTabComponents([s1, s2], w => w.title || `Fallback ${w.id}`);
    expect(items.map(i => [i.widget.id, i.label, i.sectionId])).toEqual([
      ['w-a', 'A', 'sec-1'],
      ['w-b', 'B', 'sec-1'],
      ['w-c', 'Fallback w-c', 'sec-1'],
      ['w-d', 'D', 'sec-2'],
    ]);
  });

  it('disambiguates duplicate labels with section titles and numbers', () => {
    const s1: Section = {
      ...emptySection('Top'),
      id: 'sec-1',
      widgets: [widget('w-1', 0, 0, 'Metrics', 'promql.table'), widget('w-2', 6, 0, 'Metrics', 'promql.table')],
    };
    const s2: Section = {
      ...emptySection('Bottom'),
      id: 'sec-2',
      widgets: [widget('w-3', 0, 0, 'Metrics', 'promql.table')],
    };
    const items = collectTabComponents([s1, s2], w => w.title);
    expect(items.map(i => i.label)).toEqual([
      'Metrics (Top) 1',
      'Metrics (Top) 2',
      'Metrics (Bottom)',
    ]);
  });
});

describe('resolveSelectedComponent', () => {
  const s1: Section = {
    ...emptySection('Main'),
    id: 'sec-1',
    widgets: [
      widget('w-head', 0, 0, 'Banner', 'core.header'),
      widget('w-1', 0, 2, 'One', 'promql.table'),
      widget('w-2', 6, 2, 'Two', 'promql.table'),
    ],
  };
  const items = collectTabComponents([s1], w => w.title);

  it('defaults to the first non-decorative component when no selection is set or the id is unknown', () => {
    expect(resolveSelectedComponent(items, '')).toBe('w-1');
    expect(resolveSelectedComponent(items, 'missing')).toBe('w-1');
  });

  it('keeps a valid component selection (including a header) or the All view', () => {
    expect(resolveSelectedComponent(items, 'w-head')).toBe('w-head');
    expect(resolveSelectedComponent(items, 'w-2')).toBe('w-2');
    expect(resolveSelectedComponent(items, ALL_COMPONENTS_ID)).toBe(ALL_COMPONENTS_ID);
  });

  it('falls back to the first widget when every widget is decorative', () => {
    const onlyHeaders = collectTabComponents(
      [{ ...emptySection('Main'), id: 'sec-h', widgets: [widget('h-1', 0, 0, 'H1')] }],
      w => w.title
    );
    expect(resolveSelectedComponent(onlyHeaders, '')).toBe('h-1');
  });

  it('falls back to All when there are no components', () => {
    expect(resolveSelectedComponent([], '')).toBe(ALL_COMPONENTS_ID);
  });
});

describe('mobileWidgetHeight', () => {
  it('computes explicit pixel height from grid rows and margin, falling back to minimum rows', () => {
    expect(mobileWidgetHeight({ h: 4 })).toBe(4 * ROW_HEIGHT + 3 * GRID_MARGIN[1]);
    expect(mobileWidgetHeight({ h: 0 })).toBe(
      MIN_MOBILE_WIDGET_ROWS * ROW_HEIGHT + (MIN_MOBILE_WIDGET_ROWS - 1) * GRID_MARGIN[1]
    );
  });
});

describe('measureRemainingViewportHeight', () => {
  const originalScrollY = window.scrollY;
  const originalInnerHeight = window.innerHeight;

  afterEach(() => {
    Object.defineProperty(window, 'scrollY', { configurable: true, value: originalScrollY });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: originalInnerHeight });
    document.body.innerHTML = '';
  });

  it('accounts for window scrollY, bottom padding, and footer height', () => {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 });
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 120 });

    const page = document.createElement('div');
    page.setAttribute('data-dashboard-page', '');
    page.style.paddingBottom = '24px';

    const panel = document.createElement('div');
    panel.getBoundingClientRect = () =>
      ({ top: 100, bottom: 300, left: 0, right: 390, width: 390, height: 200, x: 0, y: 100, toJSON: () => ({}) }) as DOMRect;

    const footer = document.createElement('div');
    footer.setAttribute('data-band', 'footer');
    Object.defineProperty(footer, 'offsetHeight', { configurable: true, value: 40 });

    page.appendChild(panel);
    page.appendChild(footer);
    document.body.appendChild(page);

    // top = 100 + 120 = 220; below = 24 + 40 = 64; remaining = 844 - 220 - 64 = 560
    expect(measureRemainingViewportHeight(panel)).toBe(560);
  });

  it('re-measures when a sibling is dynamically inserted above the panel', async () => {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 });
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });

    let panelTop = 100;
    function Harness() {
      const [el, setEl] = React.useState<HTMLDivElement | null>(null);
      const height = useRemainingViewportHeight(el, true);
      return React.createElement(
        'div',
        { 'data-dashboard-page': '' },
        React.createElement('div', {
          ref: (node: HTMLDivElement | null) => {
            if (node) {
              node.getBoundingClientRect = () =>
                ({
                  top: panelTop,
                  bottom: panelTop + 200,
                  left: 0,
                  right: 390,
                  width: 390,
                  height: 200,
                  x: 0,
                  y: panelTop,
                  toJSON: () => ({}),
                }) as DOMRect;
            }
            setEl(node);
          },
          'data-testid': 'panel',
          'data-height': height ?? '',
        })
      );
    }

    const { getByTestId } = render(React.createElement(Harness));
    expect(getByTestId('panel').getAttribute('data-height')).toBe('744');

    const page = document.querySelector('[data-dashboard-page]')!;
    panelTop = 180;
    await act(async () => {
      const hint = document.createElement('div');
      hint.textContent = 'Open chat';
      page.insertBefore(hint, getByTestId('panel'));
      await Promise.resolve();
    });
    expect(getByTestId('panel').getAttribute('data-height')).toBe('664');
  });
});
