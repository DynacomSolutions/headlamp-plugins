import { describe, expect, it } from 'vitest';
import kubernetes from '../src/providers/kubernetes.js';
import { capJson } from '../src/providers/summarize.js';
import { MASK } from '../src/mask.js';
import { Registry } from '../src/registry.js';
import type { ToolContext } from '../src/sdk.js';

// A fixture value that looks like a credential, assembled so no scanner mistakes it for a real one.
const S = ['hun', 'ter2'].join('');
const registry = new Registry([kubernetes]);

/** Calls one Kubernetes tool with a cluster that holds one object and one log. */
async function call(tool: string, args: Record<string, unknown>, cluster: { object?: unknown; log?: string; events?: unknown[] }) {
  const asked: Array<Record<string, unknown>> = [];
  const kube = {
    get: async () => ({ info: { kind: 'ConfigMap' }, object: cluster.object }),
    list: async () => ({ info: { kind: 'Event' }, items: cluster.events ?? [], truncated: false }),
    logs: async (_ns: string, _pod: string, options: Record<string, unknown>) => {
      asked.push(options);
      return cluster.log ?? '';
    },
  };
  const out = await registry.call(tool, args, () => ({ kube, now: new Date('2026-01-01T00:00:00Z'), settings: {} }) as unknown as ToolContext);
  return { ...out, data: out.data as any, asked };
}

describe('get_resource', () => {
  const object = (filler: number) => ({
    metadata: { name: 'app', annotations: { last: JSON.stringify({ env: [{ name: 'DB_PASSWORD', value: S }] }) } },
    // No text pattern knows this pair. Only the rule for env entries of an object does.
    spec: { env: [{ value: S, name: 'MY_COOKIE' }], cookie: S, args: ['--password', S] },
    data: { url: `redis://:${S}@cache:6379`, filler: 'x'.repeat(filler) },
  });

  it('masks an object that is over the size limit before it becomes a text', async () => {
    const out = await call('get_resource', { kind: 'ConfigMap', name: 'app' }, { object: object(70_000) });
    expect(out.ok).toBe(true);
    expect(out.data.object.truncated).toBe(true);
    expect(out.data.object.preview.length).toBe(60_000);
    expect(out.data.object.preview).toContain(MASK);
    expect(JSON.stringify(out)).not.toContain(S);
    // The cap itself masks nothing. This is what the tool returned before.
    expect((capJson(object(70_000)) as { preview: string }).preview).toContain(S);
  });

  it('masks a small object and a section', async () => {
    expect(JSON.stringify(await call('get_resource', { kind: 'ConfigMap', name: 'app' }, { object: object(10) }))).not.toContain(S);
    const out = await call('get_resource', { kind: 'ConfigMap', name: 'app', section: 'spec' }, { object: object(10) });
    expect(out.data.object).toEqual({ env: [{ value: MASK, name: 'MY_COOKIE' }], cookie: MASK, args: ['--password', MASK] });
  });

  it('masks a section that is the value of a secret field', async () => {
    const section = async (path: string) => (await call('get_resource', { kind: 'ConfigMap', name: 'app', section: path }, { object: object(10) })).data.object;
    expect(await section('spec.cookie')).toBe(MASK);
    expect(await section('spec.env.0.value')).toBe(MASK);
    expect(await section('spec.args.1')).toBe(MASK);
    expect(await section('metadata.name')).toBe('app');
    expect(await section('spec.none')).toBeNull();
  });

  it('masks an event message before it cuts the message', async () => {
    const message = `${'x'.repeat(370)} postgres://app:${S}${'y'.repeat(40)}@db/x`;
    const out = await call('list_events', {}, { events: [{ message, lastTimestamp: '2026-01-01T00:00:00Z', involvedObject: {} }] });
    expect(out.data.events[0].message).toContain('postgres://app:');
    expect(JSON.stringify(out)).not.toContain(S);
  });
});

describe('get_pod_logs', () => {
  const log = ['t1 INFO started', 't2 Error: disk full', 't3 warn a+b (x|y) failed', 't4 TIMEOUT after 3s', 't5 done'].join('\n');
  const args = { namespace: 'shop', pod: 'web-1' };
  const lines = async (grep: unknown, text = log) => (await call('get_pod_logs', { ...args, grep }, { log: text })).data.text.split('\n').filter(Boolean);

  it('looks for a literal text and ignores case', async () => {
    expect(await lines('ERROR')).toEqual(['t2 Error: disk full']);
    expect(await lines('a+b (x|y)')).toEqual(['t3 warn a+b (x|y) failed']);
    expect(await lines('.*')).toEqual([]);
    // Not a valid regular expression. It used to fail the call.
    expect((await call('get_pod_logs', { ...args, grep: '(x' }, { log })).ok).toBe(true);
    expect(await lines('(x')).toHaveLength(1);
  });

  it('keeps a line that contains any item of a list', async () => {
    expect(await lines(['error', 'timeout'])).toEqual(['t2 Error: disk full', 't4 TIMEOUT after 3s']);
    const out = await call('get_pod_logs', { ...args, grep: ['error', 'timeout'] }, { log });
    expect(out.data).toMatchObject({ lines: 5, matched: 2 });
    expect(out.summary).toBe('2 log lines from shop/web-1 with "error" or "timeout".');
    expect(out.asked[0].tailLines).toBe(1000);
  });

  it('reads the log without a search when there is no term', async () => {
    for (const grep of [undefined, '', [], ['']]) expect(await lines(grep)).toHaveLength(5);
    expect((await call('get_pod_logs', { ...args, grep: [''], tailLines: 80 }, { log })).asked[0].tailLines).toBe(80);
  });

  it('says that the search is literal when a pattern finds nothing', async () => {
    const summary = async (grep: string) => (await call('get_pod_logs', { ...args, grep }, { log })).summary;
    expect(await summary('error|timeout')).toMatch(/0 log lines .*literal text\. For alternatives, give a list/);
    expect(await summary('nothing')).toBe('0 log lines from shop/web-1 with "nothing".');
  });

  it('answers at once for a text that made the regular expression run without end', async () => {
    // `(a+)+$` took about 6 seconds on 28 characters, and twice as long for each character more.
    const start = performance.now();
    expect(await lines('(a+)+$', `t1 ${'a'.repeat(5000)}!`)).toEqual([]);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it('refuses a list that is too long', async () => {
    const out = await call('get_pod_logs', { ...args, grep: Array(21).fill('x') }, { log });
    expect(out).toMatchObject({ ok: false, code: 'internal' });
  });

  it('masks before it searches and before it cuts', async () => {
    const text = `t1 password=${S}\nt2 ${'x'.repeat(575)} redis://:${S}${'y'.repeat(40)}@cache`;
    // A match on a masked value would tell the caller that the guess is right.
    expect(await lines(S, text)).toEqual([]);
    expect(await lines('password', text)).toEqual([`t1 password=${MASK}`]);
    expect((await lines(undefined, text)).join('\n')).not.toContain(S.slice(0, 4));
  });
});
