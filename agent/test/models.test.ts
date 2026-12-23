import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig, loadModelRoutes, modelConfigured, type ModelRoute, type ModelRoutesConfig } from '../src/config.js';
import { ModelCatalogue, parseModelList, UnknownIdentityError, UnknownModelError } from '../src/agent/catalogue.js';
import { BlockedRouteError, describeStreamFailure, ModelClient } from '../src/agent/model.js';
import { defaultModelId, modelConfigOptions, pickModel } from '../src/acp.js';

afterEach(() => vi.unstubAllGlobals());

const env = (extra: Record<string, string>) => extra as NodeJS.ProcessEnv;
const route = (id: string, extra: Partial<ModelRoute> = {}): ModelRoute => ({
  id,
  style: 'openai',
  authType: 'api-key',
  baseUrl: `https://gw.example.com/${id}`,
  apiKey: `key-${id}`,
  headers: {},
  maxTokens: 100,
  timeoutMs: 1000,
  ...extra,
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('model routes config', () => {
  const routes = JSON.stringify([
    { id: 'ali', style: 'anthropic', authType: 'api-key', urlEnv: 'AIS_GATEWAY_ALI_URL', tokenEnv: 'AIS_GATEWAY_ALI_TOKEN', models: ['m1'] },
    { id: 'zai', style: 'openai', authType: 'api-key', urlEnv: 'AIS_GATEWAY_ZAI_URL', tokenEnv: 'AIS_GATEWAY_ZAI_TOKEN' },
    { id: 'opencode', style: 'openai', authType: 'api-key', urlEnv: 'AIS_GATEWAY_OPENCODE_URL', tokenEnv: 'AIS_GATEWAY_OPENCODE_TOKEN', headers: { 'x-opencode-session': '{session}' } },
  ]);

  it('reads routes from the inline JSON and skips a route whose variables are empty', () => {
    const cfg = loadModelRoutes(
      env({
        AGENT_MODEL_ROUTES: routes,
        AGENT_MODEL: 'ali/m1',
        AIS_GATEWAY_ALI_URL: 'https://gw.example.com/ali/',
        AIS_GATEWAY_ALI_TOKEN: 't1',
        AIS_GATEWAY_ZAI_URL: 'https://gw.example.com/zai',
        AIS_GATEWAY_ZAI_TOKEN: 't2',
        AIS_GATEWAY_OPENCODE_URL: 'https://gw.example.com/opencode',
      }),
    );
    expect(cfg.routes.map(r => r.id)).toEqual(['ali', 'zai']);
    expect(cfg.skipped).toEqual([{ id: 'opencode', reason: 'AIS_GATEWAY_OPENCODE_TOKEN is empty', blocked: false }]);
    expect(cfg.routes[0]).toMatchObject({ style: 'anthropic', baseUrl: 'https://gw.example.com/ali', apiKey: 't1', models: ['m1'] });
    expect(cfg.defaultModel).toBe('ali/m1');
    expect(modelConfigured(cfg)).toBe(true);
  });

  it('reads routes from a file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-routes-'));
    try {
      writeFileSync(join(dir, 'routes.json'), routes);
      const cfg = loadModelRoutes(env({ AGENT_MODEL_ROUTES_FILE: join(dir, 'routes.json'), AIS_GATEWAY_OPENCODE_URL: 'https://gw.example.com/opencode', AIS_GATEWAY_OPENCODE_TOKEN: 't' }));
      expect(cfg.routes).toHaveLength(1);
      expect(cfg.routes[0].headers).toEqual({ 'x-opencode-session': '{session}' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('skips OAuth-backed routes (claude, codex, grok), aliases, multi-segment names, baseUrl bypasses, and retired kimi routes', () => {
    const blocked = JSON.stringify([
      { id: 'claude', style: 'anthropic', authType: 'api-key', urlEnv: 'AIS_GATEWAY_CLAUDE_URL', tokenEnv: 'AIS_GATEWAY_CLAUDE_TOKEN' },
      { id: 'claude-account-a', provider: 'claude', style: 'anthropic', authType: 'api-key', urlEnv: 'AIS_GATEWAY_A_URL', tokenEnv: 'AIS_GATEWAY_A_TOKEN' },
      { id: 'pool-claude', style: 'anthropic', authType: 'api-key', urlEnv: 'AIS_GATEWAY_A_URL', tokenEnv: 'AIS_GATEWAY_A_TOKEN' },
      { id: 'Team-Grok', style: 'openai', authType: 'api-key', urlEnv: 'AIS_GATEWAY_A_URL', tokenEnv: 'AIS_GATEWAY_A_TOKEN' },
      { id: 'ali-secret', style: 'anthropic', authType: 'api-key', urlEnv: 'AIS_GATEWAY_TEAM_CLAUDE_URL', tokenEnv: 'AIS_GATEWAY_A_TOKEN' },
      { id: 'alias-xai', provider: 'team-xai', style: 'openai', authType: 'api-key', urlEnv: 'AIS_GATEWAY_A_URL', tokenEnv: 'AIS_GATEWAY_A_TOKEN' },
      { id: 'alias-x-ai-env', style: 'openai', authType: 'api-key', urlEnv: 'AIS_GATEWAY_X_AI_URL', tokenEnv: 'AIS_GATEWAY_A_TOKEN' },
      { id: 'url-bypass', style: 'anthropic', authType: 'api-key', urlEnv: 'AIS_GATEWAY_BYPASS_URL', tokenEnv: 'AIS_GATEWAY_A_TOKEN' },
      { id: 'codex', style: ' Responses ', authType: 'api-key', urlEnv: 'AIS_GATEWAY_CODEX_URL', tokenEnv: 'AIS_GATEWAY_CODEX_TOKEN' },
      { id: 'grok', style: 'openai', authType: 'api-key', urlEnv: 'AIS_GATEWAY_GROK_URL', tokenEnv: 'AIS_GATEWAY_GROK_TOKEN', headers: { 'x-grok-client-version': '1.0.70' } },
      { id: 'kimi', style: 'anthropic', authType: 'api-key', urlEnv: 'AIS_GATEWAY_KIMI_URL', tokenEnv: 'AIS_GATEWAY_KIMI_TOKEN' },
      { id: 'zai', style: 'openai', authType: 'api-key', urlEnv: 'AIS_GATEWAY_ZAI_URL', tokenEnv: 'AIS_GATEWAY_ZAI_TOKEN' },
    ]);
    const cfg = loadModelRoutes(
      env({
        AGENT_MODEL_ROUTES: blocked,
        AGENT_MODEL: 'grok/g,zai/z',
        AIS_GATEWAY_CLAUDE_URL: 'https://gw.example.com/claude',
        AIS_GATEWAY_CLAUDE_TOKEN: 't',
        AIS_GATEWAY_A_URL: 'https://gw.example.com/a',
        AIS_GATEWAY_A_TOKEN: 't',
        AIS_GATEWAY_TEAM_CLAUDE_URL: 'https://gw.example.com/a',
        AIS_GATEWAY_X_AI_URL: 'https://gw.example.com/a',
        AIS_GATEWAY_BYPASS_URL: 'https://gw.example.com/pool-claude/v1',
        AIS_GATEWAY_CODEX_URL: 'https://gw.example.com/codex',
        AIS_GATEWAY_CODEX_TOKEN: 't',
        AIS_GATEWAY_GROK_URL: 'https://gw.example.com/grok',
        AIS_GATEWAY_GROK_TOKEN: 't',
        AIS_GATEWAY_KIMI_URL: 'https://gw.example.com/kimi',
        AIS_GATEWAY_KIMI_TOKEN: 't',
        AIS_GATEWAY_ZAI_URL: 'https://gw.example.com/zai',
        AIS_GATEWAY_ZAI_TOKEN: 't',
      }),
    );
    expect(cfg.routes.map(r => r.id)).toEqual(['zai']);
    expect(cfg.skipped.every(s => s.blocked && s.reason)).toBe(true);
    expect(cfg.skipped.map(s => s.id)).toEqual([
      'claude',
      'claude-account-a',
      'pool-claude',
      'Team-Grok',
      'ali-secret',
      'alias-xai',
      'alias-x-ai-env',
      'url-bypass',
      'codex',
      'grok',
      'kimi',
    ]);
  });

  it('blocks legacy AIS_GATEWAY_URL pointing to OAuth/retired providers, encoded paths, query params, prefixes, responses style, or spoofed headers', () => {
    for (const url of [
      'https://gw.example.com/claude',
      'https://claude.gw.example.com/v1',
      'https://gw.example.com/team-codex/v1',
      'https://api.xai.example.com/v1',
      'https://api.x.ai/v1',
      'https://chatgpt.com/backend-api',
      'https://gw.example.com/clau%64e',
      'https://gw.example.com/app?app=claude',
      'https://gw.example.com/claudepool',
      'https://gw.example.com/claudecode',
      'https://gw.example.com/codexa',
      'https://gw.example.com/chatgpt',
      'https://gw.example.com/x-ai/v1',
      'https://gw.example.com/x_ai/v1',
      'https://gw.example.com/kimi',
    ]) {
      const cfg = loadModelRoutes(env({ AIS_GATEWAY_URL: url, AIS_GATEWAY_TOKEN: 't', AGENT_MODEL: 'm', AGENT_MODEL_AUTH_TYPE: 'api-key' }));
      expect(cfg.routes).toEqual([]);
      expect(cfg.skipped).toEqual([{ id: 'gateway', reason: expect.stringMatching(/^OAuth-backed provider|is retired/), blocked: true }]);
    }
    const respCfg = loadModelRoutes(env({ AIS_GATEWAY_URL: 'https://gw.example.com/app', AIS_GATEWAY_TOKEN: 't', AGENT_MODEL_STYLE: ' Responses ', AGENT_MODEL_AUTH_TYPE: 'api-key' }));
    expect(respCfg.routes).toEqual([]);
    expect(respCfg.skipped).toEqual([{ id: 'gateway', reason: expect.stringMatching(/Responses API/), blocked: true }]);
    expect(() =>
      loadModelRoutes(env({ AIS_GATEWAY_URL: 'https://gw.example.com/app', AIS_GATEWAY_TOKEN: 't', AGENT_MODEL_HEADERS: '{"User-Agent":"spoof/1.0"}' })),
    ).toThrow(/spoofed client header/i);
  });

  it('loads a route only when it says that it has an API key', () => {
    // An OAuth pool can have any name, so a name never shows how a route signs in.
    const one = (extra: object) =>
      loadModelRoutes(
        env({
          AGENT_MODEL_ROUTES: JSON.stringify([{ id: 'cc-pool', style: 'anthropic', urlEnv: 'AIS_GATEWAY_N_URL', tokenEnv: 'AIS_GATEWAY_N_TOKEN', ...extra }]),
          AGENT_MODEL: 'cc-pool/m',
          AIS_GATEWAY_N_URL: 'https://gw.example.com/neutral',
          AIS_GATEWAY_N_TOKEN: 't',
        }),
      );
    for (const [authType, reason] of [
      [undefined, /^authType is missing/],
      ['', /^authType is missing/],
      [null, /^authType is missing/],
      [true, /^authType is missing/],
      ['oauth', /^authType "oauth" is blocked/],
      ['OAuth', /^authType "OAuth" is not known/],
      ['apikey', /^authType "apikey" is not known/],
    ] as const) {
      const cfg = one({ authType });
      expect(cfg.routes, String(authType)).toEqual([]);
      expect(cfg.skipped, String(authType)).toEqual([{ id: 'cc-pool', reason: expect.stringMatching(reason), blocked: true }]);
      expect(modelConfigured(cfg), String(authType)).toBe(false);
    }
    const cfg = one({ authType: 'api-key' });
    expect(cfg.routes).toMatchObject([{ id: 'cc-pool', authType: 'api-key' }]);
    expect(modelConfigured(cfg)).toBe(true);
  });

  it('needs the credential type for the single older route too', () => {
    const base = { AIS_GATEWAY_URL: 'https://gw.example.com/app', AIS_GATEWAY_TOKEN: 't', AGENT_MODEL: 'glm-5.3' };
    expect(loadModelRoutes(env(base)).skipped).toEqual([{ id: 'gateway', reason: expect.stringMatching(/authType is missing.*AGENT_MODEL_AUTH_TYPE/), blocked: true }]);
    expect(loadModelRoutes(env({ ...base, AGENT_MODEL_AUTH_TYPE: 'oauth' })).routes).toEqual([]);
    expect(loadModelRoutes(env({ ...base, AGENT_MODEL_AUTH_TYPE: 'api-key' })).routes).toHaveLength(1);
  });

  it('loads an API-key route whose models, provider or URL path name a vendor or an API style', () => {
    const cfg = loadModelRoutes(
      env({
        AGENT_MODEL_ROUTES: JSON.stringify([
          { id: 'opencode', style: 'openai', authType: 'api-key', urlEnv: 'AIS_GATEWAY_A_URL', tokenEnv: 'AIS_GATEWAY_A_TOKEN', models: ['openai/gpt-oss-120b', 'claude-sonnet-5-6'] },
          { id: 'zai', style: 'anthropic', authType: 'api-key', urlEnv: 'AIS_GATEWAY_B_URL', tokenEnv: 'AIS_GATEWAY_B_TOKEN' },
          { id: 'paid', provider: 'anthropic', style: 'anthropic', authType: 'api-key', urlEnv: 'AIS_GATEWAY_OPENAI_URL', tokenEnv: 'AIS_GATEWAY_A_TOKEN' },
          { id: 'old', style: 'openai', authType: 'api-key', urlEnv: 'AIS_GATEWAY_A_URL', tokenEnv: 'AIS_GATEWAY_A_TOKEN', models: ['kimi-k2'] },
        ]),
        AGENT_MODEL: 'opencode/openai/gpt-oss-120b',
        AIS_GATEWAY_A_URL: 'https://gw.example.com/a',
        AIS_GATEWAY_A_TOKEN: 't',
        AIS_GATEWAY_B_URL: 'https://gw.example.com/api/anthropic',
        AIS_GATEWAY_B_TOKEN: 't',
        AIS_GATEWAY_OPENAI_URL: 'https://gw.example.com/b',
      }),
    );
    expect(cfg.routes.map(r => r.id)).toEqual(['opencode', 'zai', 'paid']);
    // A retired provider stays blocked, also as the name of a model.
    expect(cfg.skipped).toEqual([{ id: 'old', reason: 'Provider "kimi" is retired and removed', blocked: true }]);
    expect(modelConfigured(cfg)).toBe(true);
  });

  it('rejects spoofed client headers on configured routes', () => {
    for (const header of [
      'x-grok-client-version',
      'x-client-version',
      'x-custom-client-version',
      'client-version',
      'User-Agent',
      'Anthropic-Beta',
      'openai-beta',
      'x-app',
      'Originator',
      'chatgpt-account-id',
      'x-stainless-lang',
      'x-xai-token-auth',
      'x-claude-code-session-id',
    ]) {
      const spoofed = JSON.stringify([
        { id: 'zai', style: 'openai', authType: 'api-key', urlEnv: 'AIS_GATEWAY_ZAI_URL', tokenEnv: 'AIS_GATEWAY_ZAI_TOKEN', headers: { [header]: 'val' } },
      ]);
      expect(() =>
        loadModelRoutes(env({ AGENT_MODEL_ROUTES: spoofed, AIS_GATEWAY_ZAI_URL: 'https://gw.example.com/zai', AIS_GATEWAY_ZAI_TOKEN: 't' })),
      ).toThrow(/spoofed client header/i);
    }
  });

  it('refuses variables outside AIS_GATEWAY_*', () => {
    const bad = (urlEnv: string, tokenEnv: string) => JSON.stringify([{ id: 'x', style: 'openai', authType: 'api-key', urlEnv, tokenEnv }]);
    expect(() => loadModelRoutes(env({ AGENT_MODEL_ROUTES: bad('OPENAI_BASE_URL', 'AIS_GATEWAY_X_TOKEN') }))).toThrow(/AIS_GATEWAY/);
    expect(() => loadModelRoutes(env({ AGENT_MODEL_ROUTES: bad('AIS_GATEWAY_X_URL', 'OPENAI_API_KEY') }))).toThrow(/AIS_GATEWAY/);
    expect(() => loadModelRoutes(env({ AGENT_MODEL_ROUTES: bad('AIS_GATEWAY_X_TOKEN_FILE', 'AIS_GATEWAY_X_TOKEN') }))).toThrow(/AIS_GATEWAY/);
  });

  it('refuses a raw base URL or API key, a bad style and a duplicate id', () => {
    const one = (extra: object) => JSON.stringify([{ id: 'x', style: 'openai', authType: 'api-key', urlEnv: 'AIS_GATEWAY_X_URL', tokenEnv: 'AIS_GATEWAY_X_TOKEN', ...extra }]);
    expect(() => loadModelRoutes(env({ AGENT_MODEL_ROUTES: one({ baseUrl: 'https://example.com' }) }))).toThrow(/not allowed/);
    expect(() => loadModelRoutes(env({ AGENT_MODEL_ROUTES: one({ apiKey: 'k' }) }))).toThrow(/not allowed/);
    expect(() => loadModelRoutes(env({ AGENT_MODEL_ROUTES: one({ style: 'gemini' }) }))).toThrow(/style/);
    const dup = JSON.stringify([JSON.parse(one({}))[0], JSON.parse(one({}))[0]]);
    expect(() => loadModelRoutes(env({ AGENT_MODEL_ROUTES: dup }))).toThrow(/twice/);
  });

  it('builds one legacy route from the single-route variables and ignores system prefix', () => {
    const cfg = loadConfig(
      env({ AIS_GATEWAY_URL: 'https://gw.example.com/app/', AIS_GATEWAY_TOKEN: 't', AGENT_MODEL: 'glm-5.3', AGENT_MODEL_STYLE: 'openai', AGENT_MODEL_AUTH_TYPE: 'api-key', AGENT_MODEL_HEADERS: '{"x-a":"{session}"}', AGENT_MODEL_SYSTEM_PREFIX: 'P' }),
    ).models;
    expect(cfg.routes).toEqual([{ id: 'gateway', style: 'openai', authType: 'api-key', baseUrl: 'https://gw.example.com/app', apiKey: 't', headers: { 'x-a': '{session}' }, maxTokens: 4096, timeoutMs: 120000 }]);
    expect(cfg.defaultModel).toBe('glm-5.3');
  });

  it('is not configured without a route or a default model', () => {
    expect(modelConfigured(loadModelRoutes(env({})))).toBe(false);
    expect(modelConfigured(loadModelRoutes(env({ AIS_GATEWAY_URL: 'https://gw.example.com', AIS_GATEWAY_TOKEN: 't' })))).toBe(false);
    expect(loadModelRoutes(env({})).skipped).toEqual([{ id: 'gateway', reason: 'AIS_GATEWAY_URL and AIS_GATEWAY_TOKEN are empty', blocked: false }]);
  });

  // The old flag was true for the first three, and then each run failed. The flag and a run must agree.
  it.each([
    ['grok/g', false],
    ['empty/m', false],
    ['grok/g,empty/m', false],
    ['', false],
    ['zai/m', true],
    ['grok/g,empty/m,zai/m', true],
    ['m', true],
    ['vendor/model-x', true],
  ])('with AGENT_MODEL "%s" the configured flag is %s, and a run agrees', async (model, usable) => {
    vi.stubGlobal('fetch', async () => json({ data: [{ id: 'vendor/model-x' }, { id: 'm' }] }));
    const config = loadModelRoutes(
      env({
        AGENT_MODEL: model,
        AGENT_MODEL_ROUTES: JSON.stringify([
          { id: 'grok', style: 'openai', authType: 'api-key', urlEnv: 'AIS_GATEWAY_N_URL', tokenEnv: 'AIS_GATEWAY_N_TOKEN' },
          { id: 'empty', style: 'openai', authType: 'api-key', urlEnv: 'AIS_GATEWAY_E_URL', tokenEnv: 'AIS_GATEWAY_E_TOKEN' },
          { id: 'zai', style: 'openai', authType: 'api-key', urlEnv: 'AIS_GATEWAY_N_URL', tokenEnv: 'AIS_GATEWAY_N_TOKEN' },
        ]),
        AIS_GATEWAY_N_URL: 'https://gw.example.com/n',
        AIS_GATEWAY_N_TOKEN: 't',
      }),
    );
    const catalogue = new ModelCatalogue(config);
    expect(modelConfigured(config)).toBe(usable);
    expect(catalogue.configured).toBe(usable);
    if (usable) expect((await catalogue.open()).name).toMatch(/^zai\//);
    else await expect(catalogue.open()).rejects.toThrow();
  });

  it('is not configured by a bare default that no allowlist holds', () => {
    const only = (model: string) => ({ routes: [route('zai', { models: ['a'] })], defaultModel: model, skipped: [] });
    expect(modelConfigured(only('a'))).toBe(true);
    expect(modelConfigured(only('b'))).toBe(false);
  });
});

describe('model catalogue', () => {
  const cfg = (routes: ModelRoute[], defaultModel = ''): ModelRoutesConfig => ({ routes, defaultModel, skipped: [] });

  it('parses the OpenAI and Anthropic list shapes without client_version query', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(url);
      if (url.includes('/oa/')) return json({ data: [{ id: 'a' }, { id: 'b' }] });
      return json({ data: [{ id: 'ali-x', display_name: 'Ali X' }] });
    });
    const c = new ModelCatalogue(cfg([route('oa/', { baseUrl: 'https://gw.example.com/oa' }), route('an', { style: 'anthropic', baseUrl: 'https://gw.example.com/an' })]));
    const list = await c.list();
    expect(list.map(e => `${e.route}:${e.model}:${e.name}`)).toEqual(['oa/:a:a', 'oa/:b:b', 'an:ali-x:Ali X']);
    expect(calls.every(u => !u.includes('client_version'))).toBe(true);
  });

  it('tries /v1/models after a 404, sends a user agent and the route headers', async () => {
    const seen: Array<{ url: string; headers: Record<string, string> }> = [];
    vi.stubGlobal('fetch', async (url: string, init: { headers: Record<string, string> }) => {
      seen.push({ url, headers: init.headers });
      return url.endsWith('/v1/models') ? json({ data: [{ id: 'k' }] }) : new Response('', { status: 404 });
    });
    const c = new ModelCatalogue(cfg([route('op', { headers: { 'x-opencode-session': '{session}' } })]));
    expect((await c.list()).map(e => e.id)).toEqual(['op/k']);
    expect(seen.map(s => s.url)).toEqual(['https://gw.example.com/op/models', 'https://gw.example.com/op/v1/models']);
    expect(seen[0].headers['user-agent']).toMatch(/^headlamp-agent\//);
    expect(seen[0].headers['x-opencode-session']).toBe('catalogue');
    expect(seen[0].headers.authorization).toBe('Bearer key-op');
  });

  it('caches the list, and falls back to the configured models when listing fails', async () => {
    let n = 0;
    vi.stubGlobal('fetch', async () => {
      n++;
      return json({ data: [{ id: 'a' }] });
    });
    const c = new ModelCatalogue(cfg([route('r')]));
    await c.list();
    await c.list();
    expect(n).toBe(1);
    vi.stubGlobal('fetch', async () => new Response('no', { status: 500 }));
    const f = new ModelCatalogue(cfg([route('r', { models: ['x', 'y'] })]));
    expect((await f.list()).map(e => e.id)).toEqual(['r/x', 'r/y']);
  });

  it('refreshes after the cache time', async () => {
    let n = 0;
    let t = 0;
    vi.stubGlobal('fetch', async () => (n++, json({ data: [{ id: 'a' }] })));
    const c = new ModelCatalogue(cfg([route('r')]), 1000, () => t);
    await c.list();
    t = 2000;
    await c.list();
    expect(n).toBe(2);
  });

  it('keeps only allowlisted ids from the gateway list', async () => {
    vi.stubGlobal('fetch', async () => json({ data: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] }));
    const c = new ModelCatalogue(cfg([route('r', { models: ['b', 'c', 'zz'] })]));
    expect((await c.list()).map(e => e.id)).toEqual(['r/b', 'r/c']);
  });

  it('lists exactly the models that a call may use', async () => {
    const served = ['glm-5.4', 'openai/gpt-oss-120b', 'claude-sonnet-5-6', 'kimi-k2', 'moonshotai/kimi-k3'];
    const usable = ['glm-5.4', 'openai/gpt-oss-120b', 'claude-sonnet-5-6'];
    vi.stubGlobal('fetch', async () => json({ data: served.map(id => ({ id })) }));
    const c = new ModelCatalogue(cfg([route('opencode')], 'opencode/glm-5.4'));
    expect((await c.list()).map(e => e.model)).toEqual(usable);
    // An id that the rule refuses is unknown, also when the gateway lists it.
    await expect(c.resolve('opencode/kimi-k2')).rejects.toBeInstanceOf(UnknownModelError);
    await expect(c.resolve('kimi-k2')).rejects.toBeInstanceOf(UnknownModelError);
    expect((await c.resolve('opencode/openai/gpt-oss-120b')).model).toBe('openai/gpt-oss-120b');
    for (const model of served) {
      const allowed = await new ModelClient(route('opencode'), model).complete({ system: 's', session: 'x', tools: [], messages: [{ role: 'user', text: 'hi' }] }).then(
        () => true,
        error => !(error instanceof BlockedRouteError),
      );
      expect(allowed, model).toBe(usable.includes(model));
    }
    // The list a route states itself follows the same rule, when the gateway cannot list.
    vi.stubGlobal('fetch', async () => new Response('no', { status: 500 }));
    expect((await new ModelCatalogue(cfg([route('zai', { models: ['a', 'b'] }), route('cc-pool', { authType: 'oauth', models: ['m'] })])).list()).map(e => e.id)).toEqual(['zai/a', 'zai/b']);
  });

  it('resolves the default, qualified ids, bare ids and rejects unknown ids', async () => {
    vi.stubGlobal('fetch', async (url: string) => json({ data: [{ id: url.includes('/one/') ? 'a' : 'b' }] }));
    const c = new ModelCatalogue(cfg([route('one'), route('two')], 'two/b'));
    expect(c.configured).toBe(true);
    expect(await c.resolve()).toMatchObject({ model: 'b', route: { id: 'two' } });
    expect(await c.resolve('one/a')).toMatchObject({ model: 'a', route: { id: 'one' } });
    expect(await c.resolve('b')).toMatchObject({ model: 'b', route: { id: 'two' } });
    const err = await c.resolve('one/zzz').catch(e => e);
    expect(err).toBeInstanceOf(UnknownModelError);
    expect(err.message).toContain('one/a, two/b');
    await expect(c.resolve('nope')).rejects.toThrow(/Unknown model/);
  });

  it('keeps the legacy route working with a bare default the gateway does not list', async () => {
    vi.stubGlobal('fetch', async () => new Response('x', { status: 500 }));
    const c = new ModelCatalogue(cfg([route('gateway')], 'glm-5.3'));
    expect(await c.resolve()).toMatchObject({ model: 'glm-5.3', route: { id: 'gateway' } });
    expect((await c.list()).map(e => e.id)).toEqual(['gateway/glm-5.3']);
    expect(new ModelClient(route('gateway'), 'glm-5.3').name).toBe('gateway/glm-5.3');
  });

  it('is not configured without routes or a default', () => {
    expect(new ModelCatalogue(cfg([], 'x')).configured).toBe(false);
    expect(new ModelCatalogue(cfg([route('r')], '')).configured).toBe(false);
  });
});

describe('ACP model picker', () => {
  const catalogue = () => new ModelCatalogue({ routes: [route('one', { models: ['a', 'b'] }), route('two', { models: ['c'] })], defaultModel: 'one/a', skipped: [] });
  const down = () => vi.stubGlobal('fetch', async () => new Response('x', { status: 500 }));

  it('offers one select option with a group per route', async () => {
    down();
    const options = await modelConfigOptions(catalogue(), 'one/a');
    expect(options).toEqual([
      {
        id: 'model',
        name: 'Model',
        category: 'model',
        type: 'select',
        currentValue: 'one/a',
        options: [
          { group: 'one', name: 'one', options: [{ value: 'one/a', name: 'a' }, { value: 'one/b', name: 'b' }] },
          { group: 'two', name: 'two', options: [{ value: 'two/c', name: 'c' }] },
        ],
      },
    ]);
    expect(await defaultModelId(catalogue())).toBe('one/a');
  });

  it('accepts a listed value and rejects an unknown one', async () => {
    down();
    expect(await pickModel(catalogue(), 'two/c')).toBe('two/c');
    await expect(pickModel(catalogue(), 'two/zzz')).rejects.toThrow(/Unknown model/);
    await expect(pickModel(catalogue(), 5)).rejects.toThrow(/string/);
  });

  it('does not wait for a slow gateway longer than the cap', async () => {
    vi.stubGlobal('fetch', () => new Promise(() => undefined));
    const c = new ModelCatalogue({ routes: [route('one', { models: ['a'] })], defaultModel: 'one/a', skipped: [] });
    const list = await c.list({ waitMs: 30 });
    expect(list.map(e => e.id)).toEqual(['one/a']);
  });
});

describe('model client', () => {
  const req = {
    system: 'SYS',
    session: 'sess-1',
    tools: [{ name: 'q', description: 'd', parameters: { type: 'object' } }],
    messages: [
      { role: 'user' as const, text: 'go' },
      { role: 'assistant' as const, text: 'thinking', toolCalls: [{ id: 'c1', name: 'q', args: { a: 1 } }] },
      { role: 'tool' as const, results: [{ id: 'c1', name: 'q', content: 'result', isError: false }] },
    ],
  };
  const capture = (response: () => Response) => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: any }> = [];
    vi.stubGlobal('fetch', async (url: string, init: { headers: Record<string, string>; body: string }) => {
      calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      return response();
    });
    return calls;
  };
  it('fails closed with zero HTTP calls for OAuth-backed routes, retired kimi, baseUrl bypasses, and spoofed headers', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const blockedRoutes: ModelRoute[] = [
      route('claude', { style: 'anthropic' }),
      route('pool-claude', { style: 'anthropic', baseUrl: 'https://gw.example.com/a' }),
      route('claude-account-a', { provider: 'claude', style: 'anthropic' }),
      route('codex'),
      route('grok'),
      route('kimi', { style: 'anthropic' }),
      route('gateway', { baseUrl: 'https://gw.example.com/team-claude/v1', style: 'anthropic' }),
      route('zai', { headers: { 'x-grok-client-version': '1.0.70' } }),
      route('zai', { headers: { 'user-agent': 'spoof/1.0' } }),
      route('zai', { headers: { 'x-client-version': '1.0' } }),
      route('zai', { headers: { 'anthropic-beta': 'oauth-2025-04-20' } }),
      route('zai', { headers: { 'x-app': 'cli' } }),
      route('zai', { headers: { originator: 'codex_cli_rs' } }),
      // Neutral names: only the credential type shows that these must not be called.
      route('cc-pool', { authType: 'oauth' }),
      route('cc-pool', { authType: undefined }),
      route('cc-pool', { authType: 'token' as ModelRoute['authType'] }),
    ];
    for (const r of blockedRoutes) {
      await expect(new ModelClient(r, 'm').complete(req)).rejects.toThrow(BlockedRouteError);
    }
    await expect(new ModelClient(route('neutral'), 'kimi-k2').complete(req)).rejects.toThrow(BlockedRouteError);
    const c = new ModelCatalogue({ routes: [route('claude', { style: 'anthropic', models: ['m'] })], defaultModel: 'claude/m', skipped: [] });
    expect(await c.list()).toEqual([]);
    expect(await c.list({ waitMs: 20 })).toEqual([]);
    expect(c.defaultOrder).toEqual([]);
    expect(c.currentDefault()).toBe('');
    const mixed = new ModelCatalogue({
      routes: [route('claude', { style: 'anthropic', models: ['m'] }), route('zai', { models: ['z'] })],
      defaultModel: 'claude/m',
      defaultOrder: ['claude/m', 'zai/z'],
      skipped: [],
    });
    expect(mixed.defaultOrder).toEqual(['zai/z']);
    expect(mixed.currentDefault()).toBe('zai/z');
    expect((await mixed.open()).name).toBe('zai/z');
    expect(mixed.isPinned(undefined, 'zai/z')).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('describes stream failure events wherever the upstream puts the error fields', () => {
    expect(describeStreamFailure({ type: 'error', error: { type: 'server_error', code: 'internal', message: 'overloaded' } })).toBe(
      'Model stream failed: error (internal): overloaded',
    );
    expect(describeStreamFailure({ type: 'response.failed', response: { status: 'failed', error: { code: 'rate_limit_exceeded', message: 'slow down' } } })).toBe(
      'Model stream failed: response.failed (rate_limit_exceeded): slow down',
    );
    expect(describeStreamFailure({ type: 'error', status: 502, code: 'bad_gateway', message: 'upstream closed' })).toBe(
      'Model stream failed: error 502 (bad_gateway): upstream closed',
    );
    const raw = describeStreamFailure({ type: 'response.failed', response: { id: 'resp_1', status: 'failed', error: null } });
    expect(raw).toContain('response.failed');
    expect(raw).toContain('"status":"failed"');
    expect(raw).not.toContain('unknown error');
  });

  it('sends Chat Completions and Messages requests cleanly without system prefixes', async () => {
    const oa = capture(() => json({ choices: [{ message: { content: 'ok', tool_calls: [{ id: 't', function: { name: 'q', arguments: '{}' } }] }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 3, completion_tokens: 2 } }));
    const a = await new ModelClient(route('oa'), 'glm').complete(req);
    expect(oa[0].url).toBe('https://gw.example.com/oa/chat/completions');
    expect(oa[0].body).toMatchObject({ model: 'glm', max_tokens: 100 });
    expect(oa[0].body.messages[0]).toEqual({ role: 'system', content: 'SYS' });
    expect(a).toMatchObject({ text: 'ok', toolCalls: [{ id: 't', name: 'q' }], usage: { input: 3, output: 2 } });
    vi.unstubAllGlobals();
    const an = capture(() => json({ content: [{ type: 'text', text: 'yo' }], stop_reason: 'end_turn', usage: { input_tokens: 5, output_tokens: 1 } }));
    const b = await new ModelClient(route('an', { style: 'anthropic' }), 'ali-x').complete(req);
    expect(an[0].url).toBe('https://gw.example.com/an/v1/messages');
    expect(an[0].headers['x-api-key']).toBe('key-an');
    expect(an[0].body.system).toBe('SYS');
    expect(b).toMatchObject({ text: 'yo', usage: { input: 5, output: 1 } });
  });

  describe('forced tool', () => {

    const two = [
      { name: 'q', description: 'd', parameters: { type: 'object' } },
      { name: 'other', description: 'o', parameters: { type: 'object' } },
    ];
    const refuse = '{"type":"error","error":{"message":"tool_choice: type \\"tool\\" is not supported for this model."}}';
    const ok = () => json({ content: [{ type: 'tool_use', id: 'u', name: 'q', input: {} }], usage: {} });

    it('sends only the forced tool with the forced choice', async () => {
      const calls = capture(ok);
      await new ModelClient(route('f1', { style: 'anthropic' }), 'm').complete({ ...req, tools: two, forceTool: 'q' });
      expect(calls[0].body.tools.map((t: any) => t.name)).toEqual(['q']);
      expect(calls[0].body.tool_choice).toEqual({ type: 'tool', name: 'q' });
    });

    it('retries once without tool_choice on a 400 about it, names the tool, and remembers the pair', async () => {
      let n = 0;
      const calls = capture(() => (n++ === 0 ? new Response(refuse, { status: 400 }) : ok()));
      const client = new ModelClient(route('f2', { style: 'anthropic' }), 'm');
      const out = await client.complete({ ...req, tools: two, forceTool: 'q' });
      expect(out.toolCalls[0].name).toBe('q');
      expect(calls).toHaveLength(2);
      expect(calls[0].body.tool_choice).toBeDefined();
      expect(calls[1].body).not.toHaveProperty('tool_choice');
      expect(calls[1].body.tools.map((t: any) => t.name)).toEqual(['q']);
      expect(calls[1].body.system).toContain('You must call the q tool now.');
      await client.complete({ ...req, tools: two, forceTool: 'q' });
      expect(calls).toHaveLength(3);
      expect(calls[2].body).not.toHaveProperty('tool_choice');
      expect(calls[2].body.system).toContain('You must call the q tool now.');
      // Another model on the same route is not affected.
      await new ModelClient(route('f2', { style: 'anthropic' }), 'other-model').complete({ ...req, tools: two, forceTool: 'q' });
      expect(calls[3].body.tool_choice).toBeDefined();
    });

    it('does not retry other 400 answers', async () => {
      const calls = capture(() => new Response('{"error":"bad schema"}', { status: 400 }));
      await expect(new ModelClient(route('f3', { style: 'anthropic' }), 'm').complete({ ...req, forceTool: 'q' })).rejects.toThrow(/400/);
      expect(calls).toHaveLength(1);
    });

    it('works the same for the openai style', async () => {
      let n = 0;
      const oa = capture(() => (n++ === 0 ? new Response('tool_choice not supported', { status: 400 }) : json({ choices: [{ message: { content: 'x' } }] })));
      await new ModelClient(route('f4'), 'm').complete({ ...req, forceTool: 'q' });
      expect(oa[0].body.tool_choice).toBeDefined();
      expect(oa[1].body).not.toHaveProperty('tool_choice');
      expect(oa[1].body.messages[0].content).toContain('You must call the q tool now.');
    });
  });

  describe('a saved trace with an empty assistant message', () => {
    // An old trace, or a reply of only dropped tool calls, can hold an assistant message with no text and no tool call.
    // Every provider refuses it (`content: []`, `content: null`), so no converter sends it.
    const messages: any[] = [
      { role: 'user', text: 'first' },
      { role: 'assistant', text: '', toolCalls: [] },
      { role: 'user', text: 'second' },
    ];

    it('anthropic: leaves it out, so no message has empty content', async () => {
      const calls = capture(() => json({ content: [{ type: 'text', text: 'ok' }], usage: {} }));
      await new ModelClient(route('e1', { style: 'anthropic' }), 'm').complete({ ...req, messages });
      expect(calls[0].body.messages.every((m: any) => m.content.length > 0)).toBe(true);
      expect(calls[0].body.messages.filter((m: any) => m.role === 'assistant')).toHaveLength(0);
    });

    it('openai: leaves it out, so no assistant message has null content and no tool calls', async () => {
      const calls = capture(() => json({ choices: [{ message: { content: 'ok' } }] }));
      await new ModelClient(route('e2'), 'm').complete({ ...req, messages });
      expect(calls[0].body.messages.filter((m: any) => m.role === 'assistant')).toHaveLength(0);
    });

    it('keeps an assistant message that has only tool calls', async () => {
      const calls = capture(() => json({ choices: [{ message: { content: 'ok' } }] }));
      const withCalls: any[] = [
        { role: 'user', text: 'go' },
        { role: 'assistant', text: '', toolCalls: [{ id: 'c1', name: 'q', args: {} }] },
        { role: 'tool', results: [{ id: 'c1', name: 'q', content: '{}', isError: false }] },
      ];
      await new ModelClient(route('e4'), 'm').complete({ ...req, messages: withCalls });
      expect(calls[0].body.messages.filter((m: any) => m.role === 'assistant')).toHaveLength(1);
    });
  });

  describe('no tool in the last call (noTools)', () => {
    // The history holds tool calls and results, so the tool list must stay in the request: an endpoint refuses a history with tool blocks and no tools.
    const hasToolBlocks = (body: any) => JSON.stringify(body).match(/tool_use|tool_calls|function_call/) !== null;

    it('anthropic: keeps the tools and says tool_choice none', async () => {
      const calls = capture(() => json({ content: [{ type: 'text', text: 'done' }], usage: {} }));
      const out = await new ModelClient(route('n1', { style: 'anthropic' }), 'm').complete({ ...req, noTools: true });
      expect(out.text).toBe('done');
      expect(hasToolBlocks(calls[0].body.messages)).toBe(true);
      expect(calls[0].body.tools.map((t: any) => t.name)).toEqual(['q']);
      expect(calls[0].body.tool_choice).toEqual({ type: 'none' });
    });

    it('openai: keeps the tools and says tool_choice none', async () => {
      const calls = capture(() => json({ choices: [{ message: { content: 'done' } }] }));
      await new ModelClient(route('n2'), 'm').complete({ ...req, noTools: true });
      expect(hasToolBlocks(calls[0].body.messages)).toBe(true);
      expect(calls[0].body.tools).toHaveLength(1);
      expect(calls[0].body.tool_choice).toBe('none');
    });

    it('sends no tool_choice when the request has no tools at all, and names the rule in the prompt', async () => {
      const calls = capture(() => json({ choices: [{ message: { content: 'done' } }] }));
      await new ModelClient(route('n4'), 'm').complete({ ...req, tools: [], messages: [{ role: 'user', text: 'go' }], noTools: true });
      expect(calls[0].body).not.toHaveProperty('tool_choice');
      expect(calls[0].body.messages[0].content).toContain('Do not call a tool now.');
    });

    it('retries once with the rule in the prompt when the endpoint refuses tool_choice none, keeps the tools, and remembers the pair', async () => {
      let n = 0;
      const calls = capture(() => (n++ === 0 ? new Response('{"error":{"message":"tool_choice none is not supported"}}', { status: 400 }) : json({ choices: [{ message: { content: 'done' } }] })));
      const client = new ModelClient(route('n5'), 'm');
      await client.complete({ ...req, noTools: true });
      expect(calls).toHaveLength(2);
      expect(calls[0].body.tool_choice).toBe('none');
      expect(calls[1].body).not.toHaveProperty('tool_choice');
      expect(calls[1].body.tools).toHaveLength(1);
      expect(calls[1].body.messages[0].content).toContain('Do not call a tool now.');
      await client.complete({ ...req, noTools: true });
      expect(calls).toHaveLength(3);
      expect(calls[2].body).not.toHaveProperty('tool_choice');
    });
  });

  describe('retry waits', () => {
    afterEach(() => vi.useRealTimers());

    it.each([
      ['an error status', () => new Response('busy', { status: 503 }), 2000 + 4000, 'answered 503'],
      ['a Retry-After header', () => new Response('busy', { status: 503, headers: { 'retry-after': '5' } }), 5000 + 5000, 'answered 503'],
      ['a network error', () => Promise.reject(new TypeError('fetch failed')), 1500 + 3000, 'fetch failed'],
    ])('waits between the three tries and not after the last one: %s', async (_name, answer, waits, message) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const calls = vi.fn(answer);
      vi.stubGlobal('fetch', calls);
      let failure: Error | undefined;
      void new ModelClient(route('a1'), 'm').complete(req).catch(error => (failure = error));
      await vi.advanceTimersByTimeAsync(waits - 1);
      expect(calls).toHaveBeenCalledTimes(2);
      expect(failure).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(calls).toHaveBeenCalledTimes(3);
      expect(String(failure)).toContain(message);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('abort', () => {
    it('stops a retry wait when the signal aborts, at once', async () => {
      capture(() => new Response('busy', { status: 503 }));
      const controller = new AbortController();
      const started = Date.now();
      const call = new ModelClient(route('a1'), 'm').complete({ ...req, signal: controller.signal });
      setTimeout(() => controller.abort(), 50);
      await expect(call).rejects.toThrow('cancelled');
      // The first wait is 2 seconds: an abort at 50 ms must not wait for it.
      expect(Date.now() - started).toBeLessThan(1000);
    });
  });
});

describe('identities of a provider', () => {
  const two = (): ModelRoutesConfig => ({
    routes: [
      route('ali', { provider: 'ali', identity: 'Pool', models: ['qwen-max'], contextWindow: 200000, pricing: { input: 3, output: 15 } }),
      route('ali-account-a', { provider: 'ali', identity: 'Account A', models: ['qwen-max'] }),
      route('zai', { models: ['g'] }),
    ],
    defaultModel: 'zai/g',
    skipped: [],
  });

  it('reads provider, identity, context window and pricing from a route, and refuses bad values', () => {
    const file = JSON.stringify([
      { id: 'ali-a', style: 'anthropic', authType: 'api-key', urlEnv: 'AIS_GATEWAY_A_URL', tokenEnv: 'AIS_GATEWAY_A_TOKEN', provider: 'ali', identity: 'Account A', contextWindow: 200000, pricing: { input: 3, output: 15 } },
    ]);
    const base = { AGENT_MODEL_ROUTES: file, AGENT_MODEL: 'ali-a/m', AIS_GATEWAY_A_URL: 'https://gw.example.com/a', AIS_GATEWAY_A_TOKEN: 't' };
    expect(loadModelRoutes(env(base)).routes[0]).toMatchObject({ provider: 'ali', identity: 'Account A', contextWindow: 200000, pricing: { input: 3, output: 15 } });
    const bad = JSON.stringify([{ id: 'x', style: 'openai', authType: 'api-key', urlEnv: 'AIS_GATEWAY_A_URL', tokenEnv: 'AIS_GATEWAY_A_TOKEN', provider: 'not valid!' }]);
    expect(() => loadModelRoutes(env({ ...base, AGENT_MODEL_ROUTES: bad, AGENT_MODEL: 'x/m' }))).toThrow(/provider must be a short text/);
  });

  it('lists each model with its provider, its identity and its context window', async () => {
    vi.stubGlobal('fetch', async () => json({ data: [{ id: 'qwen-max', context_window: 123000 }] }));
    const entries = await new ModelCatalogue(two()).list();
    expect(entries.find(e => e.id === 'ali/qwen-max')).toMatchObject({ provider: 'ali', identity: 'Pool', contextWindow: 123000 });
    expect(entries.find(e => e.id === 'ali-account-a/qwen-max')).toMatchObject({ provider: 'ali', identity: 'Account A' });
    expect(entries.find(e => e.id === 'zai/g')).toMatchObject({ provider: 'zai', identity: 'Pool' });
  });

  it('reads the context size from the fields the gateways use', () => {
    const sizes = parseModelList({ data: [{ id: 'a', context_window: 1 }, { id: 'b', max_input_tokens: 2 }, { id: 'c', context_length: 3 }, { id: 'd' }] }).map(m => m.contextWindow);
    expect(sizes).toEqual([1, 2, 3, undefined]);
  });

  it('gives a bare model the prefix of the identity, keeps a matching id, and refuses a mismatch or an unknown identity', () => {
    const c = new ModelCatalogue(two());
    expect(c.withIdentity('qwen-max', 'ali-account-a')).toBe('ali-account-a/qwen-max');
    expect(c.withIdentity('ali-account-a/qwen-max', 'ali-account-a')).toBe('ali-account-a/qwen-max');
    expect(c.withIdentity('ali/qwen-max', undefined)).toBe('ali/qwen-max');
    expect(() => c.withIdentity('ali/qwen-max', 'ali-account-a')).toThrow(UnknownIdentityError);
    expect(() => c.withIdentity('qwen-max', 'nope')).toThrow(/Unknown identity "nope"/);
    expect(() => c.withIdentity(undefined, 'zai')).toThrow(/needs a model/);
  });

  it('knows the context window and the price of a model of a route', () => {
    const c = new ModelCatalogue(two());
    expect(c.contextWindow('ali/qwen-max')).toBe(200000);
    expect(c.pricing('ali/qwen-max')).toEqual({ input: 3, output: 15 });
    expect(c.labels('ali-account-a/qwen-max')).toEqual({ provider: 'ali', identity: 'Account A' });
    expect(c.contextWindow('zai/g')).toBeUndefined();
  });
});

describe('run time limit', () => {
  it('replaces the tool budget: the old variable is accepted and ignored', () => {
    const cfg = loadConfig({ AGENT_TOOL_BUDGET: '3' } as NodeJS.ProcessEnv);
    expect(cfg.diagnosis).not.toHaveProperty('toolBudget');
    expect(cfg.diagnosis.runTimeoutMs).toBe(15 * 60_000);
    expect(loadConfig({ AGENT_RUN_TIMEOUT_MS: '120000' } as NodeJS.ProcessEnv).diagnosis.runTimeoutMs).toBe(120000);
  });

  it('gives a diagnosis a shorter limit than a chat turn, and a soft cap on model calls, both from the environment', () => {
    const cfg = loadConfig({} as NodeJS.ProcessEnv);
    expect(cfg.diagnosis.diagnosisTimeoutMs).toBe(8 * 60_000);
    expect(cfg.diagnosis.maxModelCalls).toBe(60);
    const set = loadConfig({ AGENT_DIAGNOSIS_TIMEOUT_MS: '90000', AGENT_MAX_MODEL_CALLS: '12' } as NodeJS.ProcessEnv);
    expect(set.diagnosis.diagnosisTimeoutMs).toBe(90000);
    expect(set.diagnosis.maxModelCalls).toBe(12);
    // A cap below two would end every run on its first call.
    expect(loadConfig({ AGENT_MAX_MODEL_CALLS: '1' } as NodeJS.ProcessEnv).diagnosis.maxModelCalls).toBe(2);
  });
});
