import { blockedModelName, blockedModelReason, modelConfigured, type ModelRoute, type ModelRoutesConfig } from '../config.js';
import type { Metrics } from '../metrics.js';
import { FallbackModel, type Candidate, type FallbackReason, type UsageFailure } from './fallback.js';
import { assertRouteAllowed, BlockedRouteError, ModelClient, routeHeaders, type ChatModel } from './model.js';

/** Lists the models each gateway route serves, so a run can pick one. */

export interface CatalogueEntry {
  /** Full id, `<route>/<model>`. */
  id: string;
  /** The route is the identity: one gateway app, the pool or one pinned account. */
  route: string;
  model: string;
  name: string;
  /** The provider the route belongs to, for grouping the identities of one provider. */
  provider: string;
  /** The display name of the identity of the route. */
  identity: string;
  /** Tokens of context of the model, when the gateway list or the route states it. */
  contextWindow?: number;
}

type ListedModel = { id: string; name: string; contextWindow?: number };

/** The display fields of a route: its provider and the name of its identity. */
export function routeLabels(route: ModelRoute): { provider: string; identity: string } {
  return { provider: route.provider ?? route.id, identity: route.identity ?? 'Pool' };
}

export interface Resolved {
  route: ModelRoute;
  model: string;
}

export class UnknownModelError extends Error {
  constructor(
    readonly requested: string,
    readonly valid: string[],
  ) {
    super(`Unknown model "${requested}".${valid.length ? ` Valid ids: ${valid.join(', ')}` : ' No models are listed.'}`);
  }
}

export class UnknownIdentityError extends Error {
  constructor(
    readonly requested: string,
    readonly valid: string[],
    message?: string,
  ) {
    super(message ?? `Unknown identity "${requested}".${valid.length ? ` Valid identities: ${valid.join(', ')}` : ''}`);
  }
}

interface Listed {
  at: number;
  models: ListedModel[];
}

/** How long an exhausted default model is skipped when the endpoint gave no Retry-After. */
export const COOLDOWN_MS = 5 * 60_000;
/**
 * Defaults of older releases. The plugin bundle of that time sent the shown default on chat create,
 * so a create request with no pick header that names one of them counts as no pick when a default order is set.
 */
export const PREVIOUS_DEFAULTS: readonly string[] = ['codex/gpt-6.2-sol'];
const COOLDOWN_MIN_MS = 1000;
const COOLDOWN_MAX_MS = 6 * 3_600_000;
const LIST_TIMEOUT_MS = 8000;
const FAILURE_TTL_MS = 30_000;

/** Reads the model ids from the three list shapes the gateway returns. */
export function parseModelList(body: unknown): ListedModel[] {
  const items: unknown[] = Array.isArray(body) ? body : Array.isArray((body as any)?.data) ? (body as any).data : Array.isArray((body as any)?.models) ? (body as any).models : [];
  const out: ListedModel[] = [];
  for (const item of items) {
    if (typeof item === 'string') {
      out.push({ id: item, name: item });
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const m = item as Record<string, unknown>;
    if (m.visibility === 'hide') continue;
    const id = typeof m.id === 'string' ? m.id : typeof m.slug === 'string' ? m.slug : '';
    if (!id) continue;
    const name = typeof m.display_name === 'string' && m.display_name ? m.display_name : id;
    // Each gateway names the context size in its own field.
    const size = [m.context_window, m.max_input_tokens, m.context_length, m.max_context_window].find(v => typeof v === 'number' && Number.isFinite(v) && v > 0);
    out.push({ id, name, ...(typeof size === 'number' ? { contextWindow: Math.floor(size) } : {}) });
  }
  return out;
}

export class ModelCatalogue {
  private readonly cache = new Map<string, Listed>();
  private readonly inflight = new Map<string, Promise<Listed>>();
  /** Default models that hit a usage failure, with the time (ms) they may be tried again. */
  private readonly exhaustedUntil = new Map<string, number>();
  private metrics: Metrics | undefined;

  constructor(
    private readonly config: ModelRoutesConfig,
    private readonly ttlMs = 10 * 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** At least one default model that a run can use. */
  get configured(): boolean {
    return modelConfigured(this.config);
  }

  get defaultModel(): string {
    return this.config.defaultModel;
  }

  /** A rule refuses this default. An entry whose route only has no credentials is not blocked: a run counts it as a move to the next one. */
  private isBlockedDefault(entry: string): boolean {
    const q = this.qualified(entry);
    if (q) return Boolean(blockedModelReason(q.route, q.model));
    const skipped = this.config.skipped.find(s => entry.startsWith(`${s.id}/`));
    return Boolean(skipped?.blocked || blockedModelName(entry));
  }

  /** The ordered default models. One entry when AGENT_MODEL holds one id. */
  get defaultOrder(): string[] {
    const order = this.config.defaultOrder;
    const raw = order?.length ? order : this.config.defaultModel ? [this.config.defaultModel] : [];
    return raw.filter(entry => !this.isBlockedDefault(entry));
  }

  /** Counters and gauges of the default order go to these metrics. */
  attachMetrics(metrics: Metrics): void {
    this.metrics = metrics;
  }

  /** Skip a default model until the cool-down ends: Retry-After when the endpoint gave it, else 5 minutes. */
  markExhausted(id: string, failure: UsageFailure): void {
    const ms = Math.min(COOLDOWN_MAX_MS, Math.max(COOLDOWN_MIN_MS, failure.retryAfterMs ?? COOLDOWN_MS));
    this.exhaustedUntil.set(id, this.now() + ms);
    this.refreshMetrics();
  }

  isExhausted(id: string): boolean {
    const until = this.exhaustedUntil.get(id);
    if (until === undefined) return false;
    if (this.now() >= until) {
      this.exhaustedUntil.delete(id);
      return false;
    }
    return true;
  }

  /** Sets headlamp_agent_model_exhausted for every default model: 1 in a cool-down, else 0. */
  refreshMetrics(): void {
    if (!this.metrics) return;
    for (const id of this.defaultOrder) this.metrics.set('headlamp_agent_model_exhausted', { model: id }, this.isExhausted(id) ? 1 : 0);
  }

  /** True when the id names a model of a usable route. */
  hasRoute(id: string): boolean {
    return this.qualified(id) !== undefined;
  }

  /**
   * True when a model on a chat create request, sent with no pick header, is only an echo of a default: any entry of the
   * default order, or a default of an older release. The older plugin bundle sent the default it showed as a model on create.
   * With one default model nothing is an echo.
   */
  isDefaultEcho(id: string | undefined): boolean {
    if (!id || this.defaultOrder.length < 2) return false;
    return this.defaultOrder.includes(id) || PREVIOUS_DEFAULTS.includes(id);
  }

  /**
   * Whether a stored record is pinned to its model. The flag wins. A record with no flag comes from before the default order:
   * with an ordered default it follows the order, with one default model it counts as picked when its model is not the default.
   */
  isPinned(flag: boolean | undefined, model: string): boolean {
    if (flag !== undefined) return flag;
    if (this.defaultOrder.length > 1) return false;
    return model !== '' && model !== this.currentDefault();
  }

  /** The default model a run would try first now: the first one that is usable and not in a cool-down. */
  currentDefault(): string {
    const order = this.defaultOrder;
    return order.find(id => this.qualified(id) && !this.isExhausted(id)) ?? order.find(id => this.qualified(id)) ?? order[0] ?? '';
  }

  /**
   * The chat client for a run. An explicit id gives that model alone, with no fallback.
   * No id gives the default order: the entries in turn, skipping the ones in a cool-down and the ones whose route has no credentials.
   * With one default model it is that model, as before.
   */
  async open(id?: string): Promise<ChatModel> {
    const explicit = id !== undefined && id !== '';
    const order = this.defaultOrder;
    if (explicit || order.length < 2) {
      const r = await this.resolve(id);
      return new ModelClient(r.route, r.model);
    }
    if (!this.config.routes.length) throw new Error('No model route is usable. Set AGENT_MODEL_ROUTES_FILE (or AIS_GATEWAY_URL and AIS_GATEWAY_TOKEN).');
    const usable = order.map(entry => ({ entry, q: this.qualified(entry) }));
    const available = usable.filter((u): u is { entry: string; q: Resolved } => !!u.q);
    if (!available.length) throw new Error(`No default model has a usable route. Check the AIS_GATEWAY_* settings for: ${order.join(', ')}`);
    // An entry with no credentials counts as a move to the next usable entry.
    usable.forEach((u, i) => {
      if (u.q) return;
      const next = usable.slice(i + 1).find(n => n.q);
      if (next) this.metrics?.inc('headlamp_agent_model_fallback_total', { from: u.entry, to: next.entry, reason: 'missing_credentials' });
    });
    let live = available.filter(u => !this.isExhausted(u.entry));
    // Every model is in a cool-down: try the one that recovers first, so the run is not refused for a stale mark.
    if (!live.length) live = [[...available].sort((a, b) => (this.exhaustedUntil.get(a.entry) ?? 0) - (this.exhaustedUntil.get(b.entry) ?? 0))[0]!];
    const candidates: Candidate[] = live.map((u, i) => ({
      id: `${u.q.route.id}/${u.q.model}`,
      // A 429 moves on at once when a next model can take over. The last model keeps its retries.
      client: new ModelClient(u.q.route, u.q.model, { failFast429: i < live.length - 1 }),
    }));
    return new FallbackModel(candidates, {
      exhausted: (model, failure) => this.markExhausted(model, failure),
      moved: (from, to, reason: FallbackReason) => this.metrics?.inc('headlamp_agent_model_fallback_total', { from, to, reason }),
    });
  }

  /** The context window of a model in tokens, from the cached gateway list or the route. Undefined when unknown. */
  contextWindow(id: string): number | undefined {
    const q = this.qualified(id);
    if (!q) return undefined;
    return this.cache.get(q.route.id)?.models.find(m => m.id === q.model)?.contextWindow ?? q.route.contextWindow;
  }

  /** The price per million tokens of a model's route, when the route states one. */
  pricing(id: string): { input: number; output: number } | undefined {
    return this.qualified(id)?.route.pricing;
  }

  /** The provider and identity names of the route of a model id. */
  labels(id: string): { provider: string; identity: string } | undefined {
    const q = this.qualified(id);
    return q ? routeLabels(q.route) : undefined;
  }

  private fallback(route: ModelRoute): Listed['models'] {
    return (route.models ?? []).filter(id => !blockedModelReason(route, id)).map(id => ({ id, name: id }));
  }

  private async fetchList(route: ModelRoute): Promise<Listed['models']> {
    assertRouteAllowed(route);
    const headers = routeHeaders(route, 'catalogue');
    delete headers['content-type'];
    let res: Response | undefined;
    for (const path of ['/models', '/v1/models']) {
      res = await fetch(`${route.baseUrl}${path}`, { headers, signal: AbortSignal.timeout(LIST_TIMEOUT_MS) });
      if (res.status !== 404) break;
    }
    if (!res || !res.ok) throw new Error(`Model list answered ${res?.status}`);
    // The rule of the call itself, so a person never picks a model that then fails as blocked.
    let listed = parseModelList(JSON.parse(await res.text())).filter(m => !blockedModelReason(route, m.id));
    if (route.models) listed = listed.filter(m => route.models!.includes(m.id));
    if (!listed.length) throw new Error('Model list is empty');
    return listed;
  }

  private load(route: ModelRoute): Promise<Listed> {
    const cached = this.cache.get(route.id);
    if (cached && this.now() - cached.at < this.ttlMs) return Promise.resolve(cached);
    let pending = this.inflight.get(route.id);
    if (!pending) {
      pending = (async () => {
        let models: Listed['models'];
        try {
          models = await this.fetchList(route);
        } catch (err) {
          models = err instanceof BlockedRouteError ? [] : this.fallback(route);
          // A failed listing is remembered briefly, so each run does not wait for the timeout.
          const entry = { at: this.now() - this.ttlMs + FAILURE_TTL_MS, models };
          this.cache.set(route.id, entry);
          return entry;
        }
        const entry = { at: this.now(), models };
        this.cache.set(route.id, entry);
        return entry;
      })().finally(() => this.inflight.delete(route.id));
      this.inflight.set(route.id, pending);
    }
    return pending;
  }

  private async models(route: ModelRoute, waitMs?: number): Promise<Listed['models']> {
    const load = this.load(route).then(l => l.models);
    if (!waitMs) return load;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<Listed['models']>(resolve => {
      timer = setTimeout(() => resolve(this.cache.get(route.id)?.models ?? this.fallback(route)), waitMs);
    });
    try {
      return await Promise.race([load, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Every model of every route. `waitMs` caps how long a slow gateway can delay the answer. */
  async list(options: { waitMs?: number } = {}): Promise<CatalogueEntry[]> {
    const perRoute = await Promise.all(this.config.routes.map(async route => ({ route, models: await this.models(route, options.waitMs) })));
    const out: CatalogueEntry[] = [];
    for (const { route, models } of perRoute) {
      for (const m of models) out.push({ id: `${route.id}/${m.id}`, route: route.id, model: m.id, name: m.name, ...routeLabels(route), ...((m.contextWindow ?? route.contextWindow) ? { contextWindow: m.contextWindow ?? route.contextWindow } : {}) });
    }
    // The default model is always selectable, even when the gateway does not list it.
    for (const def of this.defaultOrder) {
      if (!def || out.some(e => e.id === def || (!def.includes('/') && e.model === def))) continue;
      const target = this.qualified(def) ?? (this.defaultOrder.length < 2 ? this.legacy() : undefined);
      if (!target || blockedModelReason(target.route, target.model)) continue;
      const id = `${target.route.id}/${target.model}`;
      if (!out.some(e => e.id === id)) out.push({ id, route: target.route.id, model: target.model, name: target.model, ...routeLabels(target.route) });
    }
    return out;
  }

  /**
   * The model id for a request that may name an identity. The identity is the id of a route. Without one the model stays as sent.
   * With one: a model with another route prefix is refused, a model with the same prefix stays, and a bare model gets the prefix.
   * An unknown identity throws UnknownIdentityError, so a person never gets an answer from an account they did not pick.
   */
  withIdentity(model: string | undefined, identity: string | undefined): string | undefined {
    if (identity === undefined || identity === '') return model;
    if (!this.config.routes.some(r => r.id === identity)) throw new UnknownIdentityError(identity, this.config.routes.map(r => r.id));
    // An empty model clears the pick, so an identity that comes with it does not matter.
    if (model === '') return model;
    if (model === undefined) throw new UnknownIdentityError(identity, [], 'An identity needs a model.');
    const prefix = this.qualified(model)?.route.id;
    if (prefix === undefined) return `${identity}/${model}`;
    if (prefix !== identity) throw new UnknownIdentityError(identity, [], `The model "${model}" belongs to the identity "${prefix}", not "${identity}".`);
    return model;
  }

  private qualified(id: string): Resolved | undefined {
    const i = id.indexOf('/');
    if (i <= 0) return undefined;
    const route = this.config.routes.find(r => r.id === id.slice(0, i));
    return route ? { route, model: id.slice(i + 1) } : undefined;
  }

  private legacy(): { route: ModelRoute; model: string } | undefined {
    const route = this.config.routes.find(r => r.id === 'gateway');
    return route && this.config.defaultModel ? { route, model: this.config.defaultModel } : undefined;
  }

  /** The route and model for a run. No id means the default. An unknown id throws UnknownModelError. */
  async resolve(id?: string): Promise<Resolved> {
    if (!this.config.routes.length) throw new Error('No model route is usable. Set AGENT_MODEL_ROUTES_FILE (or AIS_GATEWAY_URL and AIS_GATEWAY_TOKEN).');
    const explicit = id !== undefined && id !== '';
    const target = explicit ? id : this.currentDefault();
    if (!target) throw new Error('No default model is set. Set AGENT_MODEL.');
    const q = this.qualified(target);
    if (q) {
      // The operator's default is trusted. A requested id must be in the list when the list is known.
      const known = explicit ? await this.models(q.route) : [];
      if (explicit && (blockedModelReason(q.route, q.model) || (known.length && !known.some(m => m.id === q.model)))) throw new UnknownModelError(target, await this.validIds());
      return q;
    }
    for (const route of this.config.routes) {
      if ((await this.models(route)).some(m => m.id === target)) return { route, model: target };
    }
    const legacy = this.config.routes.find(r => r.id === 'gateway');
    if (legacy && !blockedModelReason(legacy, target) && (!explicit || (await this.models(legacy)).length === 0)) return { route: legacy, model: target };
    throw new UnknownModelError(target, await this.validIds());
  }

  private async validIds(): Promise<string[]> {
    return (await this.list()).map(e => e.id);
  }
}
