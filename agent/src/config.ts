import { readFileSync } from 'node:fs';

/** Everything the service reads from the environment. Nothing is provider-specific. */
export interface Config {
  port: number;
  host: string;
  /** Kubernetes API base URL. Empty means in-cluster (service account token and CA). */
  kubeApi: string;
  kubeTokenFile: string;
  kubeCaFile: string;
  /** Prometheus-compatible query endpoint (VictoriaMetrics single or vmselect). */
  metricsUrl: string;
  /** vmalert HTTP API, for rules and active alerts. Empty disables those tools. */
  vmalertUrl: string;
  /** The agent-resource state endpoint, for the agent-resource panel. */
  agentResourceUrl: string;
  /** The old state endpoint, tried when agentResourceUrl fails. Empty when the URL was set by an environment variable. */
  agentResourceFallbackUrl: string;
  /** The registry catalogue backend (`/api/repositories`), for the registry and VM images panels. */
  registryCatalogueUrl: string;
  /** JSON file with per-provider settings (`{"<provider>": {...}}`). */
  providerConfigFile: string;
  /** Browser origins allowed to call /mcp. Requests without an Origin header are always allowed. */
  allowedOrigins: string[];
  /** Where chats and launches are kept across container restarts (and the old diagnosis files are imported from). Empty keeps them in memory only. */
  dataDir: string;
  /** PostgreSQL connection URI for the diagnosis history. Empty keeps diagnoses in memory only (tests, local runs). */
  databaseUrl: string;
  /** Chat turns that may run at once across all chats. */
  maxChatTurns: number;
  /** Launches that may be open (pending or active) at once. Finished launches are never dropped. */
  maxLaunches: number;
  /** Seconds between two reconcile runs (open diagnoses against vmalert). */
  reconcileSeconds: number;
  models: ModelRoutesConfig;
  diagnosis: DiagnosisConfig;
  /** Authentication of the MCP endpoint (docs/mcp-contract.md section 4). */
  mcp: McpConfig;
  launch: LaunchConfig;
  work: WorkEnv;
  push: PushConfig;
  acp: AcpConfig;
}

/** The "work in flight" panel. Sources come from the environment, never from the code. */
export interface WorkEnv {
  /** In-cluster URLs of the JSON lists of agent threads, one for each node (WORK_THREADS_URL, comma separated). Empty: no data. */
  threadsUrls: string[];
  /** In-cluster URLs of AIS Console endpoints (`/api/processes` or `/api/widgets/agents`, WORK_GATEWAY_URL, comma separated). Empty: T3 threads only. */
  gatewayUrls: string[];
  /** Optional in-cluster base URL of the project icons service (`PROJECT_ICONS_URL`). Empty disables repo icon proxying. */
  projectIconsUrl: string;
  cacheSeconds: number;
}

export interface AcpConfig {
  /** ACP sessions that may be open at once on the /acp endpoint (AGENT_ACP_MAX_SESSIONS). 0 turns the endpoint off. */
  maxSessions: number;
  /** JSON file with the scoped bearer tokens, mounted from a Secret (AGENT_API_TOKENS_FILE). Without it every /acp request fails with 401. */
  tokensFile: string;
  /** How long a drain waits for the prompts in flight (AGENT_ACP_DRAIN_TIMEOUT_MS) before it aborts them. Keep it under the pod grace period. */
  drainTimeoutMs: number;
}

/** `tokensFile` is AGENT_API_TOKENS_FILE (auth/scopes.ts). `auth` optional lets callers without a token read the registry tools only. */
export interface McpConfig {
  tokensFile: string;
  auth: 'optional' | 'required';
  privateHttps?: { port: number; certFile: string; keyFile: string; tokensFile: string };
}

/** Web Push to browsers and installed apps. Without both keys push is off. The agent has its own key pair, not the one of the Alerting plugin. */
export interface PushConfig {
  publicKey: string;
  privateKey: string;
  /** VAPID contact: a `mailto:` or `https:` URL. */
  subject: string;
  /** Extra exact push-service host names. Empty in production. */
  extraHosts: string[];
  /** Pushes one device may get in ten minutes. */
  maxPer10Min: number;
}

/** Launching T3 Code agents from the incident agent. Every value comes from the environment or the settings file. */
export interface LaunchConfig {
  /** Base URL of the T3 server. Empty disables launching. */
  t3Url: string;
  /** File that holds the bearer token. It is read on each use, so a rotated token needs no restart. */
  t3TokenFile: string;
  settingsFile: string;
  /** Approvals per hour across all launches. More get a 429. */
  maxApprovalsPerHour: number;
  settings: LaunchSettings;
  /** Why the settings file could not be used (missing, not JSON). Shown as the reason when launching is off. */
  settingsError?: string;
}

export interface LaunchProject {
  projectId: string;
  title: string;
}

export interface LaunchSettings {
  /** T3 projects by key. The key `default` is used when a request names none. */
  projects: Record<string, LaunchProject>;
  model: { instanceId: string; model: string; options?: Array<{ id: string; value: string | number | boolean }> };
  /** Text put at the top of every brief. */
  briefPreamble: string;
  /** Launches that may be active at once. */
  maxRunning: number;
  /** Link to a thread in the T3 web app, with `{threadId}` in place of the id. */
  threadUrlTemplate: string;
}

export type ModelStyle = 'anthropic' | 'openai';

/** The credential behind a route. Raw HTTP is only for a real API key. A subscription login (`oauth`) needs the SDK of its provider. */
export type AuthType = 'api-key' | 'oauth';

/**
 * Providers that are reached with a subscription login only. A route with one of these names is refused whatever its
 * `authType` says. `anthropic` and `openai` are not here: they also name an API style and an API with paid keys.
 * Future support for OAuth-backed providers will migrate onto `@ergondev/agent-gateway`
 * (or official provider SDKs such as `@anthropic-ai/claude-agent-sdk` and `@openai/codex-sdk`).
 */
const OAUTH_PROVIDER_PREFIXES = ['claude', 'codex', 'grok', 'xai', 'chatgpt'];
/** Retired providers removed across all projects. */
const RETIRED_PROVIDER_PREFIXES = ['kimi', 'moonshot'];
/** Matches x.ai / x-ai / x_ai host, path, or env tokens (e.g. https://api.x.ai/v1, x-ai, AIS_GATEWAY_X_AI_URL). */
const X_AI_PATTERN = /(?:^|[^a-z0-9])x[._-]ai(?:[^a-z0-9]|$)/;
/** Headers used to spoof upstream CLI or client identities are never permitted. */
const BLOCKED_SPOOF_HEADERS = new Set([
  'user-agent',
  'client-version',
  'x-client-version',
  'x-grok-client-version',
  'anthropic-beta',
  'openai-beta',
  'x-app',
  'originator',
  'chatgpt-account-id',
  'x-xai-token-auth',
  'x-claude-code-session-id',
]);

function splitTokens(value: string | undefined): string[] {
  if (!value) return [];
  return value.trim().toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function namedProvider(value: string | undefined, prefixes: string[]): string | undefined {
  const tokens = splitTokens(value);
  return prefixes.find(prefix => tokens.some(token => token.startsWith(prefix)));
}

/** Why a model may not be used on any route, from its name alone. The name of a model does not say how its route signs in. */
export function blockedModelName(model: string): string | undefined {
  const retired = namedProvider(model, RETIRED_PROVIDER_PREFIXES);
  return retired && `Provider "${retired}" is retired and removed`;
}

/** Why a route may not have this text in its id, its provider, its variable names or its URL. */
function blockedProviderText(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const oauth = X_AI_PATTERN.test(value.trim().toLowerCase()) ? 'x.ai' : namedProvider(value, OAUTH_PROVIDER_PREFIXES);
  if (oauth) return `OAuth-backed provider "${oauth}" is blocked from raw HTTP calls (pending migration to @ergondev/agent-gateway)`;
  return blockedModelName(value);
}

function blockedUrlReason(baseUrl: string | undefined): string | undefined {
  if (!baseUrl || !baseUrl.trim()) return undefined;
  try {
    const parsed = new URL(baseUrl);
    for (const part of [parsed.hostname, parsed.pathname, safeDecode(parsed.pathname), parsed.search, safeDecode(parsed.search)]) {
      const reason = blockedProviderText(part);
      if (reason) return reason;
    }
    return undefined;
  } catch {
    return blockedProviderText(baseUrl) ?? blockedProviderText(safeDecode(baseUrl));
  }
}

/** Headers used to spoof upstream CLI or client identities are never permitted. */
export function isBlockedSpoofHeader(name: string): boolean {
  const lower = name.trim().toLowerCase();
  return (
    BLOCKED_SPOOF_HEADERS.has(lower) ||
    lower.startsWith('x-stainless-') ||
    /^x-[a-z0-9-]+-client-version$/.test(lower)
  );
}

/**
 * Why a route must not be called over raw HTTP, or undefined when it may be. It fails closed: only a route that says
 * `authType: "api-key"` passes. A name cannot show that, because an OAuth pool can have any name. The name of an OAuth-only or
 * a retired provider, the Responses style and a spoofed client header are refused with an API key too.
 */
export function blockedRouteReason(route: {
  id: string;
  authType?: string;
  provider?: string;
  baseUrl?: string;
  style?: string;
  headers?: Record<string, string>;
  urlEnv?: string;
  tokenEnv?: string;
  models?: string[];
}): string | undefined {
  for (const candidate of [route.provider, route.id, route.urlEnv, route.tokenEnv]) {
    const reason = blockedProviderText(candidate);
    if (reason) return reason;
  }
  const urlReason = blockedUrlReason(route.baseUrl);
  if (urlReason) return urlReason;
  for (const model of route.models ?? []) {
    const reason = blockedModelName(model);
    if (reason) return reason;
  }
  if (route.style?.trim().toLowerCase() === 'responses') {
    return 'Raw HTTP Responses API routes are blocked (pending migration to @ergondev/agent-gateway)';
  }
  for (const name of Object.keys(route.headers ?? {})) {
    if (isBlockedSpoofHeader(name)) return `Blocked spoofed client header "${name}"`;
  }
  if (route.authType === 'api-key') return undefined;
  if (route.authType === 'oauth') return 'authType "oauth" is blocked from raw HTTP calls (pending migration to @ergondev/agent-gateway)';
  return `authType ${route.authType ? `"${route.authType}" is not known` : 'is missing'}. Set "api-key" only for a route with a real API key (AGENT_MODEL_AUTH_TYPE for the single route)`;
}

/** The rule for one model of a route. The catalogue, the default models and the call itself all use it. */
export function blockedModelReason(route: Parameters<typeof blockedRouteReason>[0], model: string): string | undefined {
  return blockedRouteReason(route) ?? blockedModelName(model);
}

/** One AIS Gateway app. A gateway app serves one provider, so each provider is one route. */
export interface ModelRoute {
  id: string;
  /** `anthropic` (Messages) or `openai` (Chat Completions). */
  style: ModelStyle;
  /** Only `api-key` is loaded and called. See `blockedRouteReason`. */
  authType: AuthType;
  baseUrl: string;
  apiKey: string;
  /** Extra headers; `{session}` in a value is replaced by a stable id per diagnosis. */
  headers: Record<string, string>;
  /** Allowlist of model ids. Also the list used when the gateway cannot list models. */
  models?: string[];
  /**
   * The provider the route belongs to (`zai`, `opencode`, ...). A gateway app serves one provider, and one provider may have
   * several apps: the pool app and apps pinned to one account. Routes with the same provider are the identities of that provider.
   * Absent means the route id.
   */
  provider?: string;
  /** The size of the context window in tokens, for models of this route whose gateway list does not state it. */
  contextWindow?: number;
  /** Price per million tokens in US dollars, for the cost line under an answer. Absent means no cost is shown. */
  pricing?: { input: number; output: number };
  /** The name of the identity this route uses, for the picker: `Pool`, or the account of a pinned app. Absent means `Pool`. */
  identity?: string;
  maxTokens: number;
  timeoutMs: number;
}

/** A configured route that was not loaded, and why. */
export interface SkippedRoute {
  id: string;
  reason: string;
  /** True when a rule refuses the route. False when only its URL or its token is empty. */
  blocked: boolean;
}

export interface ModelRoutesConfig {
  routes: ModelRoute[];
  /** Model id used when a run names none: `<route>/<model>` or a bare model id. The first entry of `defaultOrder`. */
  defaultModel: string;
  /**
   * The ordered default models, from AGENT_MODEL (one id, or a comma-separated list). A run with no explicit
   * model tries them in order and moves to the next only on a usage failure. Absent means just `defaultModel`.
   */
  defaultOrder?: string[];
  /** Routes left out: a rule blocks them, or their URL or token variable is empty. The log names each one at the start. */
  skipped: SkippedRoute[];
}

/** The wall-clock limit of one run when AGENT_RUN_TIMEOUT_MS is not set. */
export const DEFAULT_RUN_TIMEOUT_MS = 15 * 60_000;

/** The wall-clock limit of one webhook diagnosis when AGENT_DIAGNOSIS_TIMEOUT_MS is not set. Diagnoses run one after another, so it is shorter than a chat turn. */
export const DEFAULT_DIAGNOSIS_TIMEOUT_MS = 8 * 60_000;

/** The most model calls in one run when AGENT_MAX_MODEL_CALLS is not set. */
export const DEFAULT_MAX_MODEL_CALLS = 60;

/** A time limit as words: `15 minutes`, or `3 seconds` for a short limit. */
export function formatLimit(ms: number): string {
  if (ms >= 60_000) {
    const m = Math.round(ms / 60_000);
    return `${m} ${m === 1 ? 'minute' : 'minutes'}`;
  }
  const sec = Math.max(1, Math.round(ms / 1000));
  return `${sec} ${sec === 1 ? 'second' : 'seconds'}`;
}

export interface DiagnosisConfig {
  /**
   * The wall-clock limit of one diagnosis or one chat turn, in milliseconds. There is no cap on tool calls: a run ends when the
   * model answers, when the context is full, when a person stops it, or at this limit (AGENT_RUN_TIMEOUT_MS, default 15 minutes).
   * AGENT_TOOL_BUDGET of older releases is accepted and ignored.
   */
  runTimeoutMs: number;
  /** The wall-clock limit of one diagnosis that the webhook, a rerun or a resume starts (AGENT_DIAGNOSIS_TIMEOUT_MS, default 8 minutes). */
  diagnosisTimeoutMs: number;
  /**
   * A soft cap on the model calls of one run (AGENT_MAX_MODEL_CALLS, default 60). Tool calls have no cap, but each round is a model call
   * that costs tokens. The last call of a run that reaches the cap must submit or answer.
   */
  maxModelCalls: number;
  /** Alert severities that start a diagnosis from the webhook. */
  severities: string[];
  /** Upper bound on webhook-started diagnoses per hour (protects the model quota). */
  maxPerHour: number;
  /** Re-runs a person started by hand that may be queued or running at one time. They do not count against `maxPerHour`. */
  maxConcurrentReruns: number;
  /** Alerts with these alertnames are never diagnosed. */
  ignoreAlerts: string[];
}

function list(value: string | undefined, fallback: string[]): string[] {
  if (value === undefined || value.trim() === '') return fallback;
  return value
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
}

/** A whole number from the environment. Text that is no number, and a number below `min`, give the fallback. */
function int(value: string | undefined, fallback: number, min = 1): number {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) && n >= min ? n : fallback;
}

const GATEWAY_ENV = /^AIS_GATEWAY_[A-Z0-9_]*(URL|TOKEN)$/;
const STYLES: ModelStyle[] = ['anthropic', 'openai'];

function style(value: unknown, where: string): ModelStyle {
  const v = String(value ?? 'openai').trim().toLowerCase();
  if (!STYLES.includes(v as ModelStyle)) throw new Error(`${where}: style must be anthropic or openai, not ${v}`);
  return v as ModelStyle;
}

function headerMap(value: unknown, where: string): Record<string, string> {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error(`${where}: headers must be a JSON object`);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) {
    if (isBlockedSpoofHeader(k)) throw new Error(`${where}: spoofed client header "${k}" is not allowed`);
    out[k] = String(v);
  }
  return out;
}

/** A short display text. `pattern` limits the characters when set. */
function label(value: unknown, field: string, where: string, pattern?: RegExp): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 60 || (pattern && !pattern.test(value))) {
    throw new Error(`${where}: ${field} must be a short text${pattern ? ' of letters, digits, dot, dash or underscore' : ''}`);
  }
  return value.trim();
}

function gatewayEnv(name: unknown, field: string, where: string): string {
  if (typeof name !== 'string' || !GATEWAY_ENV.test(name)) throw new Error(`${where}: ${field} must name an environment variable matching ${GATEWAY_ENV.source}. Models are reached only through the AIS Gateway.`);
  return name;
}

/**
 * Checks an ordered default list. A single id keeps its old meaning, so a bare model id still works.
 * With two or more entries each must be `<route>/<model>` and name a route of the routes file. A route with
 * no credentials is allowed: the run skips it at run time. A repeated entry or an unknown route throws.
 */
function checkDefaultOrder(order: string[], routeIds: Set<string>): void {
  if (order.length < 2) return;
  const seen = new Set<string>();
  for (const entry of order) {
    const slash = entry.indexOf('/');
    if (slash <= 0 || slash === entry.length - 1) throw new Error(`AGENT_MODEL: "${entry}" must be <route>/<model> when more than one model is listed`);
    const route = entry.slice(0, slash);
    if (!routeIds.has(route)) throw new Error(`AGENT_MODEL: unknown route "${route}" in "${entry}". Known routes: ${[...routeIds].join(', ') || 'none'}`);
    if (seen.has(entry)) throw new Error(`AGENT_MODEL: "${entry}" is listed twice`);
    seen.add(entry);
  }
}

/** Why a route has no credentials, or undefined when it has them. */
function missingCredentials(urlEnv: string, url: string, tokenEnv: string, token: string): string | undefined {
  const empty = [...(url ? [] : [urlEnv]), ...(token ? [] : [tokenEnv])];
  return empty.length ? `${empty.join(' and ')} ${empty.length > 1 ? 'are' : 'is'} empty` : undefined;
}

/** Reads the routes from AGENT_MODEL_ROUTES_FILE or AGENT_MODEL_ROUTES, else builds the single legacy route. */
export function loadModelRoutes(env: NodeJS.ProcessEnv): ModelRoutesConfig {
  const defaultOrder = list(env.AGENT_MODEL, []);
  const defaultModel = defaultOrder[0] ?? '';
  const maxTokens = int(env.AGENT_MODEL_MAX_TOKENS, 4096);
  const timeoutMs = int(env.AGENT_MODEL_TIMEOUT_MS, 120_000);
  let raw: string | undefined;
  if (env.AGENT_MODEL_ROUTES_FILE) raw = readFileSync(env.AGENT_MODEL_ROUTES_FILE, 'utf8');
  else if (env.AGENT_MODEL_ROUTES) raw = env.AGENT_MODEL_ROUTES;
  const routes: ModelRoute[] = [];
  const skipped: SkippedRoute[] = [];
  if (raw === undefined || raw.trim() === '') {
    const url = (env.AIS_GATEWAY_URL ?? '').replace(/\/+$/, '');
    const token = env.AIS_GATEWAY_TOKEN ?? '';
    const headers = headerMap(env.AGENT_MODEL_HEADERS ? JSON.parse(env.AGENT_MODEL_HEADERS) : undefined, 'AGENT_MODEL_HEADERS');
    const missing = missingCredentials('AIS_GATEWAY_URL', url, 'AIS_GATEWAY_TOKEN', token);
    const blocked = blockedRouteReason({ id: 'gateway', authType: env.AGENT_MODEL_AUTH_TYPE?.trim(), baseUrl: url, style: env.AGENT_MODEL_STYLE, headers, models: defaultOrder });
    // With no model set up at all, the empty variables are the useful reason.
    if (missing) skipped.push({ id: 'gateway', reason: missing, blocked: false });
    else if (blocked) skipped.push({ id: 'gateway', reason: blocked, blocked: true });
    else routes.push({ id: 'gateway', style: style(env.AGENT_MODEL_STYLE, 'AGENT_MODEL_STYLE'), authType: 'api-key', baseUrl: url, apiKey: token, headers, maxTokens, timeoutMs });
    checkDefaultOrder(defaultOrder, new Set(['gateway']));
    return { routes, defaultModel, defaultOrder, skipped };
  }
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed)) throw new Error('The model routes must be a JSON array');
  const seen = new Set<string>();
  for (const [i, entry] of parsed.entries()) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`Model route ${i} must be an object`);
    const e = entry as Record<string, unknown>;
    const id = typeof e.id === 'string' ? e.id : '';
    if (!/^[a-z0-9][a-z0-9_.-]*$/i.test(id)) throw new Error(`Model route ${i}: id must be letters, digits, dot, dash or underscore`);
    if (seen.has(id)) throw new Error(`Model route ${id} is listed twice`);
    seen.add(id);
    const where = `Model route ${id}`;
    if ('baseUrl' in e || 'apiKey' in e) throw new Error(`${where}: baseUrl and apiKey are not allowed. Use urlEnv and tokenEnv with AIS_GATEWAY_* variables.`);
    const urlEnv = gatewayEnv(e.urlEnv, 'urlEnv', where);
    const tokenEnv = gatewayEnv(e.tokenEnv, 'tokenEnv', where);
    const provider = e.provider === undefined ? undefined : label(e.provider, 'provider', where, /^[a-z0-9][a-z0-9_.-]*$/i);
    const url = (env[urlEnv] ?? '').replace(/\/+$/, '');
    const token = env[tokenEnv] ?? '';
    let models: string[] | undefined;
    if (e.models !== undefined) {
      if (!Array.isArray(e.models) || e.models.some(m => typeof m !== 'string')) throw new Error(`${where}: models must be an array of strings`);
      models = e.models as string[];
    }
    const authType = typeof e.authType === 'string' ? e.authType.trim() : undefined;
    const blocked = blockedRouteReason({ id, authType, provider, baseUrl: url, style: typeof e.style === 'string' ? e.style : undefined, urlEnv, tokenEnv, models });
    if (blocked) {
      skipped.push({ id, reason: blocked, blocked: true });
      continue;
    }
    const st = style(e.style, where);
    const missing = missingCredentials(urlEnv, url, tokenEnv, token);
    if (missing) {
      skipped.push({ id, reason: missing, blocked: false });
      continue;
    }
    const contextWindow = typeof e.contextWindow === 'number' && e.contextWindow > 0 ? Math.floor(e.contextWindow) : undefined;
    const price = e.pricing as { input?: unknown; output?: unknown } | undefined;
    const pricing = price && typeof price.input === 'number' && typeof price.output === 'number' && price.input >= 0 && price.output >= 0 ? { input: price.input, output: price.output } : undefined;
    const identity = e.identity === undefined ? undefined : label(e.identity, 'identity', where);
    routes.push({
      id,
      style: st,
      authType: 'api-key',
      baseUrl: url,
      apiKey: token,
      headers: headerMap(e.headers, where),
      models,
      ...(contextWindow ? { contextWindow } : {}),
      ...(pricing ? { pricing } : {}),
      ...(provider ? { provider } : {}),
      ...(identity ? { identity } : {}),
      maxTokens: typeof e.maxTokens === 'number' && e.maxTokens > 0 ? Math.floor(e.maxTokens) : maxTokens,
      timeoutMs: typeof e.timeoutMs === 'number' && e.timeoutMs > 0 ? Math.floor(e.timeoutMs) : timeoutMs,
    });
  }
  checkDefaultOrder(defaultOrder, seen);
  return { routes, defaultModel, defaultOrder, skipped };
}

const emptyLaunchSettings = (): LaunchSettings => ({ projects: {}, model: { instanceId: '', model: '' }, briefPreamble: '', maxRunning: 2, threadUrlTemplate: '' });

function plainString(v: unknown, max = 200): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

/** Parses the launch settings JSON. A wrong value is dropped, so a bad file turns launching off and never stops the service. */
export function parseLaunchSettings(raw: unknown): LaunchSettings {
  const out = emptyLaunchSettings();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  if (r.projects && typeof r.projects === 'object' && !Array.isArray(r.projects)) {
    for (const [key, value] of Object.entries(r.projects as Record<string, unknown>)) {
      if (!/^[A-Za-z0-9_.-]{1,60}$/.test(key) || ['__proto__', 'constructor', 'prototype'].includes(key) || !value || typeof value !== 'object') continue;
      const v = value as Record<string, unknown>;
      const projectId = plainString(v.projectId, 100);
      if (!projectId) continue;
      out.projects[key] = { projectId, title: plainString(v.title, 120) || key };
    }
  }
  if (r.model && typeof r.model === 'object' && !Array.isArray(r.model)) {
    const m = r.model as Record<string, unknown>;
    out.model.instanceId = plainString(m.instanceId, 100);
    out.model.model = plainString(m.model, 100);
    if (Array.isArray(m.options)) {
      const options = m.options
        .filter((o): o is { id: string; value: string | number | boolean } => !!o && typeof o === 'object' && typeof (o as { id?: unknown }).id === 'string' && ['string', 'number', 'boolean'].includes(typeof (o as { value?: unknown }).value))
        .map(o => ({ id: o.id, value: o.value }));
      if (options.length > 0) out.model.options = options;
    }
  }
  out.briefPreamble = typeof r.briefPreamble === 'string' ? r.briefPreamble.slice(0, 8000) : '';
  out.maxRunning = typeof r.maxRunning === 'number' && Number.isFinite(r.maxRunning) && r.maxRunning >= 1 ? Math.floor(r.maxRunning) : 2;
  const template = plainString(r.threadUrlTemplate, 500);
  out.threadUrlTemplate = /^https?:\/\//.test(template) ? template : '';
  return out;
}

export function loadLaunchConfig(env: NodeJS.ProcessEnv): LaunchConfig {
  const settingsFile = env.AGENT_LAUNCH_SETTINGS_FILE ?? '';
  let settings = emptyLaunchSettings();
  let settingsError: string | undefined;
  if (settingsFile) {
    try {
      settings = parseLaunchSettings(JSON.parse(readFileSync(settingsFile, 'utf8')));
    } catch (error) {
      settingsError = (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'The launch settings file does not exist' : 'The launch settings file is not valid JSON';
    }
  }
  return { t3Url: (env.T3_URL ?? '').trim().replace(/\/+$/, ''), t3TokenFile: env.T3_TOKEN_FILE ?? '', settingsFile, maxApprovalsPerHour: int(env.AGENT_MAX_LAUNCH_APPROVALS_PER_HOUR, 4), settings, settingsError };
}

function privateMcpHttps(env: NodeJS.ProcessEnv): McpConfig['privateHttps'] {
  const { MCP_HTTPS_PORT, MCP_HTTPS_CERT_FILE, MCP_HTTPS_KEY_FILE, MCP_HTTPS_TOKENS_FILE } = env;
  if ([MCP_HTTPS_PORT, MCP_HTTPS_CERT_FILE, MCP_HTTPS_KEY_FILE, MCP_HTTPS_TOKENS_FILE].every(value => value === undefined)) return;
  const port = Number(MCP_HTTPS_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !MCP_HTTPS_CERT_FILE || !MCP_HTTPS_KEY_FILE || !MCP_HTTPS_TOKENS_FILE) {
    throw new Error('Private MCP HTTPS requires a valid port, certificate, key and token file');
  }
  if (MCP_HTTPS_TOKENS_FILE === env.AGENT_API_TOKENS_FILE) {
    throw new Error('Private MCP HTTPS requires a separate token file');
  }
  return { port, certFile: MCP_HTTPS_CERT_FILE, keyFile: MCP_HTTPS_KEY_FILE, tokensFile: MCP_HTTPS_TOKENS_FILE };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: int(env.PORT, 8080),
    host: env.HOST ?? '0.0.0.0',
    kubeApi: env.KUBE_API ?? '',
    kubeTokenFile: env.KUBE_TOKEN_FILE ?? '/var/run/secrets/kubernetes.io/serviceaccount/token',
    kubeCaFile: env.KUBE_CA_FILE ?? '/var/run/secrets/kubernetes.io/serviceaccount/ca.crt',
    metricsUrl: (env.METRICS_URL ?? '').replace(/\/+$/, ''),
    vmalertUrl: (env.VMALERT_URL ?? '').replace(/\/+$/, ''),
    // AGENT_MEMORY_URL is the old name, still read until every deployment has moved.
    agentResourceFallbackUrl: env.AGENT_RESOURCE_URL ?? env.AGENT_MEMORY_URL ? '' : 'http://agent-memory.agent-memory.svc/api/state',
    agentResourceUrl: (env.AGENT_RESOURCE_URL ?? env.AGENT_MEMORY_URL ?? 'http://agent-resource.agent-resource.svc/api/state').replace(/\/+$/, ''),
    registryCatalogueUrl: (env.REGISTRY_CATALOGUE_URL ?? 'http://registry-catalog.registry.svc/api/repositories').replace(/\/+$/, ''),
    providerConfigFile: env.PROVIDER_CONFIG_FILE ?? '',
    allowedOrigins: list(env.ALLOWED_ORIGINS, []),
    dataDir: env.DATA_DIR ?? '',
    databaseUrl: (env.DATABASE_URL ?? '').trim(),
    maxChatTurns: int(env.AGENT_MAX_CHAT_TURNS, 3),
    maxLaunches: int(env.AGENT_MAX_LAUNCHES, 200),
    reconcileSeconds: int(env.AGENT_RECONCILE_SECONDS, 60),
    models: loadModelRoutes(env),
    mcp: { tokensFile: env.AGENT_API_TOKENS_FILE ?? '', auth: env.MCP_AUTH === 'required' ? 'required' : 'optional', privateHttps: privateMcpHttps(env) },
    diagnosis: {
      runTimeoutMs: int(env.AGENT_RUN_TIMEOUT_MS, DEFAULT_RUN_TIMEOUT_MS),
      diagnosisTimeoutMs: int(env.AGENT_DIAGNOSIS_TIMEOUT_MS, DEFAULT_DIAGNOSIS_TIMEOUT_MS),
      maxModelCalls: Math.max(2, int(env.AGENT_MAX_MODEL_CALLS, DEFAULT_MAX_MODEL_CALLS)),
      severities: list(env.AGENT_DIAGNOSE_SEVERITIES, ['warning', 'critical']).map(s => s.toLowerCase()),
      maxPerHour: int(env.AGENT_MAX_DIAGNOSES_PER_HOUR, 6),
      maxConcurrentReruns: int(env.AGENT_MAX_CONCURRENT_RERUNS, 2),
      ignoreAlerts: list(env.AGENT_IGNORE_ALERTS, ['Watchdog', 'InfoInhibitor']),
    },
    launch: loadLaunchConfig(env),
    work: {
      threadsUrls: list(env.WORK_THREADS_URL, []),
      gatewayUrls: list(env.WORK_GATEWAY_URL, []),
      projectIconsUrl: (env.PROJECT_ICONS_URL ?? '').trim().replace(/\/+$/, ''),
      cacheSeconds: int(env.WORK_CACHE_SECONDS, 15),
    },
    push: {
      publicKey: (env.PUSH_VAPID_PUBLIC_KEY ?? '').trim(),
      privateKey: (env.PUSH_VAPID_PRIVATE_KEY ?? '').trim(),
      subject: (env.PUSH_SUBJECT ?? '').trim() || 'mailto:noreply@example.com',
      extraHosts: list(env.PUSH_EXTRA_HOSTS, []).map(h => h.toLowerCase()),
      maxPer10Min: int(env.PUSH_MAX_PER_10_MIN, 10),
    },
    acp: {
      maxSessions: int(env.AGENT_ACP_MAX_SESSIONS, 4, 0),
      tokensFile: env.AGENT_API_TOKENS_FILE ?? '',
      drainTimeoutMs: Math.max(0, int(env.AGENT_ACP_DRAIN_TIMEOUT_MS, 20_000)),
    },
  };
}

/** True when a run could use this default entry now. */
function servesDefault(models: ModelRoutesConfig, entry: string): boolean {
  const slash = entry.indexOf('/');
  const routeId = slash > 0 ? entry.slice(0, slash) : undefined;
  const own = models.routes.find(r => r.id === routeId);
  if (own) return !blockedModelReason(own, entry.slice(slash + 1));
  if (models.skipped.some(s => s.id === routeId)) return false;
  // A bare model id. The single older route takes any id. A route with no allowlist may list it.
  return models.routes.some(r => (r.id === 'gateway' || !r.models || r.models.includes(entry)) && !blockedModelReason(r, entry));
}

/** True when a run that names no model can start: at least one default is on a loaded route, and no rule blocks it. */
export function modelConfigured(models: ModelRoutesConfig): boolean {
  const order = models.defaultOrder?.length ? models.defaultOrder : [models.defaultModel];
  return order.some(entry => entry !== '' && servesDefault(models, entry));
}

export function loadProviderSettings(file: string): Record<string, Record<string, unknown>> {
  if (!file) return {};
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, Record<string, unknown>>) : {};
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
}
