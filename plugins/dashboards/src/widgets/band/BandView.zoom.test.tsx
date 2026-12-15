/* A tap on an arc of a band ring zooms in, the centre goes up, and the zoom path is the focus path. */
import { createTheme, ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PanelRing } from '../panels/model';
import { BandView } from './BandView';

afterEach(cleanup);

const client = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
const clientH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => 1600,
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => 400,
  });
  return () => {
    if (client) Object.defineProperty(HTMLElement.prototype, 'clientWidth', client);
    if (clientH) Object.defineProperty(HTMLElement.prototype, 'clientHeight', clientH);
  };
});

const cpu: PanelRing = {
  id: 'cpu',
  label: 'CPU',
  unit: 'cores',
  capacity: 20,
  used: 8,
  segments: [],
  nodes: [
    {
      key: 'node:a',
      label: 'worker-1',
      capacity: 10,
      used: 6,
      segments: [
        {
          key: 'k8s',
          label: 'Kubernetes',
          value: 5,
          children: [
            {
              key: 'ns-a',
              label: 'ns-a',
              value: 4,
              children: [{ key: 'pod-1', label: 'pod-1', value: 4 }],
            },
            { key: 'ns-b', label: 'ns-b', value: 1 },
          ],
        },
        { key: 'system', label: 'System', value: 1 },
      ],
    },
    { key: 'node:b', label: 'worker-2', capacity: 10, used: 2, segments: [] },
  ],
};

const theme = createTheme({ palette: { mode: 'dark' } });
const view = (props: Partial<React.ComponentProps<typeof BandView>> = {}) => (
  <ThemeProvider theme={theme}>
    <BandView cpu={cpu} rings={['cpu']} data={{ errors: [] }} kiosk {...props} />
  </ThemeProvider>
);
const arc = (c: HTMLElement, kind: string, key: string) =>
  c.querySelector(`[data-ring="CPU"] [data-arc="${kind}"][data-key="${key}"]`) as Element;
const keys = (c: HTMLElement, kind: string) =>
  [...c.querySelectorAll(`[data-ring="CPU"] [data-arc="${kind}"]`)].map(e =>
    e.getAttribute('data-key')
  );
const centre = (c: HTMLElement) => c.querySelector('[data-centre-tap]') as Element | null;
const centreText = (c: HTMLElement) => c.querySelector('[data-sunburst-centre]')?.textContent ?? '';

describe('band ring zoom', () => {
  it('pushes the path to the focus on a tap of an arc with children', () => {
    const setFocus = vi.fn();
    const { container } = render(view({ focus: [], setFocus }));
    fireEvent.click(arc(container, 'node', 'node:a'));
    expect(setFocus).toHaveBeenLastCalledWith(['cpu', 'node:a']);
    fireEvent.click(arc(container, 'category', 'k8s'));
    expect(setFocus).toHaveBeenLastCalledWith(['cpu', 'node:a', 'k8s']);
  });

  it('draws the level of the focus path and names it, so Back re-renders the level', () => {
    const { container, rerender } = render(view({ focus: ['cpu', 'node:a'], setFocus: vi.fn() }));
    expect(keys(container, 'node')).toEqual(['k8s', 'system']);
    expect(centreText(container)).toContain('worker-1');
    rerender(view({ focus: ['cpu', 'node:a', 'k8s', 'ns-a'], setFocus: vi.fn() }));
    expect(keys(container, 'node')).toEqual(['pod-1']);
    expect(centreText(container)).toContain('ns-a');
    // Back removes a step from the focus.
    rerender(view({ focus: ['cpu', 'node:a'], setFocus: vi.fn() }));
    expect(keys(container, 'node')).toEqual(['k8s', 'system']);
    rerender(view({ focus: undefined, setFocus: vi.fn() }));
    expect(keys(container, 'node')).toEqual(['node:a', 'node:b']);
    expect(centre(container)).toBeNull();
  });

  it('goes up one level on a tap of the centre', () => {
    const setFocus = vi.fn();
    const { container } = render(view({ focus: ['cpu', 'node:a', 'k8s'], setFocus }));
    const tap = centre(container) as Element;
    expect(tap.getAttribute('data-centre-tap')).toBe('up');
    fireEvent.click(tap);
    expect(setFocus).toHaveBeenLastCalledWith(['cpu', 'node:a']);
    cleanup();
    const top = render(view({ focus: ['cpu', 'node:a'], setFocus }));
    fireEvent.click(centre(top.container) as Element);
    expect(setFocus).toHaveBeenLastCalledWith(null);
  });

  it('does not zoom on an arc with no children, it highlights', () => {
    const setFocus = vi.fn();
    const { container } = render(view({ focus: [], setFocus }));
    fireEvent.click(arc(container, 'node', 'node:b'));
    expect(setFocus).not.toHaveBeenCalled();
    fireEvent.click(arc(container, 'category', 'system'));
    expect(setFocus).not.toHaveBeenCalled();
    expect(centre(container)?.getAttribute('data-centre-tap')).toBe('clear');
  });

  it('keeps the zoom in its own state when the dashboard gives no setFocus', () => {
    const { container } = render(view());
    fireEvent.click(arc(container, 'node', 'node:a'));
    expect(keys(container, 'node')).toEqual(['k8s', 'system']);
    fireEvent.click(centre(container) as Element);
    expect(keys(container, 'node')).toEqual(['node:a', 'node:b']);
  });

  it('ignores a focus path of another ring or of an arc that is gone', () => {
    const { container } = render(view({ focus: ['memory', 'node:a'], setFocus: vi.fn() }));
    expect(keys(container, 'node')).toEqual(['node:a', 'node:b']);
    cleanup();
    const gone = render(view({ focus: ['cpu', 'node:z'], setFocus: vi.fn() }));
    expect(keys(gone.container, 'node')).toEqual(['node:a', 'node:b']);
  });
});
