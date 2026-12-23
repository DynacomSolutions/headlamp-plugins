import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const request = vi.fn();
vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: (...args: unknown[]) => request(...args) },
  ConfigStore: class {},
}));

import { useAgentResource } from './data';

const SETTINGS = { backend: 'service/ns/backend:80', refreshSeconds: 10 };

describe('useAgentResource', () => {
  /** One entry for each request, in order. The test answers them by hand. */
  let answers: { resolve: (node: string) => void; reject: (e: Error) => void }[];
  const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  beforeEach(() => {
    vi.useFakeTimers();
    answers = [];
    request.mockReset().mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          answers.push({ resolve: node => resolve({ node }), reject });
        })
    );
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('starts the next poll only after the last one is over, also after an error', async () => {
    const { result, unmount } = renderHook(() => useAgentResource(SETTINGS));
    await advance(60_000);
    expect(answers).toHaveLength(1);

    answers[0].resolve('worker-1');
    await advance(9_999);
    expect(result.current.state?.node).toBe('worker-1');
    expect(answers).toHaveLength(1);
    await advance(1);
    expect(answers).toHaveLength(2);

    answers[1].reject(new Error('backend is away'));
    await advance(10_000);
    expect(result.current.error).toBe('backend is away');
    expect(result.current.state?.node).toBe('worker-1');
    expect(answers).toHaveLength(3);

    answers[2].resolve('worker-2');
    await advance(0);
    unmount();
    await advance(60_000);
    expect(answers).toHaveLength(3);
  });

  it('drops the answer of a request that a refresh replaced', async () => {
    const { result } = renderHook(() => useAgentResource(SETTINGS));
    act(() => result.current.refresh());
    expect(answers).toHaveLength(2);
    answers[0].resolve('old');
    await advance(0);
    expect(result.current.state).toBeNull();

    answers[1].resolve('new');
    await advance(0);
    expect(result.current.state?.node).toBe('new');
    // Only the newest request starts a timer.
    await advance(10_000);
    expect(answers).toHaveLength(3);
  });
});
