import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { mergeSources, sortThreads, workBody, type ThreadRec } from '../src/work/model.js';
import { parseThreads, WorkSource } from '../src/work/source.js';

const thread = (id: string, state: ThreadRec['state'], since: string, node = 'n1', reason = ''): ThreadRec => ({ id, title: `T ${id}`, state, reason, since, node });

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

  it('reads the work settings from the environment', () => {
    const w = loadConfig({ WORK_THREADS_URL: 'http://a.example.svc/x, http://b.example.svc/x', WORK_CACHE_SECONDS: '10' } as NodeJS.ProcessEnv).work;
    expect(w.threadsUrls).toEqual(['http://a.example.svc/x', 'http://b.example.svc/x']);
    expect(w.cacheSeconds).toBe(60);
    expect(loadConfig({} as NodeJS.ProcessEnv).work.threadsUrls).toEqual([]);
  });
});
