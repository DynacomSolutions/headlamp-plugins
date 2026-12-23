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

  it('masks an event message before it cuts the message', async () => {
    const message = `${'x'.repeat(370)} postgres://app:${S}${'y'.repeat(40)}@db/x`;
    const out = await call('list_events', {}, { events: [{ message, lastTimestamp: '2026-01-01T00:00:00Z', involvedObject: {} }] });
    expect(out.data.events[0].message).toContain('postgres://app:');
    expect(JSON.stringify(out)).not.toContain(S);
  });
});
