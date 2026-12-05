import { cleanup, render } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@iconify/react', () => ({ Icon: (p: { icon: string }) => <i data-icon={p.icon} /> }));

import { SunburstChart } from '../widgets/sunburst/SunburstChart';
import { iconForArc } from './arcIcons';
import { iconForField, InlineIcon } from './InlineIcon';

afterEach(cleanup);

describe('inline icons', () => {
  it('gives a node field a server and a namespace field its app or a grid', () => {
    expect(iconForField('node', 'worker-1')).toEqual({ kind: 'mdi', name: 'server' });
    expect(iconForField('namespace', 'argocd')).toEqual({ kind: 'simple-icons', name: 'argo' });
    expect(iconForField('namespace', 'shop')).toEqual({ kind: 'mdi', name: 'view-grid-outline' });
  });
  it('gives no icon to an empty value or to another field', () => {
    expect(iconForField('node', '')).toBeUndefined();
    expect(iconForField('namespace', '-')).toBeUndefined();
    expect(iconForField('name', 'x')).toBeUndefined();
  });
  it('puts a brand icon on a light badge and hides the icon from a screen reader', () => {
    const { container } = render(<InlineIcon icon={{ kind: 'simple-icons', name: 'git' }} />);
    const el = container.querySelector('[data-inline-icon="simple-icons:git"]') as HTMLElement;
    expect(el.getAttribute('aria-hidden')).toBe('true');
    expect(getComputedStyle(el).backgroundColor).not.toBe('');
  });
});

describe('icons in a chart that is category first', () => {
  const data = {
    capacity: 100,
    categories: [
      {
        key: 'k8s',
        label: 'Kubernetes',
        value: 50,
        children: [
          { key: 'k8s/ns:argocd', label: 'ArgoCD', value: 25 },
          { key: 'k8s/ns:shop', label: 'Shop', value: 25 },
        ],
      },
      { key: 'system', label: 'System', value: 30 },
    ],
  };
  it('draws the icon of a category and a namespace on its arc and in the legend', () => {
    const { container } = render(
      <SunburstChart data={data} title="CPU" format={String} arcIcon={iconForArc} />
    );
    const on = (key: string) =>
      container.querySelector(`[data-arc-icon="${key}"] [data-icon]`)?.getAttribute('data-icon');
    expect(on('k8s')).toBe('mdi:kubernetes');
    expect(on('system')).toBe('mdi:cog');
    expect(on('k8s/ns:argocd')).toBe('simple-icons:argo');
    expect(container.querySelector('[data-legend-group="k8s"] [data-inline-icon="mdi:kubernetes"]')).not.toBeNull();
  });
  it('draws no icon when none is given', () => {
    const { container } = render(<SunburstChart data={data} title="CPU" format={String} />);
    expect(container.querySelector('[data-arc-icon]')).toBeNull();
  });
});
