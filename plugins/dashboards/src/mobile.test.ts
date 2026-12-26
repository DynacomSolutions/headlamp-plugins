import { describe, expect, it } from 'vitest';
import {
  ALL_COMPONENTS_ID,
  collectTabComponents,
  resolveSelectedComponent,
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
