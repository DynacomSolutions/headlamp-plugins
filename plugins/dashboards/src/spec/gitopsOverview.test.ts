/*
 * Guards `gitops/operations-overview-t.mjs`, the script that moves the Overview tab of the
 * operations dashboard to the compact 12 by 23 kiosk layout. It runs on a scrubbed fixture: no
 * overlap, the grid is filled exactly, a second run changes nothing and no other tab changes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as script from '../../gitops/operations-overview-t.mjs';

const DIR = path.resolve(__dirname, '../../gitops');
const fixture = fs.readFileSync(path.join(DIR, 'fixtures/operations-before.json'), 'utf8');

const load = async () =>
  script as {
    transformText: (t: string) => string;
    checkGrid: (w: any[]) => void;
  };

const widgetsOf = (text: string): any[] => JSON.parse(text).tabs[0].sections[0].widgets;

describe('operations-overview-t', () => {
  it('places the widgets of the approved layout and fills 12 by 23 exactly', async () => {
    const { transformText, checkGrid } = await load();
    const widgets = widgetsOf(transformText(fixture));
    expect(widgets).toHaveLength(8);
    expect(() => checkGrid(widgets)).not.toThrow();
    const box = (id: string) => {
      const w = widgets.find(x => x.id === id);
      return [w.x, w.y, w.w, w.h];
    };
    expect(box('w-1')).toEqual([0, 0, 12, 8]);
    expect(box('w-hoard')).toEqual([0, 8, 1, 15]);
    expect(box('w-rp')).toEqual([1, 8, 3, 15]);
    expect(box('w-work')).toEqual([4, 8, 3, 15]);
    expect(box('w-ais')).toEqual([7, 8, 2, 10]);
    expect(box('w-tail')).toEqual([7, 18, 2, 5]);
    expect(box('w-3')).toEqual([9, 8, 3, 8]);
    expect(box('w-issues')).toEqual([9, 16, 3, 7]);
  });

  it('sets the opt-in flags and adds the work widget', async () => {
    const { transformText } = await load();
    const by = Object.fromEntries(widgetsOf(transformText(fixture)).map(w => [w.id, w]));
    expect(by['w-hoard'].config).toEqual({ source: 'hoarddb', layout: 'vertical' });
    expect(by['w-ais'].config).toEqual({ source: 'ais-console', compact: true });
    expect(by['w-tail'].config.fit).toBe(true);
    expect(by['w-tail'].config.lossQuery).toContain('net_ping_loss_ratio');
    expect(by['w-1'].config.layout).toBe('band');
    expect(by['w-1'].config.rings).toEqual(['cpu', 'memory', 'storage', 'gpu']);
    expect(by['w-work']).toEqual({
      id: 'w-work',
      type: 'work.inflight',
      title: 'Work in flight',
      config: { source: 'agent' },
      x: 4,
      y: 8,
      w: 3,
      h: 15,
    });
  });

  it('is idempotent', async () => {
    const { transformText } = await load();
    const once = transformText(fixture);
    expect(transformText(once)).toBe(once);
  });

  it('keeps the other tabs byte for byte', async () => {
    const { transformText } = await load();
    const before = JSON.parse(fixture);
    const after = JSON.parse(transformText(fixture));
    expect(JSON.stringify(after.tabs.slice(1))).toBe(JSON.stringify(before.tabs.slice(1)));
    expect({ ...after, tabs: 0 }).toEqual({ ...before, tabs: 0 });
  });

  it('keeps the style of the input and accepts the ConfigMap shape', async () => {
    const { transformText } = await load();
    const oneLine = JSON.stringify(JSON.parse(fixture));
    expect(transformText(oneLine)).not.toContain('\n');
    const map = JSON.stringify({ kind: 'ConfigMap', data: { 'dashboard.json': oneLine } });
    const out = JSON.parse(transformText(map));
    expect(widgetsOf(out.data['dashboard.json'])).toHaveLength(8);
  });

  it('fails loudly when the Overview tab is not the expected one', async () => {
    const { transformText } = await load();
    const spec = JSON.parse(fixture);
    spec.tabs[0].sections[0].widgets.pop();
    expect(() => transformText(JSON.stringify(spec))).toThrow(/Missing: \[w-ais\]/);
    const extra = JSON.parse(fixture);
    extra.tabs[0].sections[0].widgets.push({
      id: 'w-new',
      type: 'core.note',
      x: 0,
      y: 0,
      w: 1,
      h: 1,
    });
    expect(() => transformText(JSON.stringify(extra))).toThrow(/Unexpected: \[w-new\]/);
    const noTab = JSON.parse(fixture);
    noTab.tabs.shift();
    expect(() => transformText(JSON.stringify(noTab))).toThrow(/no tab/);
  });
});
