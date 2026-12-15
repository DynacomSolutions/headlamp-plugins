/* A zoomed ring must never change the colours of the rings that are already on screen. */
import { createTheme, ThemeProvider } from '@mui/material/styles';
import { renderHook } from '@testing-library/react';
import React from 'react';
import { describe, expect, it } from 'vitest';
import type { SunburstNode } from './geometry';
import { useNodeColours } from './NodeRing';

const node = (key: string, categories: string[]): SunburstNode =>
  ({
    key,
    label: key,
    capacity: 10,
    categories: categories.map(c => ({ key: c, label: c, value: 1, children: [] })),
  } as unknown as SunburstNode);

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <ThemeProvider theme={createTheme({ palette: { mode: 'dark' } })}>{children}</ThemeProvider>
);

describe('useNodeColours', () => {
  const base = [[node('worker-1', ['k8s', 'system'])]];
  // Zoomed into Kubernetes: its namespaces sort between `k8s` and `system`.
  const zoomed = [[node('worker-1', ['ns-a', 'ns-b'])]];

  it('keeps the colours of the base keys when a zoomed ring adds keys', () => {
    const before = renderHook(() => useNodeColours(base), { wrapper }).result.current;
    const after = renderHook(() => useNodeColours(base, zoomed), { wrapper }).result.current;
    expect(after.baseColour('k8s')).toBe(before.baseColour('k8s'));
    expect(after.baseColour('system')).toBe(before.baseColour('system'));
  });

  it('gives the new keys of a zoomed ring their own colours', () => {
    const c = renderHook(() => useNodeColours(base, zoomed), { wrapper }).result.current;
    const all = ['k8s', 'system', 'ns-a', 'ns-b'].map(k => c.baseColour(k));
    expect(new Set(all).size).toBe(4);
  });
});
