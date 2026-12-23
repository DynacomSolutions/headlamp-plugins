import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import { act, cleanup, renderHook } from '@testing-library/react';
import { applyLive, createSubscription, deleteLive, requestTestSend, useStateApi } from './data';

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: vi.fn() },
  ConfigStore: class {},
  K8s: {},
}));

const S: any = { group: 'example.com', version: 'v1', namespace: 'ns' };
const res = { metadata: { name: 'x' }, spec: {} };
const request = ApiProxy.request as any;

describe('body-carrying requests set a JSON content type', () => {
  beforeEach(() => request.mockReset().mockResolvedValue({}));

  const expectJson = () => {
    const bodied = request.mock.calls.filter(([, o]: any) => o && o.body !== undefined);
    expect(bodied.length).toBeGreaterThan(0);
    for (const [, o] of bodied) expect(o.headers).toEqual({ 'Content-Type': 'application/json' });
  };

  it('POST on create', async () => {
    await applyLive(S, 'NotificationChannel', res, null);
    expect(request.mock.calls[0][1].method).toBe('POST');
    expectJson();
  });

  it('PUT on update', async () => {
    await applyLive(S, 'NotificationChannel', res, { metadata: { resourceVersion: '1' } });
    expect(request.mock.calls[0][1].method).toBe('PUT');
    expectJson();
  });

  it('both POSTs when a subscription conflicts', async () => {
    request.mockRejectedValueOnce({ status: 409 });
    await createSubscription(S, res);
    expect(request.mock.calls.filter(([, o]: any) => o.method === 'POST')).toHaveLength(2);
    expectJson();
  });
});

describe('every write names the field manager', () => {
  beforeEach(() => request.mockReset().mockResolvedValue({}));
  const expectManager = () => {
    expect(request.mock.calls.length).toBeGreaterThan(0);
    for (const [url] of request.mock.calls)
      expect(url).toMatch(/[?&]fieldManager=headlamp-alerting$/);
  };

  it('POST', async () => {
    await applyLive(S, 'AlertRoute', res, null);
    expectManager();
  });
  it('PUT', async () => {
    await applyLive(S, 'AlertRoute', res, { metadata: { resourceVersion: '1' } });
    expectManager();
  });
  it('PATCH', async () => {
    await requestTestSend(S, 'x');
    expectManager();
  });
  it('DELETE', async () => {
    await deleteLive(S, 'AlertRoute', 'x');
    expectManager();
  });
  it('subscription POST', async () => {
    await createSubscription(S, res);
    expectManager();
  });
});

describe('useStateApi', () => {
  /** One entry for each request, in order. The test answers them by hand. */
  let answers: { resolve: (routing: string) => void; reject: (e: Error) => void }[];
  const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const PROXIED = 'service/ns/alerter:80/state';

  beforeEach(() => {
    vi.useFakeTimers();
    answers = [];
    request.mockReset().mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          answers.push({ resolve: routing => resolve({ routing }), reject });
        })
    );
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('starts the next poll only after the last one is over, also after an error', async () => {
    const { result, unmount } = renderHook(() => useStateApi(PROXIED));
    await advance(60_000);
    expect(answers).toHaveLength(1);

    answers[0].resolve('one');
    await advance(14_999);
    expect(result.current.routing).toBe('one');
    expect(answers).toHaveLength(1);
    await advance(1);
    expect(answers).toHaveLength(2);

    answers[1].reject(new Error('backend is away'));
    await advance(15_000);
    expect(result.current.error).toBe('backend is away');
    expect(result.current.routing).toBe('one');
    expect(answers).toHaveLength(3);

    answers[2].resolve('two');
    await advance(0);
    unmount();
    await advance(60_000);
    expect(answers).toHaveLength(3);
  });

  it('drops the answer of the old URL after a change', async () => {
    const { result, rerender } = renderHook(({ url }) => useStateApi(url), {
      initialProps: { url: PROXIED },
    });
    rerender({ url: 'service/ns/other:80/state' });
    answers[1].resolve('new');
    await advance(0);
    answers[0].resolve('old');
    await advance(0);
    expect(result.current.routing).toBe('new');
    await advance(15_000);
    expect(answers).toHaveLength(3);
  });

  it('goes on after a direct request that never ends', async () => {
    const limit = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(limit.signal);
    const fetchMock = vi.fn(
      (_url: string, { signal }: RequestInit) =>
        new Promise((_resolve, reject) => {
          signal!.addEventListener('abort', () => reject(new Error('timed out')));
        })
    );
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useStateApi('https://alerts.example.com/state'));
    await advance(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    limit.abort();
    await advance(15_000);
    expect(result.current.error).toBe('timed out');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
