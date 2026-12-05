/* The arcs of a ring draw the icon of their kind, as the Usage dashboard page does. */
import { createTheme, ThemeProvider } from '@mui/material/styles';
import { cleanup, render } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@iconify/react', () => ({ Icon: (p: { icon: string }) => <i data-icon={p.icon} /> }));

import { iconForArc } from '../../icons/arcIcons';
import { NodeRing, useNodeColours } from './NodeRing';

afterEach(cleanup);

const kids = (keys: Array<[string, string]>) =>
  keys.map(([key, label]) => ({ key, label, value: 10 }));
const data = {
  capacity: 120,
  categories: [],
  nodes: [
    {
      key: 'node:worker-1',
      label: 'worker-1',
      capacity: 60,
      used: 60,
      categories: [
        {
          key: 'k8s',
          label: 'Kubernetes',
          value: 30,
          children: kids([
            ['k8s/ns:argocd', 'ArgoCD'],
            ['k8s/ns:shop', 'Shop'],
            ['k8s/ns:shop/pod:cart-1', 'cart-1'],
          ]),
        },
        {
          key: 'system',
          label: 'System',
          value: 20,
          children: kids([
            ['system/cg:k3s.service', 'k3s'],
            ['system/kernel', 'Kernel and cache'],
          ]),
        },
        { key: 't3', label: 'T3 Code', value: 10, children: kids([['t3/p:web', 'web']]) },
      ],
    },
    { key: 'node:worker-2', label: 'worker-2', capacity: 60, used: 0, categories: [] },
  ],
};

function Ring(props: { style: 'text' | 'icons'; ringLabels?: boolean; size?: number }) {
  const colours = useNodeColours([data.nodes]);
  return (
    <NodeRing
      data={data}
      format={String}
      title="CPU"
      colours={colours}
      shown={null}
      onActive={() => undefined}
      onPick={() => undefined}
      size={props.size ?? 900}
      arcIcon={iconForArc}
      labelStyle={props.style}
      ringLabels={props.ringLabels}
    />
  );
}
const draw = (p: React.ComponentProps<typeof Ring>) =>
  render(
    <ThemeProvider theme={createTheme({ palette: { mode: 'dark' } })}>
      <Ring {...p} />
    </ThemeProvider>
  ).container;
const iconOf = (c: HTMLElement, key: string) =>
  c.querySelector(`[data-node-icon="${key}"] [data-icon]`)?.getAttribute('data-icon');

describe('arc icons of a ring', () => {
  it('draws the icon of every kind of arc: node, category, namespace and pod', () => {
    const c = draw({ style: 'text', ringLabels: true });
    expect(iconOf(c, 'node:worker-1')).toBe('mdi:server');
    expect(iconOf(c, 'k8s')).toBe('mdi:kubernetes');
    expect(iconOf(c, 'system')).toBe('mdi:cog');
    expect(iconOf(c, 't3')).toBe('mdi:robot');
    expect(iconOf(c, 'k8s/ns:argocd')).toBe('simple-icons:argo');
    expect(iconOf(c, 'k8s/ns:shop')).toBe('mdi:view-grid-outline');
    expect(iconOf(c, 'k8s/ns:shop/pod:cart-1')).toBe('mdi:cube-outline');
    expect(iconOf(c, 'system/kernel')).toBe('mdi:linux');
  });
  it('puts no icon on the free capacity', () => {
    const c = draw({ style: 'text', ringLabels: true });
    expect(c.querySelector('[data-label-arc="free"]')).toBeNull();
  });
  it('shows the name of an arc beside its icon in the normal view', () => {
    const c = draw({ style: 'text', ringLabels: true });
    expect(c.querySelector('[data-node-label="node:worker-1"]')?.textContent).toBe('worker-1');
    expect(c.querySelector('[data-node-label="k8s"]')?.textContent).toBe('Kubernetes');
  });
  it('shows icons and no text on any arc in the icons-only style', () => {
    const c = draw({ style: 'icons', ringLabels: true });
    expect(c.querySelectorAll('[data-node-icon]').length).toBeGreaterThan(8);
    expect(c.querySelector('text[data-node-label]')).toBeNull();
    expect(c.querySelector('[data-ring-label]')).toBeNull();
    // An icon alone stays upright: it is not turned with the arc.
    expect(c.querySelector('[data-label-arc="node"]')?.getAttribute('transform')).toBeNull();
  });
  it('shows no icon in an arc that is too small for it', () => {
    const c = draw({ style: 'icons', size: 120 });
    // 120 px is 0.6 px a unit: 10 px icons do not fit any arc.
    expect(c.querySelector('[data-node-icon]')).toBeNull();
  });
});
