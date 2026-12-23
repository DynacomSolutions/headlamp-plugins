import { blockedModelReason, blockedRouteReason, type ModelRoute } from '../config.js';

/**
 * Chat client for routes with a real API key (`authType: "api-key"`), over two API styles:
 * - `anthropic`: Messages API (`POST {base}/v1/messages`)
 * - `openai`: Chat Completions (`POST {base}/chat/completions`)
 *
 * Every other route (`oauth`, no `authType`, an OAuth-only provider such as `codex`) and the retired
 * providers (`kimi`) fail closed here with zero raw HTTP calls and zero spoofed headers or prompts.
 * Future support for OAuth-backed providers will migrate onto `@ergondev/agent-gateway`
 * (or official provider SDKs such as `@anthropic-ai/claude-agent-sdk` and `@openai/codex-sdk`).
 */

/** Thrown when a route is blocked from raw HTTP calls (OAuth-backed, retired, or spoofed headers). */
export class BlockedRouteError extends Error {
  constructor(
    readonly routeId: string,
    readonly reason: string,
  ) {
    super(`Route "${routeId}" is blocked: ${reason}`);
  }
}

/** Fail closed before any HTTP request leaves the process. */
export function assertRouteAllowed(route: ModelRoute, model?: string): void {
  const reason = model ? blockedModelReason(route, model) : blockedRouteReason(route);
  if (reason) throw new BlockedRouteError(route.id, reason);
  if (route.style !== 'anthropic' && route.style !== 'openai') {
    throw new BlockedRouteError(route.id, `Unsupported raw HTTP style "${String(route.style)}"`);
  }
}

/** Sent on every call: some gateway providers answer a default library agent with a 403 page. */
export function userAgent(): string {
  return `headlamp-agent/${process.env.HEADLAMP_AGENT_VERSION ?? '0.1.0'}`;
}

/** The headers a route needs on every call, with `{session}` filled in. */
export function routeHeaders(route: ModelRoute, session: string): Record<string, string> {
  assertRouteAllowed(route);
  const out: Record<string, string> = { 'content-type': 'application/json', 'user-agent': userAgent() };
  for (const [k, v] of Object.entries(route.headers)) out[k] = v.replaceAll('{session}', session);
  if (route.style === 'anthropic') {
    out['x-api-key'] = route.apiKey;
    out['anthropic-version'] = '2023-06-01';
  }
  out.authorization = `Bearer ${route.apiKey}`;
  return out;
}

export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  args: unknown;
}

export type Message =
  | { role: 'user'; text: string }
  | { role: 'assistant'; text: string; toolCalls: ToolCall[] }
  | { role: 'tool'; results: Array<{ id: string; name: string; content: string; isError: boolean }> };

export interface Completion {
  text: string;
  toolCalls: ToolCall[];
  stop: string;
  usage: { input: number; output: number };
}

export interface CompleteRequest {
  system: string;
  messages: Message[];
  tools: ToolSpec[];
  /** Force one named tool (used for the final submit). */
  forceTool?: string;
  session: string;
  /** Aborts the call: the request in flight and the retries stop. */
  signal?: AbortSignal;
  /**
   * The model must answer in text in this call. The tool list stays in the request, because the history holds tool calls and
   * tool results, and an endpoint refuses such a history when the request has no tools. The request says `tool_choice: none`.
   * A tool call that the model still returns is for the caller to ignore.
   */
  noTools?: boolean;
}

/** The header with which the AIS gateway names why it built an error answer itself. */
export const GATEWAY_ERROR_HEADER = 'x-ais-gateway-error';

/** A non-2xx answer from the endpoint. `retryAfterMs` is the Retry-After header, when it has one. `headers` are the response headers, with lower-case names. */
export class ModelHttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
    readonly retryAfterMs?: number,
    readonly headers: Record<string, string> = {},
  ) {
    super(`Model endpoint answered ${status}: ${body.slice(0, 300)}`);
  }
}

/** A failed Responses stream: the endpoint answered 200, then sent a failure event. */
export class ModelStreamError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

/** Retry-After as milliseconds: delta-seconds or an HTTP date. Undefined when absent or not readable. */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | undefined {
  const v = (value ?? '').trim();
  if (!v) return undefined;
  if (/^\d+(\.\d+)?$/.test(v)) return Math.round(Number(v) * 1000);
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, at - now) : undefined;
}

/** (route, model) pairs whose endpoint refused a forced tool_choice. Later calls skip the forced form. */
const noForcedChoice = new Set<string>();
/** (route, model) pairs whose endpoint refused `tool_choice: none`. Later calls name the rule in the prompt. */
const noNoneChoice = new Set<string>();

/** Waits `ms`, and ends at once with a `cancelled` error when the signal aborts. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('cancelled'));
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('cancelled'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** A request after the forced-tool decision: `mustCall` is set when the tool is named in the prompt instead. */
type Req = CompleteRequest & { mustCall?: string; /** Send `tool_choice: none`. */ choiceNone?: boolean; /** Name the rule in the prompt instead, as the endpoint refused `tool_choice: none`. */ mustNotCall?: boolean };

/** What a run needs from a model: the full id of the model that answers, and one completion call. */
export interface ChatModel {
  /** The full id, `<route>/<model>`. With ordered default models it is the one that answered last. */
  readonly name: string;
  /** The time limit of one call in milliseconds, when the client knows it. A run keeps this much time for its last call. */
  readonly callTimeoutMs?: number;
  complete(req: CompleteRequest): Promise<Completion>;
}

export interface ModelClientOptions {
  /** Throw a 429 at once, with its Retry-After, instead of retrying. Used when a next model can take over. */
  failFast429?: boolean;
}

export class ModelClient implements ChatModel {
  constructor(
    private readonly route: ModelRoute,
    private readonly model: string,
    private readonly options: ModelClientOptions = {},
  ) {}

  /** The full id, `<route>/<model>`. */
  get name(): string {
    return `${this.route.id}/${this.model}`;
  }

  get callTimeoutMs(): number {
    return this.route.timeoutMs;
  }

  /**
   * With `forceTool` only that tool is sent, with the style's forced `tool_choice`. When the endpoint
   * answers 400 about `tool_choice`, the call is repeated once without it, with a line in the system
   * prompt that names the tool. The pair is remembered, so later calls skip the forced form.
   */
  async complete(req: CompleteRequest): Promise<Completion> {
    const key = `${this.route.id}/${this.model}`;
    if (req.noTools) {
      if (noNoneChoice.has(key)) return this.dispatch(req, false, 'prompt');
      try {
        return await this.dispatch(req, false, 'none');
      } catch (error) {
        if (error instanceof ModelHttpError && error.status === 400 && /tool_choice/i.test(error.body)) {
          noNoneChoice.add(key);
          return this.dispatch(req, false, 'prompt');
        }
        throw error;
      }
    }
    if (!req.forceTool) return this.dispatch(req, false);
    if (noForcedChoice.has(key)) return this.dispatch(req, false);
    try {
      return await this.dispatch(req, true);
    } catch (error) {
      if (error instanceof ModelHttpError && error.status === 400 && /tool_choice/i.test(error.body)) {
        noForcedChoice.add(key);
        return this.dispatch(req, false);
      }
      throw error;
    }
  }

  private dispatch(req: CompleteRequest, force: boolean, noTools?: 'none' | 'prompt'): Promise<Completion> {
    assertRouteAllowed(this.route, this.model);
    const tools = req.forceTool ? req.tools.filter(t => t.name === req.forceTool) : req.tools;
    const r: Req = {
      ...req,
      tools,
      forceTool: force ? req.forceTool : undefined,
      mustCall: !force ? req.forceTool : undefined,
      // `tool_choice` is only valid with tools in the request.
      choiceNone: noTools === 'none' && tools.length > 0,
      mustNotCall: noTools === 'prompt' || (noTools === 'none' && tools.length === 0),
    };
    if (this.route.style === 'anthropic') return this.anthropic(r);
    return this.openai(r);
  }

  private system(req: Req): string {
    return withRule(req.system, req);
  }

  /** POST with retries on 429, 5xx and network errors. Returns the raw body text. */
  private async postText(url: string, headers: Record<string, string>, body: unknown, abort?: AbortSignal): Promise<string> {
    let lastError: unknown;
    let wait = 0;
    for (let attempt = 0; attempt < 3; attempt++) {
      // The wait belongs to the next try, so the last failure reaches the caller at once.
      if (wait) await sleep(wait, abort);
      if (abort?.aborted) throw new Error('cancelled');
      try {
        const timeout = AbortSignal.timeout(this.route.timeoutMs);
        const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: abort ? AbortSignal.any([timeout, abort]) : timeout });
        const text = await res.text();
        if (res.ok) return text;
        const answered: Record<string, string> = {};
        res.headers.forEach((value, name) => {
          answered[name.toLowerCase()] = value;
        });
        // A missing or expired upstream login does not heal in seconds: no retries, so the next model takes over at once.
        const credential = answered[GATEWAY_ERROR_HEADER] === 'credential_unavailable';
        const retryable = !credential && ((res.status === 429 && !this.options.failFast429) || res.status >= 500);
        lastError = new ModelHttpError(res.status, text, parseRetryAfter(res.headers.get('retry-after')), answered);
        if (!retryable) break;
        wait = Math.min(Number(res.headers.get('retry-after') ?? 0) * 1000 || 2000 * (attempt + 1), 20_000);
      } catch (error) {
        if (abort?.aborted) throw new Error('cancelled');
        lastError = error;
        wait = 1500 * (attempt + 1);
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  private async post(url: string, headers: Record<string, string>, body: unknown, abort?: AbortSignal): Promise<any> {
    return JSON.parse(await this.postText(url, headers, body, abort));
  }

  private async anthropic(req: Req): Promise<Completion> {
    const messages: any[] = [];
    for (const m of req.messages) {
      if (m.role === 'user') messages.push({ role: 'user', content: m.text });
      else if (m.role === 'assistant') {
        const content: any[] = [];
        if (m.text) content.push({ type: 'text', text: m.text });
        for (const c of m.toolCalls) content.push({ type: 'tool_use', id: c.id, name: c.name, input: c.args ?? {} });
        // An assistant turn with no text and no tool call is invalid (`content: []` is a 400): it is left out of the request.
        if (content.length) messages.push({ role: 'assistant', content });
      } else {
        messages.push({ role: 'user', content: m.results.map(r => ({ type: 'tool_result', tool_use_id: r.id, content: r.content, is_error: r.isError })) });
      }
    }
    const body: any = {
      model: this.model,
      max_tokens: this.route.maxTokens,
      system: this.system(req),
      messages,
      tools: req.tools.map(t => ({ name: t.name, description: t.description, input_schema: t.parameters })),
    };
    if (req.forceTool) body.tool_choice = { type: 'tool', name: req.forceTool };
    else if (req.choiceNone) body.tool_choice = { type: 'none' };
    const headers = routeHeaders(this.route, req.session);
    const res = await this.post(`${this.route.baseUrl}/v1/messages`, headers, body, req.signal);
    const blocks: any[] = Array.isArray(res.content) ? res.content : [];
    return {
      text: blocks.filter(b => b.type === 'text').map(b => b.text).join('\n'),
      toolCalls: blocks.filter(b => b.type === 'tool_use').map(b => ({ id: b.id, name: b.name, args: b.input })),
      stop: res.stop_reason ?? '',
      usage: { input: (res.usage?.input_tokens ?? 0) + (res.usage?.cache_read_input_tokens ?? 0) + (res.usage?.cache_creation_input_tokens ?? 0), output: res.usage?.output_tokens ?? 0 },
    };
  }

  private async openai(req: Req): Promise<Completion> {
    const messages: any[] = [{ role: 'system', content: this.system(req) }];
    for (const m of req.messages) {
      if (m.role === 'user') messages.push({ role: 'user', content: m.text });
      else if (m.role === 'assistant') {
        // An assistant message with no text and no tool call is invalid: it is left out of the request.
        if (!m.text && m.toolCalls.length === 0) continue;
        const msg: any = { role: 'assistant', content: m.text || null };
        if (m.toolCalls.length) msg.tool_calls = m.toolCalls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) } }));
        messages.push(msg);
      } else {
        for (const r of m.results) messages.push({ role: 'tool', tool_call_id: r.id, content: r.content });
      }
    }
    const body: any = {
      model: this.model,
      max_tokens: this.route.maxTokens,
      messages,
      tools: req.tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })),
    };
    if (req.forceTool) body.tool_choice = { type: 'function', function: { name: req.forceTool } };
    else if (req.choiceNone) body.tool_choice = 'none';
    const headers = routeHeaders(this.route, req.session);
    const res = await this.post(`${this.route.baseUrl}/chat/completions`, headers, body, req.signal);
    const choice = res.choices?.[0] ?? {};
    const msg = choice.message ?? {};
    const toolCalls: ToolCall[] = (msg.tool_calls ?? []).map((c: any, i: number) => {
      let args: unknown = {};
      try {
        args = typeof c.function?.arguments === 'string' ? JSON.parse(c.function.arguments || '{}') : (c.function?.arguments ?? {});
      } catch {
        args = { __unparsable: String(c.function?.arguments ?? '') };
      }
      return { id: c.id ?? `call_${i}`, name: c.function?.name ?? '', args };
    });
    return {
      text: typeof msg.content === 'string' ? msg.content : '',
      toolCalls,
      stop: choice.finish_reason ?? '',
      usage: { input: res.usage?.prompt_tokens ?? 0, output: res.usage?.completion_tokens ?? 0 },
    };
  }
}

/** The system prompt with the call rule of this request: a tool that must be called, or no tool at all. */
function withRule(text: string, req: Req): string {
  if (req.mustCall) return `${text}\n\nYou must call the ${req.mustCall} tool now.`;
  if (req.mustNotCall) return `${text}\n\nDo not call a tool now. Answer in text with what you have.`;
  return text;
}

/**
 * One line for a failed stream: the event type, the HTTP status and the error code when
 * the upstream sends them, then its message. The upstream puts the error in `response.error`, in
 * `error` or at the top of the event, so all three are read. With no message, the raw event shows.
 */
export function describeStreamFailure(event: any): string {
  const { message, code, status } = streamFailureFields(event);
  const head = [String(event?.type ?? 'error'), status !== undefined ? String(status) : '', code ? `(${code})` : ''].filter(Boolean).join(' ');
  return `Model stream failed: ${head}: ${message || JSON.stringify(event)}`.slice(0, 600);
}

function streamFailureFields(event: any): { message: string; code: string; status?: number } {
  const err = [event?.response?.error, event?.error, event].find(e => e && typeof e === 'object' && (e.message || e.code)) ?? {};
  const message = typeof err.message === 'string' ? err.message : '';
  const code = [err.code, err.type].find(c => typeof c === 'string' && c && c !== event?.type) ?? '';
  const status = event?.status ?? event?.status_code ?? err.status ?? err.status_code;
  return { message, code, status: typeof status === 'number' ? status : undefined };
}
