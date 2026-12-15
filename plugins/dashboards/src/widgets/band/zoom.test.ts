import { describe, expect, it } from 'vitest';
import type { SunburstData } from '../sunburst/geometry';
import { fromFocus, pathForArc, toFocus, validPath, zoomData, zoomNames } from './zoom';

const SEP = '\u0000';
const ROOT: SunburstData = {
  capacity: 100,
  categories: [],
  nodes: [
    {
      key: 'n1',
      label: 'worker-1',
      capacity: 60,
      used: 40,
      categories: [
        {
          key: 'k8s',
          label: 'Kubernetes',
          value: 30,
          children: [
            {
              key: 'ns-a',
              label: 'ns-a',
              value: 20,
              children: [{ key: 'pod-1', label: 'pod-1', value: 20 }],
            },
            { key: 'ns-b', label: 'ns-b', value: 10 },
          ],
        },
        { key: 'system', label: 'System', value: 10 },
      ],
    },
    { key: 'n2', label: 'worker-2', capacity: 40, used: 5, categories: [] },
  ],
};

describe('band zoom', () => {
  it('gives the ring as it is at the top', () => {
    expect(zoomData(ROOT, [])).toBe(ROOT);
  });

  it('makes the arcs below the root the three levels, as a full circle', () => {
    const z = zoomData(ROOT, ['n1']);
    expect(z.nodes?.map(n => n.key)).toEqual(['k8s', 'system']);
    expect(z.capacity).toBe(40);
    expect(z.nodes?.[0]).toMatchObject({ capacity: 30, used: 30 });
    expect(z.nodes?.[0].categories.map(c => c.key)).toEqual(['ns-a', 'ns-b']);
    // The third level of the zoomed ring is the fourth level of the data.
    expect(z.nodes?.[0].categories[0].children?.map(c => c.key)).toEqual(['pod-1']);
  });

  it('goes deeper while arcs have children', () => {
    const z = zoomData(ROOT, ['n1', 'k8s', 'ns-a']);
    expect(z.nodes?.map(n => n.key)).toEqual(['pod-1']);
    expect(zoomNames(ROOT, ['n1', 'k8s', 'ns-a'])).toEqual(['worker-1', 'Kubernetes', 'ns-a']);
  });

  it('zooms on a tap of an arc that has children, in any ring', () => {
    const id = (kind: string, n: string, c: string, k: string) => [kind, n, c, k].join(SEP);
    expect(pathForArc(ROOT, [], id('node', 'n1', '', 'n1'))).toEqual(['n1']);
    expect(pathForArc(ROOT, [], id('category', 'n1', 'k8s', 'k8s'))).toEqual(['n1', 'k8s']);
    expect(pathForArc(ROOT, [], id('child', 'n1', 'k8s', 'ns-a'))).toEqual(['n1', 'k8s', 'ns-a']);
    // Inside a zoom the ids are relative to the zoomed ring.
    expect(pathForArc(ROOT, ['n1'], id('node', 'k8s', '', 'k8s'))).toEqual(['n1', 'k8s']);
    expect(pathForArc(ROOT, ['n1', 'k8s'], id('child', 'ns-a', 'pod-1', 'x'))).toBeNull();
  });

  it('does not zoom on an arc with nothing below it, or on a free arc', () => {
    const id = (kind: string, n: string, c: string, k: string) => [kind, n, c, k].join(SEP);
    expect(pathForArc(ROOT, [], id('node', 'n2', '', 'n2'))).toBeNull();
    expect(pathForArc(ROOT, [], id('category', 'n1', 'system', 'system'))).toBeNull();
    expect(pathForArc(ROOT, [], id('child', 'n1', 'k8s', 'ns-b'))).toBeNull();
    expect(pathForArc(ROOT, [], id('free', 'n1', '', 'free'))).toBeNull();
  });

  it('keeps only the part of a path that the data still has', () => {
    expect(validPath(ROOT, ['n1', 'k8s', 'gone', 'x'])).toEqual(['n1', 'k8s']);
    expect(validPath(ROOT, ['gone'])).toEqual([]);
  });

  it('keeps the zoom in the focus path of the ring that was zoomed', () => {
    expect(toFocus('cpu', ['n1', 'k8s'])).toEqual(['cpu', 'n1', 'k8s']);
    expect(toFocus('cpu', [])).toBeNull();
    expect(fromFocus(['cpu', 'n1'], 'cpu')).toEqual(['n1']);
    expect(fromFocus(['cpu', 'n1'], 'memory')).toEqual([]);
    expect(fromFocus(undefined, 'cpu')).toEqual([]);
  });
});
