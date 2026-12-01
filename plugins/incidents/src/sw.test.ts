import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

describe('incidents service worker', () => {
  function load() {
    const handlers: Record<string, (e: any) => void> = {};
    const shown: any[] = [];
    const open = new Map<string, any>();
    const self: any = {
      location: {
        origin: 'https://dash.example.com',
        href: 'https://dash.example.com/headlamp/plugins/incidents/sw.js',
      },
      skipWaiting: vi.fn(),
      addEventListener: (n: string, h: any) => (handlers[n] = h),
      registration: {
        scope: 'https://dash.example.com/headlamp/plugins/incidents/',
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
            close: () => open.delete(key),
          });
          return Promise.resolve();
        },
      },
      clients: { claim: vi.fn(), matchAll: vi.fn(), openWindow: vi.fn(() => Promise.resolve()) },
    };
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

  it('aggregates incidents under the incident tag and switches badges', async () => {
    const { handlers, shown, open } = load();
    const e1 = pushEvent({
      title: 'KubePodCrashLooping',
      body: 'api-0 failed',
      url: '/incidents/inc-1',
    });
    handlers.push(e1);
    await Promise.all(e1.waits);
    expect(shown[0][0]).toBe('KubePodCrashLooping');
    expect(shown[0][1]).toMatchObject({
      body: 'api-0 failed',
      tag: 'incident',
      renotify: true,
      badge: 'https://dash.example.com/headlamp/plugins/incidents/badge.png',
      data: { url: '/incidents/inc-1', tag: 'incident' },
    });

    const e2 = pushEvent({
      title: 'NodeNotReady',
      body: 'worker-1',
      url: '/incidents/inc-2',
    });
    handlers.push(e2);
    await Promise.all(e2.waits);
    expect(shown[1][0]).toBe('2 incidents');
    expect(shown[1][1]).toMatchObject({
      body: 'NodeNotReady: worker-1\nKubePodCrashLooping: api-0 failed',
      tag: 'incident',
      renotify: true,
      badge: 'https://dash.example.com/headlamp/plugins/incidents/badge-stack.png',
      data: { url: '/incidents/inc-2', tag: 'incident' },
    });

    open.get('incident').close();

    const e3 = pushEvent({ title: 'Chat reply', body: 'Ready', url: '/incidents/chat/c1' });
    handlers.push(e3);
    await Promise.all(e3.waits);
    expect(shown[2][0]).toBe('Chat reply');
    expect(shown[2][1].badge).toBe(
      'https://dash.example.com/headlamp/plugins/incidents/badge.png'
    );
  });

  it('posts separate notifications with no badge in TWA mode', async () => {
    const { handlers, shown } = load();
    handlers.message({ data: { type: 'headlamp-twa-mode', enabled: true } });
    for (let i = 0; i < 2; i++) {
      const e = pushEvent({ title: `Incident ${i}`, body: 'b', tag: 'diag' });
      handlers.push(e);
      await Promise.all(e.waits);
    }
    const [a, b] = shown.map(s => s[1]);
    expect(a.tag).not.toBe(b.tag);
    expect(a.tag.startsWith('diag-')).toBe(true);
    expect(b.tag.startsWith('diag-')).toBe(true);
    expect(a.badge).toBeUndefined();
    expect(b.badge).toBeUndefined();
  });
});
