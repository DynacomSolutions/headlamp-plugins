import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { GithubClient } from '../src/work/github.js';
import { blockedTitles, titleList, workBody, type BoardRec, type PrRec, type ThreadRec } from '../src/work/model.js';
import { ciState, parseThreads, WorkSource } from '../src/work/source.js';

const thread = (id: string, state: ThreadRec['state'], since: string, reason = ''): ThreadRec => ({ id, title: `T ${id}`, state, reason, since });
const pr = (repo: string, number: number, ci: PrRec['ci'], createdAt: string, draft = false): PrRec => ({ repo, number, title: 't', createdAt, draft, ci });

describe('work in flight: model', () => {
  it('counts threads and lists waiting and failed ones, oldest first', () => {
    const body = workBody({
      threads: [
        thread('a', 'running', '2026-12-12T10:00:00Z'),
        thread('b', 'waiting', '2026-12-12T09:00:00Z', 'waiting on 2 background tasks'),
        thread('c', 'failed', '2026-12-12T05:00:00Z', 'failed'),
        thread('d', 'waiting', '2026-12-12T07:00:00Z'),
        thread('e', 'idle', '2026-12-01T07:00:00Z'),
      ],
      prs: [],
      boards: [],
    });
    const head = body.rows.find(r => r.meta.section === 'threads' && r.meta.kind === 'section')!;
    expect(head.meta.counts).toBe('1|2|1');
    const items = body.rows.filter(r => r.meta.section === 'threads' && r.meta.kind === 'item');
    expect(items.map(r => r.label)).toEqual(['T c', 'T d', 'T b']);
    expect(items[2]!.detail).toBe('waiting on 2 background tasks');
    expect(body.stats.map(s => s.value)).toEqual(['2', '1', '0', '0']);
  });

  it('counts pull requests, skips drafts for green and failing, and sorts oldest first', () => {
    const body = workBody({
      threads: [],
      prs: [
        pr('o/alpha', 5, 'green', '2026-11-10T00:00:00Z'),
        pr('o/beta', 9, 'failing', '2026-10-01T00:00:00Z'),
        pr('o/beta', 10, 'pending', '2026-09-01T00:00:00Z'),
        pr('o/beta', 11, 'green', '2026-08-01T00:00:00Z', true),
        pr('o/gamma', 1, 'green', '2026-12-01T00:00:00Z'),
      ],
      boards: [],
    });
    const head = body.rows.find(r => r.meta.section === 'prs' && r.meta.kind === 'section')!;
    expect(head.meta.counts).toBe('5|2|1');
    const items = body.rows.filter(r => r.meta.section === 'prs' && r.meta.kind === 'item');
    expect(items.map(r => r.label)).toEqual(['beta #9', 'alpha #5', 'gamma #1']);
    expect(items.map(r => r.detail)).toEqual(['CI failing', 'green, not merged', 'green, not merged']);
    expect(body.stats[2]!.value).toBe('2');
  });

  it('groups blocked board rows by repository, biggest first', () => {
    const boards: BoardRec[] = [
      { repo: 'o/one', blocked: ['a'] },
      { repo: 'o/two', blocked: ['x', 'y', 'z', 'w'] },
      { repo: 'o/none', blocked: [] },
    ];
    const body = workBody({ threads: [], prs: [], boards });
    const head = body.rows.find(r => r.meta.section === 'boards' && r.meta.kind === 'section')!;
    expect(head.meta.counts).toBe('5|2');
    const items = body.rows.filter(r => r.meta.section === 'boards' && r.meta.kind === 'item');
    expect(items.map(r => [r.label, r.value, r.detail])).toEqual([
      ['two', '4', 'x, y, +2'],
      ['one', '1', 'a'],
    ]);
    expect(body.stats[3]!.value).toBe('5');
  });

  it('shows No data for a missing source and never 0', () => {
    const body = workBody({ threads: null, prs: [], boards: null });
    expect(body.stats.map(s => s.value)).toEqual(['No data', 'No data', '0', 'No data']);
    const heads = body.rows.filter(r => r.meta.kind === 'section');
    expect(heads.map(h => h.meta.state)).toEqual(['nodata', 'ok', 'nodata']);
    expect(heads[0]!.meta.counts).toBe('||');
    expect(body.rows.filter(r => r.meta.section === 'threads' && r.meta.kind === 'item')).toHaveLength(0);
    expect(body.summary).toContain('No data from 2 of 3');
  });

  it('puts a record with no valid time last', () => {
    const body = workBody({ threads: [thread('x', 'failed', ''), thread('y', 'failed', '2026-01-01T00:00:00Z')], prs: [], boards: [] });
    expect(body.rows.filter(r => r.meta.kind === 'item').map(r => r.label)).toEqual(['T y', 'T x']);
  });

  it('reads blocked_on_owner rows by column name', () => {
    const md = ['# Tasks', '', '| ID | Task | Status | Owner |', '|---|---|---|---|', '| 1 | First thing | blocked_on_owner | |', '| 2 | Two \\| pipes | `blocked_on_owner` | |', '| 3 | Done | done | |', '', '| Name | Status |', '|---|---|', '| nope | blocked_on_owner |'].join('\n');
    expect(blockedTitles(md)).toEqual(['First thing', 'Two | pipes']);
  });

  it('formats a title list', () => {
    expect(titleList(['a', 'b', 'c'])).toBe('a, b, +1');
    expect(titleList(['a'])).toBe('a');
  });
});

describe('work in flight: sources', () => {
  it('folds check runs and statuses into one CI state', () => {
    expect(ciState([{ status: 'completed', conclusion: 'success' }], { state: 'pending', total_count: 0 })).toBe('green');
    expect(ciState([{ status: 'completed', conclusion: 'failure' }], null)).toBe('failing');
    expect(ciState([{ status: 'in_progress', conclusion: null }], null)).toBe('pending');
    expect(ciState([], { state: 'success', total_count: 1 })).toBe('green');
    expect(ciState([], { state: 'error', total_count: 1 })).toBe('failing');
    expect(ciState([{ status: 'completed', conclusion: 'skipped' }], null)).toBe('none');
  });

  it('drops threads in a wrong shape and rejects a wrong document', () => {
    expect(parseThreads({ threads: [{ id: 'a', state: 'waiting' }, { id: 'b', state: 'bogus' }, null] })).toHaveLength(1);
    expect(() => parseThreads({})).toThrow();
  });

  const json = (body: unknown, headers: Record<string, string> = {}): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', ...headers } });

  function fakeGithub(): { client: GithubClient; calls: string[] } {
    const calls: string[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      calls.push(path);
      if (path === '/orgs/acme/repos') return json([{ full_name: 'acme/app', open_issues_count: 2 }, { full_name: 'acme/old', archived: true }, { full_name: 'acme/quiet', open_issues_count: 0 }]);
      if (path === '/repos/acme/app/pulls') return json([{ number: 1, title: 'x', created_at: '2026-11-01T00:00:00Z', draft: false, head: { sha: 's1' } }, { number: 2, title: 'y', created_at: '2026-11-02T00:00:00Z', draft: false, head: { sha: 's2' } }]);
      if (path === '/repos/acme/app/commits/s1/check-runs') return json({ check_runs: [{ status: 'completed', conclusion: 'success' }] });
      if (path === '/repos/acme/app/commits/s2/check-runs') return json({ check_runs: [{ status: 'completed', conclusion: 'failure' }] });
      if (path.endsWith('/status')) return json({ state: 'pending', total_count: 0 });
      if (path === '/repos/acme/app/contents/TASKS.md') {
        expect((init.headers as Record<string, string>).accept).toContain('raw');
        return new Response('| ID | Task | Status |\n|---|---|---|\n| 1 | Ask | blocked_on_owner |\n', { status: 200 });
      }
      if (path.endsWith('/contents/TASKS.md')) return new Response('{}', { status: 404 });
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;
    return { client: new GithubClient({ token: () => 'test-token', fetch: fetchFn }), calls };
  }

  it('reads repositories, pull requests and boards, skipping archived repositories', async () => {
    const { client, calls } = fakeGithub();
    const src = new WorkSource({ config: { owners: ['acme'], threadsUrl: 'http://t.example.svc/threads', cacheSeconds: 300 }, github: client, serviceGet: async () => ({ threads: [{ id: 'a', title: 'A', state: 'failed', since: '2026-12-01T00:00:00Z' }] }) });
    const data = await src.get();
    expect(data.threads).toHaveLength(1);
    expect(data.prs?.map(p => [p.number, p.ci])).toEqual([[1, 'green'], [2, 'failing']]);
    expect(data.boards).toEqual([{ repo: 'acme/app', blocked: ['Ask'] }, { repo: 'acme/quiet', blocked: [] }].filter(b => b.repo === 'acme/app'));
    expect(calls.some(c => c.includes('acme/old'))).toBe(false);
    expect(calls.some(c => c.includes('acme/quiet/pulls'))).toBe(false);
    const before = calls.length;
    await src.get();
    expect(calls.length).toBe(before);
  });

  it('gives no data without a token or a thread source, and keeps an older good answer', async () => {
    const src = new WorkSource({ config: { owners: ['acme'], threadsUrl: '', cacheSeconds: 300 }, github: null, serviceGet: async () => ({}) });
    expect(await src.get()).toEqual({ threads: null, prs: null, boards: null });

    let n = 0;
    let t = 0;
    const flaky = new WorkSource({
      config: { owners: [], threadsUrl: 'http://t.example.svc/threads', cacheSeconds: 60 },
      github: null,
      serviceGet: async () => {
        n += 1;
        if (n > 1) throw new Error('down');
        return { threads: [{ id: 'a', state: 'waiting' }] };
      },
      now: () => t,
    });
    expect((await flaky.get()).threads).toHaveLength(1);
    t = 120_000;
    await flaky.get();
    await new Promise(r => setTimeout(r, 10));
    expect((await flaky.get()).threads).toHaveLength(1);
  });

  it('stops before the rate limit is used up and sends If-None-Match on a repeat', async () => {
    const seen: Array<string | undefined> = [];
    let first = true;
    const fetchFn = (async (_u: string, init: RequestInit) => {
      seen.push((init.headers as Record<string, string>)['if-none-match']);
      if (first) {
        first = false;
        return json({ ok: 1 }, { etag: '"e1"', 'x-ratelimit-remaining': '500', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600) });
      }
      return new Response(null, { status: 304, headers: { 'x-ratelimit-remaining': '50', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600) } });
    }) as unknown as typeof fetch;
    const c = new GithubClient({ token: () => 't', fetch: fetchFn, reserve: 100 });
    expect(await c.json('/x')).toEqual({ ok: 1 });
    expect(await c.json('/x')).toEqual({ ok: 1 });
    expect(seen).toEqual([undefined, '"e1"']);
    await expect(c.json('/x')).rejects.toThrow(/rate limit/);
  });

  it('never sends the token to a host other than the API host', async () => {
    const urls: string[] = [];
    const fetchFn = (async (u: string) => {
      urls.push(u);
      return new Response('[]', { status: 200, headers: { link: '<https://evil.example.com/x?page=2>; rel="next"' } });
    }) as unknown as typeof fetch;
    const c = new GithubClient({ token: () => 't', fetch: fetchFn });
    await expect(c.json('https://evil.example.com/x')).rejects.toThrow(/leaves the API host/);
    expect(urls).toEqual([]);
  });

  it('reads the work settings from the environment', () => {
    const w = loadConfig({ WORK_OWNERS: 'a, b', WORK_THREADS_URL: 'http://t.example.svc/x', WORK_CACHE_SECONDS: '10' } as NodeJS.ProcessEnv).work;
    expect(w.owners).toEqual(['a', 'b']);
    expect(w.threadsUrl).toBe('http://t.example.svc/x');
    expect(w.cacheSeconds).toBe(60);
    expect(loadConfig({} as NodeJS.ProcessEnv).work.owners).toEqual([]);
  });
});
