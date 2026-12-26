import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { buildPanel, PANELS, type PanelDeps } from '../src/widgets.js';
import { iconPath, mergeSources, parseIconPath, sortThreads, workBody, type ThreadRec } from '../src/work/model.js';
import { ICON_CACHE_BYTES, normalizeState, parseGatewayWorkloads, parseThreads, WorkSource } from '../src/work/source.js';

const thread = (id: string, state: ThreadRec['state'], since: string, node = 'n1', reason = '', extra: Partial<ThreadRec> = {}): ThreadRec => ({
  id,
  title: `T ${id}`,
  state,
  reason,
  since,
  node,
  projectId: '',
  projectTitle: '',
  parentThreadId: '',
  ...extra,
});

/** The answer of the node `n1` with one running thread for each project. */
const projectList = (...projects: string[]) => ({ node: 'n1', threads: projects.map(p => ({ id: `t-${p}`, state: 'running', projectId: p })) });

describe('work in flight: model', () => {
  it('sorts failed first, then waiting longest, then running longest, and drops idle', () => {
    const sorted = sortThreads([
      thread('r-new', 'running', '2026-12-12T11:00:00Z'),
      thread('w-new', 'waiting', '2026-12-12T09:00:00Z'),
      thread('f', 'failed', '2026-12-12T10:00:00Z'),
      thread('r-old', 'running', '2026-12-12T01:00:00Z'),
      thread('w-old', 'waiting', '2026-12-12T07:00:00Z'),
      thread('i', 'idle', '2026-12-01T00:00:00Z'),
    ]);
    expect(sorted.map(t => t.id)).toEqual(['f', 'w-old', 'w-new', 'r-old', 'r-new']);
  });

  it('puts a record with no valid time last in its group', () => {
    const sorted = sortThreads([thread('x', 'failed', ''), thread('y', 'failed', '2026-01-01T00:00:00Z')]);
    expect(sorted.map(t => t.id)).toEqual(['y', 'x']);
  });

  it('merges the sources that answered', () => {
    expect(mergeSources([[thread('a', 'running', '')], null, [thread('b', 'waiting', '', 'n2')]])?.map(t => t.id)).toEqual(['a', 'b']);
    expect(mergeSources([null, null])).toBeNull();
    expect(mergeSources([])).toBeNull();
    expect(mergeSources([[]])).toEqual([]);
  });

  it('counts the tiles and tags rows with the node', () => {
    const body = workBody({
      sources: [
        [thread('a', 'running', '2026-12-12T10:00:00Z'), thread('c', 'failed', '2026-12-12T05:00:00Z', 'n1', 'failed')],
        [thread('b', 'waiting', '2026-12-12T09:00:00Z', 'n2', 'waiting on 2 background tasks')],
      ],
    });
    expect(body.stats.map(s => [s.label, s.value])).toEqual([['Running', '1'], ['Waiting', '1'], ['Failed', '1']]);
    expect(body.rows.map(r => [r.label, r.meta.node, r.detail])).toEqual([['T c', 'n1', 'failed'], ['T b', 'n2', 'waiting on 2 background tasks'], ['T a', 'n1', '']]);
    expect(body.status).toBe('crit');
    expect(body.summary).toBe('Agent threads');
  });

  it('shows the rest and a note when one source fails', () => {
    const body = workBody({ sources: [[thread('a', 'running', '')], null, null] });
    expect(body.summary).toBe('2 of 3 sources failed');
    expect(body.stats[0]!.value).toBe('1');
    expect(body.rows).toHaveLength(1);
  });

  it('shows No data when every source fails or none is set, never 0', () => {
    for (const sources of [[null, null], []]) {
      const body = workBody({ sources });
      expect(body.stats.map(s => s.value)).toEqual(['No data', 'No data', 'No data']);
      expect(body.summary).toBe('No data');
      expect(body.rows).toEqual([]);
    }
  });

  it('shows 0 when a source answers with no threads', () => {
    expect(workBody({ sources: [[]] }).stats.map(s => s.value)).toEqual(['0', '0', '0']);
  });
});

describe('work in flight: project, parent and icon', () => {
  it('puts the thread id, project, parent and icon path in each row', () => {
    const body = workBody({
      sources: [[thread('a', 'running', '', 'n1', '', { projectId: 'p-1', projectTitle: 'Proj', parentThreadId: 'root' })]],
    });
    expect(body.rows[0]!.meta).toMatchObject({ threadId: 'a', projectId: 'p-1', projectTitle: 'Proj', parentId: 'root', node: 'n1' });
    expect(body.rows[0]!.icon).toEqual({ src: 'icons/work/n1/p-1.svg', alt: 'Proj' });
  });

  it('gives no icon for a thread with no project or an unsafe name', () => {
    expect(workBody({ sources: [[thread('a', 'running', '')]] }).rows[0]!.icon).toBeUndefined();
    expect(iconPath('n1', '../x')).toBeUndefined();
    expect(iconPath('a/b', 'p')).toBeUndefined();
    expect(iconPath('..', 'p')).toBeUndefined();
    expect(iconPath('n1', 'p')).toBe('icons/work/n1/p.svg');
  });

  it('reads an icon path back and refuses any other path', () => {
    expect(parseIconPath('icons/work/n1/p-1.svg')).toEqual({ node: 'n1', projectId: 'p-1' });
    for (const bad of ['icons/work/n1/p.png', 'icons/work/n1/a/b.svg', 'icons/work/../p.svg', 'icons/other/n1/p.svg', 'icons/work/n1/%2e%2e.svg']) {
      expect(parseIconPath(bad)).toBeNull();
    }
  });

  it('reads project and parent from the node answer and drops a wrong type', () => {
    const [t] = parseThreads({ node: 'n1', threads: [{ id: 'a', state: 'running', projectId: 'p', projectTitle: 'P', parentThreadId: 'r' }] });
    expect([t!.projectId, t!.projectTitle, t!.parentThreadId]).toEqual(['p', 'P', 'r']);
    const [u] = parseThreads({ node: 'n1', threads: [{ id: 'a', state: 'running', projectId: 5, parentThreadId: {} }] });
    expect([u!.projectId, u!.parentThreadId]).toEqual(['', '']);
  });

  it('fetches the icon from the node that owns the project and caches it', async () => {
    const asked: string[] = [];
    const png = Buffer.from([137, 80, 78, 71]);
    const src = new WorkSource({
      config: { threadsUrls: ['http://t3-n1.example.svc:9479/threads'], cacheSeconds: 300 },
      serviceGet: async () => projectList('p-1', 'bad'),
      serviceGetBytes: async url => {
        asked.push(url);
        return url.includes('/bad/') ? { type: 'text/html', body: Buffer.from('x') } : { type: 'image/png', body: png };
      },
    });
    // A cold agent reads the lists first, so the node is known.
    expect(await src.icon('icons/work/n1/p-1.svg')).toEqual({ type: 'image/png', body: png });
    await src.icon('icons/work/n1/p-1.svg');
    expect(asked).toEqual(['http://t3-n1.example.svc:9479/projects/p-1/icon']);
    expect(await src.icon('icons/work/n1/bad.svg')).toBeNull();
    expect(await src.icon('icons/work/other/p-1.svg')).toBeNull();
    expect(await src.icon('icons/x.svg')).toBeNull();
    expect(asked).toHaveLength(2);
  });

  it('gives no icon when the node has none or fails', async () => {
    const src = new WorkSource({
      config: { threadsUrls: ['http://t3-n1.example.svc:9479/threads'], cacheSeconds: 300 },
      serviceGet: async () => projectList('p', 'html'),
      serviceGetBytes: async url => {
        if (url.includes('/html/')) return { type: 'text/html', body: Buffer.from('x') };
        throw new Error('404');
      },
    });
    expect(await src.icon('icons/work/n1/p.svg')).toBeNull();
    expect(await src.icon('icons/work/n1/html.svg')).toBeNull();
  });

  it('accepts ico and webp project icons', async () => {
    const ico = Buffer.from([0, 0, 1, 0]);
    const webp = Buffer.from([82, 73, 70, 70]);
    const src = new WorkSource({
      config: { threadsUrls: ['http://t3-n1.example.svc:9479/threads'], cacheSeconds: 300 },
      serviceGet: async () => projectList('ico-proj', 'webp-proj'),
      serviceGetBytes: async url =>
        url.includes('/ico-proj/') ? { type: 'image/x-icon', body: ico } : { type: 'image/webp', body: webp },
    });
    expect(await src.icon('icons/work/n1/ico-proj.svg')).toEqual({ type: 'image/x-icon', body: ico });
    expect(await src.icon('icons/work/n1/webp-proj.svg')).toEqual({ type: 'image/webp', body: webp });
  });
});

describe('work in flight: age of the data', () => {
  const START = Date.parse('2026-12-20T08:00:00Z');
  /** A source on a clock that the test sets. Each read gives one thread, named after the number of the read. */
  const setup = () => {
    const state = { now: START, reads: 0, hold: undefined as Promise<void> | undefined };
    const source = new WorkSource({
      config: { threadsUrls: ['http://t3-n1.example.svc/threads'], cacheSeconds: 15 },
      now: () => state.now,
      serviceGet: async () => {
        const n = ++state.reads;
        await state.hold;
        return { node: 'n1', threads: [{ id: `read-${n}`, state: 'running' }] };
      },
    });
    const at = (seconds: number) => {
      state.now = START + seconds * 1000;
    };
    const panel = async () => {
      const m = (await buildPanel('work-in-flight', { work: source, now: new Date(state.now) } as PanelDeps))!;
      return { rows: m.rows.map(r => r.label), generatedAt: m.generatedAt };
    };
    return { state, source, at, panel };
  };

  it('gives the time of the read, not the time of the request', async () => {
    const { state, at, panel } = setup();
    expect(await panel()).toEqual({ rows: ['read-1'], generatedAt: '2026-12-20T08:00:00.000Z' });
    at(14);
    expect(await panel()).toEqual({ rows: ['read-1'], generatedAt: '2026-12-20T08:00:00.000Z' });
    expect(state.reads).toBe(1);
    // Past the cache time: the older data goes out at once with its own time, and the read goes on behind it.
    at(20);
    expect(await panel()).toEqual({ rows: ['read-1'], generatedAt: '2026-12-20T08:00:00.000Z' });
    expect(state.reads).toBe(2);
    await new Promise(r => setTimeout(r, 0));
    expect(await panel()).toEqual({ rows: ['read-2'], generatedAt: '2026-12-20T08:00:20.000Z' });
  });

  it('never shows data from before a quiet time', async () => {
    const { at, panel } = setup();
    await panel();
    at(59);
    expect((await panel()).rows).toEqual(['read-1']);
    await new Promise(r => setTimeout(r, 0));
    at(59 + 60);
    expect(await panel()).toEqual({ rows: ['read-3'], generatedAt: '2026-12-20T08:01:59.000Z' });
    at(8 * 3600);
    expect(await panel()).toEqual({ rows: ['read-4'], generatedAt: '2026-12-20T16:00:00.000Z' });
  });

  it('says that there is no data when the read after a quiet time takes too long', async () => {
    const { state, source, at } = setup();
    await source.get();
    at(3600);
    let release!: () => void;
    state.hold = new Promise(r => (release = r));
    const slow = await source.get(5);
    expect(slow).toEqual({ sources: [null] });
    expect(workBody(slow).summary).toBe('No data');
    release();
    await new Promise(r => setTimeout(r, 0));
    expect((await source.get()).sources[0]![0]!.id).toBe('read-2');
    expect(state.reads).toBe(2);
  });

  it('uses the time of the request when no source is set', async () => {
    const source = new WorkSource({ config: { threadsUrls: [], cacheSeconds: 15 }, serviceGet: async () => ({}) });
    for (const work of [source, undefined]) {
      expect((await buildPanel('work-in-flight', { work, now: new Date(START) } as PanelDeps))!.generatedAt).toBe('2026-12-20T08:00:00.000Z');
    }
  });
});

describe('work in flight: icon cache', () => {
  /** A source on a clock that the test sets. It counts the reads of the lists and of the icons. */
  const setup = (
    projects: string[],
    options: { bytes?: number | ((id: string) => number); gateway?: unknown } = {},
  ) => {
    const state = { now: 0, projects, lists: 0, icons: [] as string[], down: false };
    const source = new WorkSource({
      config: { threadsUrls: ['http://t3-n1.example.svc:9479/threads'], gatewayUrls: options.gateway ? ['http://gw.example.svc/api/processes'] : [], cacheSeconds: 15 },
      now: () => state.now,
      serviceGet: async url => {
        if (url.includes('//gw.')) return options.gateway;
        state.lists++;
        if (state.down) throw new Error('down');
        return projectList(...state.projects);
      },
      serviceGetBytes: async url => {
        const id = url.split('/').at(-2)!;
        state.icons.push(id);
        if (id.startsWith('none')) throw new Error('404');
        const size = typeof options.bytes === 'function' ? options.bytes(id) : (options.bytes ?? 10);
        return { type: 'image/svg+xml', body: Buffer.alloc(size, 1) };
      },
    });
    return { state, source, icon: (id: string) => source.icon(`icons/work/n1/${id}.svg`) };
  };

  it('neither reads nor keeps an icon of a project that no list names', async () => {
    const { state, source, icon } = setup(['p']);
    for (let i = 0; i < 200; i++) expect(await icon(`made-up-${i}`)).toBeNull();
    await Promise.all(Array.from({ length: 200 }, (_, i) => icon(`other-${i}`)));
    expect(state.icons).toEqual([]);
    expect(state.lists).toBe(1);
    expect(source.iconCacheStats()).toEqual({ entries: 0, bytes: 0 });
    // A node name that no list gave is not a project either.
    expect(await source.icon('icons/work/n2/p.svg')).toBeNull();
    expect(await icon('p')).not.toBeNull();
  });

  it('finds a project that started after the last read, with one read for each cache time', async () => {
    const { state, icon } = setup(['old']);
    expect(await icon('new')).toBeNull();
    state.projects = ['old', 'new'];
    state.now = 14_000;
    expect(await icon('new')).toBeNull();
    expect(state.lists).toBe(1);
    state.now = 15_000;
    expect(await icon('new')).not.toBeNull();
    expect(state.lists).toBe(2);
  });

  it('keeps the projects of a source while that source fails', async () => {
    const { state, icon } = setup(['p']);
    expect(await icon('p')).not.toBeNull();
    state.down = true;
    state.now = 60_000;
    expect(await icon('unknown')).toBeNull(); // reads the lists again, and the source is down
    expect(state.lists).toBe(2);
    expect(await icon('p')).not.toBeNull();
    expect(state.icons).toEqual(['p', 'p']);
  });

  it('takes the project of a gateway row on a known node', async () => {
    const { source } = setup([], { gateway: { sessions: [{ id: 's', node: 'n1', projectId: 'gw-project', state: 'running' }, { id: 't', node: 'n9', projectId: 'x', state: 'running' }] } });
    expect(await source.icon('icons/work/n1/gw-project.svg')).not.toBeNull();
    // No URL is configured for this node.
    expect(await source.icon('icons/work/n9/x.svg')).toBeNull();
  });

  it('drops the icon that nobody asked for the longest when the limit is reached', async () => {
    const size = ICON_CACHE_BYTES / 4;
    const { state, source, icon } = setup(['a', 'b', 'c', 'd'], { bytes: size });
    for (const id of ['a', 'b', 'c']) await icon(id);
    await icon('a'); // from the cache, so `b` is now the oldest
    expect(state.icons).toEqual(['a', 'b', 'c']);
    await icon('d');
    expect(source.iconCacheStats().entries).toBe(3);
    expect(source.iconCacheStats().bytes).toBeLessThanOrEqual(ICON_CACHE_BYTES);
    for (const id of ['a', 'c', 'd']) await icon(id);
    expect(state.icons).toEqual(['a', 'b', 'c', 'd']);
    expect((await icon('b'))!.body).toHaveLength(size);
    expect(state.icons).toEqual(['a', 'b', 'c', 'd', 'b']);
  });

  it('serves an icon that is larger than the limit without evicting existing cached icons', async () => {
    const { state, source, icon } = setup(['a', 'b', 'big'], {
      bytes: id => (id === 'big' ? ICON_CACHE_BYTES : 10),
    });
    await icon('a');
    await icon('b');
    const before = source.iconCacheStats();
    expect(before.entries).toBe(2);

    expect((await icon('big'))!.body).toHaveLength(ICON_CACHE_BYTES);
    expect(source.iconCacheStats()).toEqual(before);

    await icon('a');
    await icon('b');
    expect(state.icons).toEqual(['a', 'b', 'big']);
  });

  it('keeps an empty answer for the cache time, then drops it', async () => {
    const { state, source, icon } = setup(['none', 'p']);
    expect(await icon('none')).toBeNull();
    state.now = 14_999;
    expect(await icon('none')).toBeNull();
    expect(state.icons).toEqual(['none']);
    state.now = 15_000;
    await icon('p');
    expect(source.iconCacheStats().entries).toBe(1); // only `p`
    expect(await icon('none')).toBeNull();
    expect(state.icons).toEqual(['none', 'p', 'none']);
  });

  it('shares one read between requests for the same icon at the same time', async () => {
    const { state, icon } = setup(['p']);
    const answers = await Promise.all(Array.from({ length: 20 }, () => icon('p')));
    expect(answers.every(a => a?.body.length === 10)).toBe(true);
    expect(state.icons).toEqual(['p']);
    expect(state.lists).toBe(1);
  });
});

describe('work in flight: sources', () => {
  it('drops threads in a wrong shape, rejects a wrong document and tags the node', () => {
    const out = parseThreads({ node: 'n7', threads: [{ id: 'a', state: 'waiting' }, { id: 'b', state: 'bogus' }, null] }, 'fallback');
    expect(out).toHaveLength(1);
    expect(out[0]!.node).toBe('n7');
    expect(parseThreads({ threads: [{ id: 'a', state: 'running' }] }, 'fallback')[0]!.node).toBe('fallback');
    expect(() => parseThreads({})).toThrow();
  });

  it('reads all URLs in parallel and keeps the others when one fails', async () => {
    const asked: string[] = [];
    const src = new WorkSource({
      config: { threadsUrls: ['http://a.example.svc/t', 'http://b.example.svc/t', 'http://c.example.svc/t'], cacheSeconds: 300 },
      serviceGet: async url => {
        asked.push(url);
        if (url.includes('//b.')) throw new Error('down');
        return { node: url.includes('//a.') ? 'n1' : 'n3', threads: [{ id: url, state: 'running' }] };
      },
    });
    const data = await src.get();
    expect(data.sources.map(s => s?.[0]?.node ?? null)).toEqual(['n1', null, 'n3']);
    expect(workBody(data).summary).toBe('1 of 3 sources failed');
    await src.get();
    expect(asked).toHaveLength(3);
  });

  it('gives no data without a source', async () => {
    const src = new WorkSource({ config: { threadsUrls: [], cacheSeconds: 300 }, serviceGet: async () => ({}) });
    expect(workBody(await src.get()).stats[0]!.value).toBe('No data');
  });

  it('reads the work settings from the environment with a 15s default and no 60s floor', () => {
    const w = loadConfig({
      WORK_THREADS_URL: 'http://a.example.svc/x, http://b.example.svc/x',
      WORK_GATEWAY_URL: 'http://ais.example.svc:47140/api/widgets/agents',
      PROJECT_ICONS_URL: 'http://project-icons.example.svc///',
      WORK_CACHE_SECONDS: '10',
    } as NodeJS.ProcessEnv).work;
    expect(w.threadsUrls).toEqual(['http://a.example.svc/x', 'http://b.example.svc/x']);
    expect(w.gatewayUrls).toEqual(['http://ais.example.svc:47140/api/widgets/agents']);
    expect(w.projectIconsUrl).toBe('http://project-icons.example.svc');
    expect(w.cacheSeconds).toBe(10);
    const defaults = loadConfig({} as NodeJS.ProcessEnv).work;
    expect(defaults.threadsUrls).toEqual([]);
    expect(defaults.gatewayUrls).toEqual([]);
    expect(defaults.projectIconsUrl).toBe('');
    expect(defaults.cacheSeconds).toBe(15);
    expect(PANELS.find(p => p.id === 'work-in-flight')?.refreshSeconds).toBe(15);
  });
});

describe('work in flight: waiting states and gateway merge', () => {
  it('maps active waiting variants to waiting, excludes snoozed records, and keeps truly idle off the working view', () => {
    const parsed = parseThreads({
      node: 'n1',
      threads: [
        { id: 't-run', title: 'Working', state: 'running' },
        { id: 't-idle', title: 'Truly idle', state: 'idle' },
        {
          id: 't-idle-zero',
          title: 'Finished idle',
          state: 'idle',
          waiting: false,
          hasBackgroundWork: false,
          pendingBackgroundTasks: 0,
          pendingDelegations: 0,
          pendingRequests: 0,
        },
        { id: 't-iw', title: 'Idle wait', state: 'idle-waiting' },
        { id: 't-bg', title: 'BG job', state: 'background-job' },
        { id: 't-del', title: 'Delegated', state: 'delegated-wait' },
        { id: 't-pr', title: 'Pending req', state: 'pending-request' },
        { id: 't-queued', title: 'Queued run', state: 'queued' },
        { id: 't-xwait', title: 'Cross-thread wait', state: 'idle', waitingKind: 'cross-thread-wait' },
        { id: 't-flag', title: 'Flagged idle', state: 'idle', hasBackgroundWork: true },
        { id: 't-snz-state', title: 'Snoozed state', state: 'snoozed' },
        { id: 't-snz', title: 'Snoozed hyphen', state: 'snoozed-waiting' },
        { id: 't-snz-under', title: 'Snoozed underscore', state: 'snoozed_waiting' },
        { id: 't-snz-flag', title: 'Snoozed flag', state: 'idle', snoozedWaiting: true },
        { id: 't-snz-bool', title: 'Snoozed bool', state: 'waiting', snoozed: true, waiting: true },
        { id: 't-snz-reason', title: 'Snoozed reason', state: 'waiting', reason: 'Snoozed until tomorrow' },
        { id: 't-snz-kind', title: 'Snoozed waitKind', state: 'idle', waitingKind: 'snoozed-waiting' },
      ],
    });
    const body = workBody({ sources: [parsed] });
    expect(body.stats.map(s => [s.label, s.value])).toEqual([['Running', '1'], ['Waiting', '7'], ['Failed', '0']]);
    const rowIds = body.rows.map(r => r.meta.threadId);
    expect(rowIds).toContain('t-run');
    expect(rowIds).toEqual(expect.arrayContaining(['t-iw', 't-bg', 't-del', 't-pr', 't-queued', 't-xwait', 't-flag']));
    for (const excluded of ['t-idle', 't-idle-zero', 't-snz-state', 't-snz', 't-snz-under', 't-snz-flag', 't-snz-bool', 't-snz-reason', 't-snz-kind']) {
      expect(rowIds).not.toContain(excluded);
    }
    for (const row of body.rows.filter(r => r.meta.threadId !== 't-run')) {
      expect(row.meta.state).toBe('waiting');
      expect(row.detail.length).toBeGreaterThan(0);
    }
    expect(normalizeState('idle', '')).toEqual({ state: 'idle', reason: '' });
    expect(normalizeState('snoozed', '')).toBeNull();
    expect(normalizeState('snoozed-waiting', '')).toBeNull();
    expect(normalizeState('snoozed_waiting', '')).toBeNull();
    expect(normalizeState('running', '', { snoozed: true })).toBeNull();
    expect(normalizeState('idle', '', { snoozedWaiting: true })).toBeNull();
    expect(normalizeState('waiting', 'Snoozed by owner')).toBeNull();
  });

  it('excludes snoozed gateway workloads', () => {
    const workloads = parseGatewayWorkloads({
      gateway: {
        total: 3,
        error: null,
        sessions: [
          { sessionId: 'sess-active', app: 'codex-cli', provider: 'codex', identity: 'acct-1', startedAt: '2026-12-19T08:00:00Z' },
          { sessionId: 'sess-snz-1', app: 'codex-cli', provider: 'codex', state: 'snoozed-waiting' },
          { sessionId: 'sess-snz-2', app: 'codex-cli', provider: 'codex', state: 'waiting', snoozed: true },
        ],
        waiting: [
          { id: 'wait-snz', state: 'waiting', reason: 'snoozed for 2h' },
          { id: 'wait-ok', state: 'pending-request', reason: 'approval needed' },
        ],
      },
    });
    expect(workloads.map(w => [w.id, w.state])).toEqual([
      ['sess-active', 'running'],
      ['wait-ok', 'waiting'],
    ]);
  });

  it('parses active and waiting non-T3 workloads from /api/processes and drops pod-idle', () => {
    const workloads = parseGatewayWorkloads({
      gateway: {
        total: 3,
        error: null,
        sessions: [
          {
            sessionId: 'sess-cli-1',
            app: 'codex-cli',
            provider: 'codex',
            identity: 'acct-1',
            route: 'pool',
            pool: 'main-pool',
            startedAt: '2026-12-19T08:00:00Z',
            lastRequestAt: '2026-12-19T08:05:00Z',
          },
          {
            sessionId: 'sess-bg-1',
            title: 'Nightly index job',
            state: 'background-job',
            app: 'indexer',
            provider: 'claude',
            identity: 'acct-2',
            route: 'pin',
            pool: null,
            startedAt: '2026-12-19T07:50:00Z',
            lastRequestAt: '2026-12-19T07:55:00Z',
          },
        ],
        waiting: [
          {
            id: 'sub-1',
            title: 'Review sub-agent',
            state: 'delegated-wait',
            reason: 'waiting on child build',
            app: 'agent-runner',
            provider: 'claude',
            since: '2026-12-19T07:45:00Z',
          },
        ],
        idle: [
          {
            app: 'idle-pod',
            provider: 'claude',
            identity: 'acct-3',
            route: 'pin',
            pool: null,
            identitySource: 'pod-idle',
            startedAt: '2026-12-19T06:00:00Z',
          },
        ],
      },
    });
    expect(workloads.map(w => [w.id, w.state, w.reason])).toEqual([
      ['sess-cli-1', 'running', 'main-pool · acct-1'],
      ['sess-bg-1', 'waiting', 'waiting on background job'],
      ['sub-1', 'waiting', 'waiting on child build'],
    ]);
  });

  it('parses /api/widgets/agents rows, ignores truncated and pod-idle, and throws on gateway error', () => {
    const workloads = parseGatewayWorkloads({
      id: 'agents',
      status: 'ok',
      rows: [
        {
          label: 'claude',
          detail: 'main-pool / acct-1',
          value: '4m',
          status: 'ok',
          app: 'claude-cli',
          provider: 'claude',
          identity: 'acct-1',
          pool: 'main-pool',
          identitySource: 'gateway-session',
          sessionId: 'gw-1',
        },
        {
          label: 'claude',
          detail: 'acct-2 (idle)',
          value: '1h',
          status: 'ok',
          app: 'idle-pod',
          provider: 'claude',
          identity: 'acct-2',
          identitySource: 'pod-idle',
        },
        {
          label: 'agent',
          detail: 'not listed by the gateway',
          value: '-',
          status: 'ok',
          identitySource: 'gateway-truncated',
        },
      ],
    });
    expect(workloads).toHaveLength(1);
    expect(workloads[0]!.id).toBe('gw-1');
    expect(workloads[0]!.state).toBe('running');

    expect(() => parseGatewayWorkloads({ gateway: { total: null, error: 'admin down', sessions: [] } })).toThrow(/admin down/);
    expect(() =>
      parseGatewayWorkloads({
        id: 'agents',
        status: 'crit',
        summary: 'Agent count unavailable: down',
        rows: [{ label: 'Gateway sessions', value: 'error', status: 'crit' }],
      }),
    ).toThrow(/unavailable/);
  });

  it('deduplicates T3 threads across T3 SQLite and AIS Console including idle T3 threads', async () => {
    const src = new WorkSource({
      config: {
        threadsUrls: ['http://t3-n1.example.svc:9479/threads'],
        gatewayUrls: ['http://ais.example.svc:47140/api/processes'],
        cacheSeconds: 15,
      },
      serviceGet: async url => {
        if (url.includes('/threads')) {
          return {
            node: 'n1',
            threads: [
              { id: 'thr-active', title: 'Active T3', state: 'running', since: '2026-12-19T08:00:00Z', sessionId: 'sess-t3-active' },
              { id: 'thr-idle', title: 'Idle T3', state: 'idle', since: '2026-12-19T07:00:00Z', sessionId: 'sess-t3-idle' },
            ],
          };
        }
        return {
          gateway: {
            total: 4,
            error: null,
            sessions: [
              { sessionId: 'sess-t3-active', app: 't3', provider: 'claude', identity: 'a1', route: 'pin', pool: null, startedAt: '2026-12-19T08:00:00Z', lastRequestAt: '2026-12-19T08:05:00Z' },
              { sessionId: 't3:thr-active', app: 't3', provider: 'claude', identity: 'a1', route: 'pin', pool: null, startedAt: '2026-12-19T08:00:00Z', lastRequestAt: '2026-12-19T08:05:00Z' },
              { sessionId: 'sess-t3-idle', app: 't3', provider: 'claude', identity: 'a1', route: 'pin', pool: null, startedAt: '2026-12-19T07:00:00Z', lastRequestAt: '2026-12-19T08:01:00Z' },
              { sessionId: 'sess-direct-cli', app: 'codex-cli', provider: 'codex', identity: 'a2', route: 'pin', pool: null, startedAt: '2026-12-19T08:02:00Z', lastRequestAt: '2026-12-19T08:04:00Z' },
            ],
          },
        };
      },
    });
    const body = workBody(await src.get());
    expect(body.stats.map(s => [s.label, s.value])).toEqual([['Running', '2'], ['Waiting', '0'], ['Failed', '0']]);
    expect(body.rows.map(r => r.meta.threadId)).toEqual(['thr-active', 'sess-direct-cli']);
  });
});
