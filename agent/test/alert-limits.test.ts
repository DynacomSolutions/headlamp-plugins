import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.js';
import { SKIPPED_REASONS, type Diagnosis } from '../src/agent/report.js';
import { MemoryDiagnosisStore } from '../src/store.js';

const engine = vi.hoisted(() => ({ ids: [] as string[] }));
vi.mock('../src/agent/engine.js', () => ({
  diagnose: vi.fn(async (opts: { id: string; alert: unknown; source: string; host: string; model?: { name: string } }) => {
    engine.ids.push(opts.id);
    return { id: opts.id, createdAt: 'x', source: opts.source, host: opts.host, alert: opts.alert, evidence: [], toolCalls: 0, model: opts.model?.name ?? 'm', a2ui: [], status: 'done' };
  }),
}));
const { startServer, Runner } = await import('../src/server.js');

const HOUR = 3600_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

let dir: string;
let store: MemoryDiagnosisStore;
let lines: Array<Record<string, unknown>>;
const servers: Array<Awaited<ReturnType<typeof startServer>>> = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agent-limits-'));
  store = new MemoryDiagnosisStore({ owner: 'S' });
  engine.ids = [];
  lines = [];
  vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: string | Uint8Array) => {
    try {
      lines.push(JSON.parse(String(chunk)));
    } catch {
      /* not a log line */
    }
    return true;
  }) as typeof process.stdout.write);
});
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

function config(options: { maxPerHour?: number; model?: boolean } = {}) {
  const c = { ...loadConfig({} as NodeJS.ProcessEnv), port: 0, host: '127.0.0.1', kubeApi: 'http://127.0.0.1:1', kubeTokenFile: '/nonexistent', dataDir: dir };
  c.models =
    options.model === false
      ? { routes: [], defaultModel: '', skipped: [] }
      : { routes: [{ id: 'one', style: 'openai' as const, authType: 'api-key' as const, baseUrl: 'http://127.0.0.1:1', apiKey: 'k', headers: {}, models: ['a'], maxTokens: 10, timeoutMs: 500 }], defaultModel: 'one/a', skipped: [] };
  c.diagnosis = { ...c.diagnosis, maxPerHour: options.maxPerHour ?? 1 };
  return c;
}
async function start(options?: Parameters<typeof config>[0]) {
  const server = await startServer(config(options), 'test', { store, watchVolumes: false });
  servers.push(server);
  return server;
}
/** What vmalert posts at each evaluation. */
async function fire(port: number, startsAt: string, extra: Record<string, unknown> = {}, severity = 'critical') {
  const res = await fetch(`http://127.0.0.1:${port}/api/v2/alerts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify([{ labels: { alertname: 'NodeNotReady', severity, node: 'worker-1' }, annotations: { summary: 'worker-1 is not ready' }, startsAt, ...extra }]),
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { started: number }).started;
}
const metric = async (port: number, name: string) => new RegExp(`^${name.replace(/[{}]/g, '\\$&')} (\\d+)$`, 'm').exec(await (await fetch(`http://127.0.0.1:${port}/metrics`)).text())?.[1];
const all = async () => (await store.page()).diagnoses;
const done = async (id: string) => vi.waitFor(async () => expect((await store.get(id))?.status).toBe('done'));

/** An automatic diagnosis of another alert that uses a place of the hourly limit. */
const used = (createdAt: string): Diagnosis => ({
  id: 'used',
  createdAt,
  status: 'done',
  source: 'webhook',
  alert: { name: 'Other', severity: 'critical', labels: {}, annotations: {}, startsAt: createdAt, fingerprint: 'other' },
  evidence: [],
  toolCalls: 0,
  model: 'one/a',
  resolvedAt: createdAt,
  a2ui: [],
});

describe('an alert over the hourly limit', () => {
  it('opens an incident that says why, counts it once and logs it', async () => {
    await store.put(used(ago(HOUR / 2)));
    const { port } = await start();
    const startsAt = ago(60_000);
    expect(await fire(port, startsAt)).toBe(0);
    // vmalert sends the same alert again at each evaluation.
    expect(await fire(port, startsAt)).toBe(0);
    const open = await store.openSummaries();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ status: 'skipped', source: 'webhook', alert: { name: 'NodeNotReady' }, skipped: { cause: 'hourly_limit', reason: 'Automatic investigation skipped: hourly limit reached' } });
    expect(open[0]!.fires).toBeUndefined();
    expect(JSON.stringify((await store.get(open[0]!.id))!.a2ui)).toContain(SKIPPED_REASONS.hourly_limit);
    expect(await metric(port, 'headlamp_agent_alerts_not_investigated_total{reason="hourly_limit"}')).toBe('1');
    expect(await metric(port, 'headlamp_agent_automatic_investigations_skipped_total{path="webhook"}')).toBe('0');
    expect(lines.filter(l => l.message === 'automatic investigation skipped: hourly limit')).toEqual([expect.objectContaining({ level: 'warn', id: open[0]!.id, alert: 'NodeNotReady' })]);
    expect(engine.ids).toEqual([]);
  });

  it('starts when there is a place again, and uses that place from then on', async () => {
    await store.put(used(ago(HOUR / 2)));
    const { port } = await start();
    const startsAt = ago(3 * HOUR);
    await fire(port, startsAt);
    const [waiting] = await store.openSummaries();
    // Its place frees up, and the waiting incident is old by now.
    await store.put(used(ago(2 * HOUR)));
    await store.put({ ...(await store.get(waiting!.id))!, createdAt: ago(2 * HOUR) });
    expect(await fire(port, startsAt)).toBe(1);
    await done(waiting!.id);
    const d = (await store.get(waiting!.id))!;
    expect(d.skipped).toBeUndefined();
    expect(Date.parse(d.autoStartedAt!)).toBeGreaterThan(Date.now() - 60_000);
    expect(d.wasSkipped).toBeUndefined();
    expect(d.incident!.timeline.map(e => [e.kind, e.data?.model])).toEqual([['fired', undefined], ['investigation_queued', 'one/a'], ['investigation_done', 'one/a']]);
    expect(await store.countStartedSince(Date.now() - HOUR)).toBe(1);
    // The finished one does not start again, and the next alert has to wait.
    expect(await fire(port, startsAt)).toBe(0);
    expect(await fire(port, startsAt, { labels: { alertname: 'NodeNotReady', severity: 'critical', node: 'worker-2' } })).toBe(0);
    expect((await store.openSummaries()).map(o => o.status).sort()).toEqual(['done', 'skipped']);
    expect(engine.ids).toEqual([waiting!.id]);
  });

  it('takes in a repeat of the alert while there is no place', async () => {
    await store.put(used(ago(HOUR / 2)));
    const { port } = await start();
    await fire(port, ago(3 * 60_000));
    const again = ago(60_000);
    await fire(port, again);
    await fire(port, again);
    const open = await store.openSummaries();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ status: 'skipped', fires: 2 });
    expect(await metric(port, 'headlamp_agent_alert_repeats_merged_total')).toBe('1');
    // The repeat gets its own investigation as soon as one can start, and the older incident folds into it.
    await store.put(used(ago(2 * HOUR)));
    expect(await fire(port, again)).toBe(1);
    const [newest] = await store.openSummaries();
    await done(newest!.id);
    expect((await store.openSummaries()).map(o => o.id)).toEqual([newest!.id]);
    expect(newest!.id).not.toBe(open[0]!.id);
  });

  it('does not start for an alert that has resolved', async () => {
    await store.put(used(ago(HOUR / 2)));
    const { port } = await start();
    const startsAt = ago(60_000);
    await fire(port, startsAt);
    await fire(port, startsAt, { endsAt: ago(1000) });
    await store.put(used(ago(2 * HOUR)));
    expect(await fire(port, startsAt)).toBe(0);
    expect((await all()).find(d => d.id !== 'used')).toMatchObject({ status: 'skipped', resolvedAt: expect.any(String) });
    expect(engine.ids).toEqual([]);
  });

  it('opens nothing for an alert that the filter drops', async () => {
    await store.put(used(ago(HOUR / 2)));
    const { port } = await start();
    await fire(port, ago(60_000), {}, 'info');
    expect(await store.openSummaries()).toEqual([]);
  });

  it('starts once when two pods get the alert at the same time', async () => {
    const runner = () => new Runner({ toolHost: () => ({}) } as never, store, config());
    const [a, b] = [runner(), runner()];
    const alert = { name: 'NodeNotReady', severity: 'critical', labels: {}, annotations: {}, startsAt: ago(60_000), fingerprint: 'f' };
    const { id } = await a.openSkipped(alert, 'webhook', 'hourly_limit');
    expect((await Promise.all([a.startWaiting(id), b.startWaiting(id)])).sort()).toEqual([false, true]);
    await done(id);
    expect(engine.ids).toEqual([id]);
    // The setting was off for this one. Only a person starts it.
    const off = await a.openSkipped({ ...alert, fingerprint: 'g' }, 'webhook');
    expect(await a.startWaiting(off.id)).toBe(false);
    await Promise.all([a.drain(), b.drain()]);
  });
});

describe('an alert with no model configured', () => {
  it('opens an incident that says why, and starts once a model is there', async () => {
    const first = await start({ model: false });
    const startsAt = ago(60_000);
    expect(await fire(first.port, startsAt)).toBe(0);
    expect(await fire(first.port, startsAt)).toBe(0);
    const [d] = await all();
    expect(d).toMatchObject({ status: 'skipped', skipped: { cause: 'no_model', reason: 'Automatic investigation skipped: no model configured' } });
    expect(await metric(first.port, 'headlamp_agent_alerts_not_investigated_total{reason="no_model"}')).toBe('1');
    expect(lines.filter(l => l.message === 'automatic investigation skipped: no model')).toHaveLength(1);
    const second = await start();
    expect(await fire(second.port, startsAt)).toBe(1);
    await done(d!.id);
    expect(engine.ids).toEqual([d!.id]);
  });

  it('counts a default on a route that was not loaded as no model, and logs why each route is missing', async () => {
    const c = config();
    c.models = loadConfig({
      AGENT_MODEL: 'grok/g',
      AGENT_MODEL_ROUTES: JSON.stringify([
        { id: 'grok', style: 'openai', authType: 'api-key', urlEnv: 'AIS_GATEWAY_A_URL', tokenEnv: 'AIS_GATEWAY_A_TOKEN' },
        { id: 'empty', style: 'openai', authType: 'api-key', urlEnv: 'AIS_GATEWAY_B_URL', tokenEnv: 'AIS_GATEWAY_B_TOKEN' },
        { id: 'zai', style: 'openai', authType: 'api-key', urlEnv: 'AIS_GATEWAY_A_URL', tokenEnv: 'AIS_GATEWAY_A_TOKEN' },
      ]),
      AIS_GATEWAY_A_URL: 'https://gw.example.com/a',
      AIS_GATEWAY_A_TOKEN: 't',
    } as NodeJS.ProcessEnv).models;
    const server = await startServer(c, 'test', { store, watchVolumes: false });
    servers.push(server);
    expect(lines.filter(l => l.message === 'model route not loaded').map(l => [l.level, l.route, l.reason])).toEqual([
      ['warn', 'grok', expect.stringMatching(/"grok" is blocked/)],
      ['warn', 'empty', 'AIS_GATEWAY_B_URL and AIS_GATEWAY_B_TOKEN are empty'],
    ]);
    expect(await fire(server.port, ago(60_000))).toBe(0);
    const [d] = await all();
    expect(d).toMatchObject({ status: 'skipped', skipped: { cause: 'no_model' } });
    const rerun = await fetch(`http://127.0.0.1:${server.port}/api/diagnoses/${d!.id}/rerun`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(rerun.status).toBe(503);
  });
});
