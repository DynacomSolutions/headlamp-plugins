import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { startServer } from '../src/server.js';
import { MemoryDiagnosisStore } from '../src/store.js';
import { ICON_CACHE_BYTES } from '../src/work/source.js';
import {
  DEFAULT_REPO_ICON_CACHE_SECONDS,
  parseRepoIconPath,
  REPO_ICON_ERROR_TTL_SECONDS,
  RepoIconSource,
  repoIconUpstreamUrl,
} from '../src/work/repo-icons.js';

describe('repo icons: path validation', () => {
  it('accepts valid owner and repo names', () => {
    expect(parseRepoIconPath('icons/repo/acme/web-app')).toEqual({ owner: 'acme', repo: 'web-app' });
    expect(parseRepoIconPath('icons/repo/my_org/my.repo-2')).toEqual({ owner: 'my_org', repo: 'my.repo-2' });
    expect(parseRepoIconPath(`icons/repo/${'a'.repeat(100)}/${'b'.repeat(100)}`)).toEqual({
      owner: 'a'.repeat(100),
      repo: 'b'.repeat(100),
    });
  });

  it('rejects traversal, slashes, encoded characters, empty and overlength segments', () => {
    const bad = [
      '',
      'icons/work/n1/p1.svg',
      'icons/repo/',
      'icons/repo/acme',
      'icons/repo/acme/',
      'icons/repo//web',
      'icons/repo/acme/web/extra',
      'icons/repo/./web',
      'icons/repo/../web',
      'icons/repo/acme/.',
      'icons/repo/acme/..',
      'icons/repo/acme/%2e%2e',
      'icons/repo/%2e%2e/web',
      'icons/repo/acme/a%2fb',
      'icons/repo/acme/a b',
      'icons/repo/acme/web?x=1',
      `icons/repo/${'a'.repeat(101)}/web`,
      `icons/repo/acme/${'b'.repeat(101)}`,
    ];
    for (const p of bad) {
      expect(parseRepoIconPath(p), p).toBeNull();
    }
  });

  it('builds encoded upstream URLs without trailing slashes', () => {
    expect(repoIconUpstreamUrl('http://project-icons.example.svc///', 'my-org', 'my.repo')).toBe(
      'http://project-icons.example.svc/api/projects/my-org/my.repo/icon',
    );
  });
});

describe('repo icons: source', () => {
  it('accepts svg, png, ico, webp, jpeg, gif and avif MIME types and rejects others or empty bodies', async () => {
    const allowed: Array<[string, string]> = [
      ['image/svg+xml; charset=utf-8', 'image/svg+xml'],
      ['image/png', 'image/png'],
      ['image/x-icon', 'image/x-icon'],
      ['image/vnd.microsoft.icon', 'image/vnd.microsoft.icon'],
      ['image/webp', 'image/webp'],
      ['image/jpeg', 'image/jpeg'],
      ['image/gif', 'image/gif'],
      ['image/avif', 'image/avif'],
    ];
    const body = Buffer.from([1, 2, 3, 4]);
    for (const [rawType, expectedType] of allowed) {
      const src = new RepoIconSource({
        baseUrl: 'http://project-icons.example.svc',
        serviceGetBytes: async () => ({ type: rawType, body }),
      });
      expect(await src.icon('icons/repo/acme/app')).toEqual({ type: expectedType, body });
    }

    for (const [rawType, b] of [
      ['text/html', body],
      ['application/json', body],
      ['', body],
      ['image/png', Buffer.alloc(0)],
    ] as const) {
      const src = new RepoIconSource({
        baseUrl: 'http://project-icons.example.svc',
        serviceGetBytes: async () => ({ type: rawType, body: Buffer.from(b) }),
      });
      expect(await src.icon('icons/repo/acme/app')).toBeNull();
    }
  });

  it('returns null without fetching when baseUrl is empty or path is invalid', async () => {
    let calls = 0;
    const disabled = new RepoIconSource({
      baseUrl: '   ',
      serviceGetBytes: async () => {
        calls++;
        return { type: 'image/png', body: Buffer.from([1]) };
      },
    });
    expect(await disabled.icon('icons/repo/acme/app')).toBeNull();

    const enabled = new RepoIconSource({
      baseUrl: 'http://project-icons.example.svc',
      serviceGetBytes: async () => {
        calls++;
        return { type: 'image/png', body: Buffer.from([1]) };
      },
    });
    expect(await enabled.icon('icons/repo/../secret')).toBeNull();
    expect(calls).toBe(0);
  });

  it('caches hits and null misses for the TTL and expires them afterwards', async () => {
    let now = 1_000;
    const asked: string[] = [];
    const src = new RepoIconSource({
      baseUrl: 'http://project-icons.example.svc',
      cacheSeconds: DEFAULT_REPO_ICON_CACHE_SECONDS,
      now: () => now,
      serviceGetBytes: async url => {
        asked.push(url);
        if (url.includes('/missing/')) throw new Error('404');
        return { type: 'image/png', body: Buffer.from([137, 80, 78, 71]) };
      },
    });

    expect((await src.icon('icons/repo/acme/hit'))?.type).toBe('image/png');
    expect((await src.icon('icons/repo/acme/hit'))?.type).toBe('image/png');
    expect(await src.icon('icons/repo/acme/missing')).toBeNull();
    expect(await src.icon('icons/repo/acme/missing')).toBeNull();
    expect(asked).toHaveLength(2);

    now += DEFAULT_REPO_ICON_CACHE_SECONDS * 1000;
    expect((await src.icon('icons/repo/acme/hit'))?.type).toBe('image/png');
    expect(await src.icon('icons/repo/acme/missing')).toBeNull();
    expect(asked).toHaveLength(4);
  });

  it('evicts the least recently used entry when exceeding the 16 MiB cache budget', async () => {
    const size = ICON_CACHE_BYTES / 4;
    const asked: string[] = [];
    const src = new RepoIconSource({
      baseUrl: 'http://project-icons.example.svc',
      serviceGetBytes: async url => {
        const repo = url.split('/').at(-2)!;
        asked.push(repo);
        return { type: 'image/png', body: Buffer.alloc(size, 1) };
      },
    });

    for (const repo of ['a', 'b', 'c']) await src.icon(`icons/repo/acme/${repo}`);
    await src.icon('icons/repo/acme/a'); // touch a so b is oldest
    await src.icon('icons/repo/acme/d');
    expect(src.cacheStats().entries).toBe(3);
    expect(src.cacheStats().bytes).toBeLessThanOrEqual(ICON_CACHE_BYTES);

    for (const repo of ['a', 'c', 'd']) await src.icon(`icons/repo/acme/${repo}`);
    expect(asked).toEqual(['a', 'b', 'c', 'd']);

    await src.icon('icons/repo/acme/b');
    expect(asked).toEqual(['a', 'b', 'c', 'd', 'b']);
  });

  it('serves an icon larger than the cache budget without evicting existing cached icons', async () => {
    const asked: string[] = [];
    const src = new RepoIconSource({
      baseUrl: 'http://project-icons.example.svc',
      serviceGetBytes: async url => {
        const repo = url.split('/').at(-2)!;
        asked.push(repo);
        if (repo === 'huge') return { type: 'image/png', body: Buffer.alloc(ICON_CACHE_BYTES, 1) };
        return { type: 'image/png', body: Buffer.from([1, 2, 3, 4]) };
      },
    });
    for (const repo of ['a', 'b', 'c']) await src.icon(`icons/repo/acme/${repo}`);
    const before = src.cacheStats();
    expect(before.entries).toBe(3);

    expect((await src.icon('icons/repo/acme/huge'))?.body).toHaveLength(ICON_CACHE_BYTES);
    expect(src.cacheStats()).toEqual(before);

    for (const repo of ['a', 'b', 'c']) await src.icon(`icons/repo/acme/${repo}`);
    expect(asked).toEqual(['a', 'b', 'c', 'huge']);
  });

  it('keeps the last good icon on transient upstream errors and retries after the short error TTL', async () => {
    let now = 1_000;
    let fail = false;
    let calls = 0;
    const src = new RepoIconSource({
      baseUrl: 'http://project-icons.example.svc',
      cacheSeconds: DEFAULT_REPO_ICON_CACHE_SECONDS,
      now: () => now,
      serviceGetBytes: async () => {
        calls++;
        if (fail) throw new Error('HTTP 503');
        return { type: 'image/png', body: Buffer.from([1, 2, 3]) };
      },
    });

    expect((await src.icon('icons/repo/acme/app'))?.type).toBe('image/png');
    expect(calls).toBe(1);

    now += DEFAULT_REPO_ICON_CACHE_SECONDS * 1000;
    fail = true;
    expect((await src.icon('icons/repo/acme/app'))?.type).toBe('image/png');
    expect(calls).toBe(2);

    // Within the short error TTL, still serves stale good icon without re-fetching.
    now += (REPO_ICON_ERROR_TTL_SECONDS - 1) * 1000;
    expect((await src.icon('icons/repo/acme/app'))?.type).toBe('image/png');
    expect(calls).toBe(2);

    // After the short error TTL, retries upstream.
    now += 1_000;
    fail = false;
    expect((await src.icon('icons/repo/acme/app'))?.type).toBe('image/png');
    expect(calls).toBe(3);
  });

  it('retains multiple stale good icons during an upstream 503 burst', async () => {
    let now = 1_000;
    let fail = false;
    const bodyA = Buffer.from([1, 1, 1]);
    const bodyB = Buffer.from([2, 2, 2]);
    const src = new RepoIconSource({
      baseUrl: 'http://project-icons.example.svc',
      cacheSeconds: DEFAULT_REPO_ICON_CACHE_SECONDS,
      now: () => now,
      serviceGetBytes: async url => {
        if (fail) throw new Error('HTTP 503');
        if (url.includes('/a/')) return { type: 'image/png', body: bodyA };
        return { type: 'image/png', body: bodyB };
      },
    });

    expect((await src.icon('icons/repo/acme/a'))?.body).toEqual(bodyA);
    expect((await src.icon('icons/repo/acme/b'))?.body).toEqual(bodyB);

    now += DEFAULT_REPO_ICON_CACHE_SECONDS * 1000;
    fail = true;

    expect((await src.icon('icons/repo/acme/a'))?.body).toEqual(bodyA);
    expect((await src.icon('icons/repo/acme/b'))?.body).toEqual(bodyB);
  });

  it('coalesces concurrent requests for the same repo icon', async () => {
    let calls = 0;
    const src = new RepoIconSource({
      baseUrl: 'http://project-icons.example.svc',
      serviceGetBytes: async () => {
        calls++;
        await new Promise(r => setTimeout(r, 10));
        return { type: 'image/webp', body: Buffer.from([1, 2, 3]) };
      },
    });
    const results = await Promise.all(Array.from({ length: 15 }, () => src.icon('icons/repo/acme/web')));
    expect(results.every(r => r?.type === 'image/webp')).toBe(true);
    expect(calls).toBe(1);
  });
});

describe('repo icons: HTTP route', () => {
  it('serves validated repo icons with security headers and returns 404 when disabled or invalid', async () => {
    const store = new MemoryDiagnosisStore();
    const disabledCfg = loadConfig({ PORT: '0', HOST: '127.0.0.1' } as NodeJS.ProcessEnv);
    const disabledServer = await startServer(disabledCfg, 'test', { store, watchVolumes: false });
    try {
      const res = await fetch(`http://127.0.0.1:${disabledServer.port}/api/widgets/icons/repo/acme/web`);
      expect(res.status).toBe(404);
    } finally {
      await disabledServer.close();
    }

    const enabledCfg = loadConfig({
      PORT: '0',
      HOST: '127.0.0.1',
      PROJECT_ICONS_URL: 'http://project-icons.example.svc/',
    } as NodeJS.ProcessEnv);
    const ico = Buffer.from([0, 0, 1, 0]);
    const requested: string[] = [];
    const server = await startServer(enabledCfg, 'test', {
      store,
      watchVolumes: false,
      serviceGetBytes: async url => {
        requested.push(url);
        if (url.includes('/missing/')) throw new Error('404');
        return { type: 'image/x-icon', body: ico };
      },
    });
    try {
      const ok = await fetch(`http://127.0.0.1:${server.port}/api/widgets/icons/repo/acme/web`);
      expect(ok.status).toBe(200);
      expect(ok.headers.get('content-type')).toBe('image/x-icon');
      expect(ok.headers.get('content-length')).toBe(String(ico.length));
      expect(ok.headers.get('cache-control')).toBe('private, max-age=300');
      expect(ok.headers.get('x-content-type-options')).toBe('nosniff');
      expect(ok.headers.get('content-security-policy')).toBe(
        "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      );
      expect(Buffer.from(await ok.arrayBuffer())).toEqual(ico);
      expect(requested).toEqual(['http://project-icons.example.svc/api/projects/acme/web/icon']);

      const bad = await fetch(`http://127.0.0.1:${server.port}/api/widgets/icons/repo/acme/..%2fsecret`);
      expect(bad.status).toBe(404);
      const miss = await fetch(`http://127.0.0.1:${server.port}/api/widgets/icons/repo/acme/missing`);
      expect(miss.status).toBe(404);
    } finally {
      await server.close();
      await store.close();
    }
  });
});
