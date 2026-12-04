import { cleanup, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@iconify/react', () => ({ Icon: (p: { icon: string }) => <i data-icon={p.icon} /> }));

import { createRefreshStore } from '../refreshStore';
import { refreshChoices, RefreshControls,refreshLabel } from './RefreshStatus';

afterEach(cleanup);

describe('refresh labels', () => {
  it('names a preset and an interval that is not a preset', () => {
    expect(refreshLabel(60)).toBe('1 min');
    expect(refreshLabel(45)).toBe('45 s');
    expect(refreshLabel(120)).toBe('2 min');
    expect(refreshLabel(90)).toBe('1 min 30 s');
    expect(refreshLabel(7200)).toBe('2 h');
    expect(refreshLabel(5400)).toBe('1 h 30 min');
  });

  it('adds an off-list value to the choices in order', () => {
    expect(refreshChoices(45).map(o => o.seconds)).toEqual([0, 10, 30, 45, 60, 300, 900]);
    expect(refreshChoices(30)).toHaveLength(6);
  });

  it('shows an off-list value in the select without a crash', () => {
    render(
      <RefreshControls
        store={createRefreshStore()}
        seconds={45}
        onSecondsChange={() => undefined}
      />
    );
    expect(screen.getByText('45 s')).toBeTruthy();
  });
});
