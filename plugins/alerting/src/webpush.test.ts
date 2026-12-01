import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  channelFromResource,
  channelResource,
  DEFAULT_SETTINGS,
  deviceLabel,
  emptyChannel,
  parseStatePayload,
  pushSupport,
  subscriptionName,
  subscriptionParts,
  subscriptionResource,
  urlBase64ToBytes,
  validateChannel,
} from './model';

const S = DEFAULT_SETTINGS;

describe('webpush channel', () => {
  it('round-trips ttl and urgency', () => {
    const f = {
      ...emptyChannel(),
      alertKinds: ['urgent' as const],
      name: 'push',
      type: 'webpush' as const,
      webpushTtl: '600',
      webpushUrgency: 'high',
    };
    const cr = channelResource(f, S);
    expect(cr.spec).toEqual({
      type: 'webpush',
      enabled: true,
      alertKinds: ['urgent'],
      webpush: { ttl: 600, urgency: 'high' },
    });
    const back = channelFromResource(cr);
    expect([back.type, back.webpushTtl, back.webpushUrgency]).toEqual(['webpush', '600', 'high']);
  });
  it('emits an empty webpush object and validates ttl', () => {
    const f = {
      ...emptyChannel(),
      alertKinds: ['urgent' as const],
      name: 'push',
      type: 'webpush' as const,
    };
    expect(channelResource(f, S).spec.webpush).toEqual({});
    expect(validateChannel(f)).toEqual([]);
    expect(validateChannel({ ...f, webpushTtl: 'abc' })).toHaveLength(1);
  });
  it('reads the public key from the state payload', () => {
    expect(parseStatePayload({ webpush: { publicKey: 'abc' } }).webpushPublicKey).toBe('abc');
    expect(parseStatePayload({ webpush: { publicKey: null } }).webpushPublicKey).toBeUndefined();
    expect(parseStatePayload({}).webpushPublicKey).toBeUndefined();
  });
});

describe('device helpers', () => {
  it('decodes base64url keys', () => {
    expect(Array.from(urlBase64ToBytes('AQID_w'))).toEqual([1, 2, 3, 255]);
  });
  it('extracts subscription parts as base64url', () => {
    const buf = (...n: number[]) => Uint8Array.from(n).buffer;
    const sub = {
      endpoint: 'https://push.example.com/x',
      getKey: (k: string) => (k === 'auth' ? buf(251, 255) : buf(1, 2, 3)),
    };
    expect(subscriptionParts(sub as any)).toEqual({
      endpoint: 'https://push.example.com/x',
      keys: { p256dh: 'AQID', auth: '-_8' },
    });
  });
  it('derives a stable resource name', async () => {
    const a = await subscriptionName('https://push.example.com/a');
    expect(a).toMatch(/^push-[0-9a-f]{20}$/);
    expect(await subscriptionName('https://push.example.com/a')).toBe(a);
    expect(await subscriptionName('https://push.example.com/b')).not.toBe(a);
  });
  it('labels devices', () => {
    expect(
      deviceLabel('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36')
    ).toBe('Chrome on Linux');
    expect(
      deviceLabel(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit Version/17 Mobile Safari/604'
      )
    ).toBe('Safari on iOS');
    expect(deviceLabel('Mozilla/5.0 (Windows NT 10.0) Gecko/20100101 Firefox/120.0')).toBe(
      'Firefox on Windows'
    );
  });
  it('builds the PushSubscription resource', () => {
    const r = subscriptionResource(
      'push',
      { endpoint: 'https://push.example.com/x', keys: { p256dh: 'k', auth: 'a' } },
      'push-1',
      'Chrome on Linux',
      'UA',
      S
    );
    expect(r).toMatchObject({
      apiVersion: 'alerting.example.com/v1alpha1',
      kind: 'PushSubscription',
      metadata: { name: 'push-1', namespace: 'monitoring' },
      spec: {
        channel: 'push',
        label: 'Chrome on Linux',
        userAgent: 'UA',
        keys: { p256dh: 'k', auth: 'a' },
      },
    });
  });
  it('detects iOS install requirement', () => {
    const base = {
      standalone: false,
      hasServiceWorker: true,
      hasPushManager: false,
      hasNotification: false,
    };
    const ios = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)';
    expect(pushSupport({ ...base, ua: ios })).toBe('needs-install');
    expect(
      pushSupport({
        ...base,
        ua: ios,
        standalone: true,
        hasPushManager: true,
        hasNotification: true,
      })
    ).toBe('ok');
    expect(pushSupport({ ...base, ua: 'Chrome Linux' })).toBe('unsupported');
    expect(
      pushSupport({ ...base, ua: 'Chrome Linux', hasPushManager: true, hasNotification: true })
    ).toBe('ok');
  });
});

describe('service worker', () => {
  function createCacheMock() {
    const stores = new Map<string, Map<string, string>>();
    return {
      open: async (name: string) => {
        let store = stores.get(name);
        if (!store) {
          store = new Map<string, string>();
          stores.set(name, store);
        }
        return {
          put: async (key: string, response: { text: () => Promise<string> }) => {
            store!.set(key, await response.text());
          },
          match: async (key: string) => {
            const val = store!.get(key);
            return val === undefined ? undefined : { text: async () => val };
          },
        };
      },
    };
  }

  function load(cachesMock?: ReturnType<typeof createCacheMock>) {
    const handlers: Record<string, (e: any) => void> = {};
    const shown: any[] = [];
    const open = new Map<string, any>();
    const self: any = {
      location: {
        origin: 'https://dash.example.com',
        href: 'https://dash.example.com/plugins/alerting/sw.js',
      },
      skipWaiting: vi.fn(),
      addEventListener: (n: string, h: any) => (handlers[n] = h),
      registration: {
        getNotifications: async (filter?: { tag?: string }) => {
          const list = Array.from(open.values());
          return filter && filter.tag ? list.filter(n => n.tag === filter.tag) : list;
        },
        showNotification: (title: string, options: any) => {
          shown.push([title, options]);
          const key = options.tag || `anon-${shown.length}`;
          open.set(key, {
            title,
            body: options.body,
            tag: options.tag,
            badge: options.badge,
            data: options.data,
            requireInteraction: options.requireInteraction,
            close: () => open.delete(key),
          });
          return Promise.resolve();
        },
      },
      clients: { claim: vi.fn(), matchAll: vi.fn(), openWindow: vi.fn(() => Promise.resolve()) },
    };
    if (cachesMock) {
      self.caches = cachesMock;
    }
    const helper = readFileSync('../../shared/push/aggregate.js', 'utf8');
    const worker = readFileSync('sw.js', 'utf8');
    new Function('self', 'importScripts', `${helper}\n${worker}`)(self, () => undefined);
    return { handlers, shown, open, self };
  }

  const pushEvent = (payload: any) => {
    const waits: Promise<any>[] = [];
    return {
      data: { json: () => payload, text: () => 'raw' },
      waitUntil: (p: Promise<any>) => waits.push(p),
      waits,
    };
  };

  const messageEvent = (data: any) => {
    const waits: Promise<any>[] = [];
    return {
      data,
      waitUntil: (p: Promise<any>) => waits.push(p),
      waits,
    };
  };

  it('shows a single urgent push with fixed tag, badge.png and one item', async () => {
    const { handlers, shown } = load();
    const e = pushEvent({ title: 'Down', body: 'b', kind: 'urgent', url: '/x', tag: 't' });
    handlers.push(e);
    await Promise.all(e.waits);
    expect(shown[0][0]).toBe('Down');
    expect(shown[0][1]).toMatchObject({
      body: 'b',
      tag: 'alert',
      renotify: true,
      badge: 'https://dash.example.com/plugins/alerting/badge.png',
      requireInteraction: true,
      data: { url: '/x', tag: 't' },
    });
    expect(shown[0][1].data.items).toHaveLength(1);
    expect(shown[0][1].data.items[0]).toMatchObject({
      title: 'Down',
      body: 'b',
      url: '/x',
      tag: 't',
      urgent: true,
    });
  });

  it('aggregates a second push while the first is open and switches to badge-stack.png', async () => {
    const { handlers, shown } = load();
    const e1 = pushEvent({
      title: 'Disk full',
      body: 'node-1',
      kind: 'urgent',
      url: '/alerting/status',
      tag: 'disk',
    });
    handlers.push(e1);
    await Promise.all(e1.waits);

    const e2 = pushEvent({
      title: 'Pod restarted',
      body: 'api',
      kind: 'recovery',
      url: '/alerting/routes',
      tag: 'pod',
    });
    handlers.push(e2);
    await Promise.all(e2.waits);

    expect(shown).toHaveLength(2);
    expect(shown[1][0]).toBe('2 alerts');
    expect(shown[1][1]).toMatchObject({
      body: 'Pod restarted: api\nDisk full: node-1',
      tag: 'alert',
      renotify: true,
      badge: 'https://dash.example.com/plugins/alerting/badge-stack.png',
      requireInteraction: true,
      data: { url: '/alerting/routes', tag: 'pod' },
    });
    expect(shown[1][1].data.items).toHaveLength(2);
  });

  it('summarises up to 5 newest items plus +N more and caps history at 20', async () => {
    const { handlers, shown } = load();
    for (let i = 1; i <= 7; i++) {
      const e = pushEvent({ title: `Alert ${i}`, body: `detail ${i}` });
      handlers.push(e);
      await Promise.all(e.waits);
    }
    const seventh = shown[6];
    expect(seventh[0]).toBe('7 alerts');
    expect(seventh[1].body).toBe(
      [
        'Alert 7: detail 7',
        'Alert 6: detail 6',
        'Alert 5: detail 5',
        'Alert 4: detail 4',
        'Alert 3: detail 3',
        '+2 more',
      ].join('\n')
    );

    for (let i = 8; i <= 22; i++) {
      const e = pushEvent({ title: `Alert ${i}` });
      handlers.push(e);
      await Promise.all(e.waits);
    }
    const last = shown[shown.length - 1];
    expect(last[0]).toBe('20 alerts');
    expect(last[1].data.items).toHaveLength(20);
    expect(last[1].body.endsWith('\n+15 more')).toBe(true);
  });

  it('resets to a single notification with badge.png after the open one closes', async () => {
    const { handlers, shown, open } = load();
    for (const title of ['First', 'Second']) {
      const e = pushEvent({ title });
      handlers.push(e);
      await Promise.all(e.waits);
    }
    expect(shown[1][0]).toBe('2 alerts');
    expect(shown[1][1].badge).toBe('https://dash.example.com/plugins/alerting/badge-stack.png');

    open.get('alert').close();

    const e3 = pushEvent({ title: 'Third', body: 'fresh' });
    handlers.push(e3);
    await Promise.all(e3.waits);
    expect(shown[2][0]).toBe('Third');
    expect(shown[2][1]).toMatchObject({
      body: 'fresh',
      tag: 'alert',
      badge: 'https://dash.example.com/plugins/alerting/badge.png',
    });
    expect(shown[2][1].data.items).toHaveLength(1);
  });

  it('posts separate unique-tag notifications without a badge in TWA mode and persists across reload', async () => {
    const cacheMock = createCacheMock();
    const first = load(cacheMock);
    const msg = messageEvent({ type: 'headlamp-twa-mode', enabled: true });
    first.handlers.message(msg);
    await Promise.all(msg.waits);

    // Reload worker against the same Cache Storage to verify persistence.
    const { handlers, shown } = load(cacheMock);
    for (let i = 0; i < 2; i++) {
      const e = pushEvent({ title: `Test ${i}`, body: 'b', tag: 'watchdog-test', kind: 'urgent' });
      handlers.push(e);
      await Promise.all(e.waits);
    }
    expect(shown[0][0]).toBe('Test 0');
    expect(shown[1][0]).toBe('Test 1');
    const [a, b] = shown.map(s => s[1]);
    expect(a.tag).not.toBe(b.tag);
    expect(a.tag.startsWith('watchdog-test-')).toBe(true);
    expect(b.tag.startsWith('watchdog-test-')).toBe(true);
    expect(a.data.tag).toBe('watchdog-test');
    expect(b.data.tag).toBe('watchdog-test');
    expect(a.badge).toBeUndefined();
    expect(b.badge).toBeUndefined();
    expect(a.renotify).toBeUndefined();
    expect(a.requireInteraction).toBe(true);
  });

  it('does not require interaction for recoveries', async () => {
    const { handlers, shown } = load();
    const e = pushEvent({ title: 'Up', kind: 'recovery' });
    handlers.push(e);
    await Promise.all(e.waits);
    expect(shown[0][1].requireInteraction).toBe(false);
  });

  it('opens a window on click when none exists, never off-origin', async () => {
    const { handlers, self } = load();
    self.clients.matchAll.mockResolvedValue([]);
    const waits: Promise<any>[] = [];
    handlers.notificationclick({
      notification: { close: vi.fn(), data: { url: 'https://evil.example.org/' } },
      waitUntil: (p: Promise<any>) => waits.push(p),
    });
    await Promise.all(waits);
    expect(self.clients.openWindow).toHaveBeenCalledWith('https://dash.example.com/');
  });

  it('focuses an existing window', async () => {
    const { handlers, self } = load();
    const focus = vi.fn(() => Promise.resolve());
    const navigate = vi.fn(() => Promise.resolve());
    self.clients.matchAll.mockResolvedValue([
      { url: 'https://dash.example.com/c', focus, navigate },
    ]);
    const waits: Promise<any>[] = [];
    handlers.notificationclick({
      notification: { close: vi.fn(), data: { url: '/alerting/status' } },
      waitUntil: (p: Promise<any>) => waits.push(p),
    });
    await Promise.all(waits);
    expect(focus).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith('https://dash.example.com/alerting/status');
  });
});
