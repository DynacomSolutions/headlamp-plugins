import { describe, expect, it } from 'vitest';
import {
  ALL_COMPONENTS_ID,
  collectTabComponents,
  resolveSelectedComponent,
} from './mobile';
import { emptySection, Section, WidgetInstance } from './spec/model';

const widget = (id: string, x: number, y: number, title = ''): WidgetInstance => ({
  id,
  type: 'core.header',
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
});

describe('resolveSelectedComponent', () => {
  const s1: Section = {
    ...emptySection('Main'),
    id: 'sec-1',
    widgets: [widget('w-1', 0, 0, 'One'), widget('w-2', 6, 0, 'Two')],
  };
  const items = collectTabComponents([s1], w => w.title);

  it('defaults to the first component when no selection is set or the id is unknown', () => {
    expect(resolveSelectedComponent(items, '')).toBe('w-1');
    expect(resolveSelectedComponent(items, 'missing')).toBe('w-1');
  });

  it('keeps a valid component selection or the All view', () => {
    expect(resolveSelectedComponent(items, 'w-2')).toBe('w-2');
    expect(resolveSelectedComponent(items, ALL_COMPONENTS_ID)).toBe(ALL_COMPONENTS_ID);
  });

  it('falls back to All when there are no components', () => {
    expect(resolveSelectedComponent([], '')).toBe(ALL_COMPONENTS_ID);
  });
});
