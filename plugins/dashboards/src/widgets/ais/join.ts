/*
 * The join behind the AIS widget. Four panels of the AIS source say different things about the
 * same identities: `limits` (one row for each identity and limit window), `identities` (the login
 * state), `pools` (or legacy `claude-swap`, the pool members and their providers) and `agents`
 * (the sessions that run). The join runs in the browser. It needs no server change.
 *
 * The result is a list of groups. A pool is a group with its provider sections and member
 * identities. Every identity that is in no pool goes into a group named by its real provider.
 * There is no "Other" group, no top-N cut and no "+N more": every identity of every panel appears
 * once in its pool or provider group.
 */
import type { PanelModel, PanelRow, PanelStatus, Stat } from '../panels/model';
import { orderLimits } from '../panels/rowGroups';
import { agentCount, agentTable, GATEWAY_SOURCES } from './agents';

export interface AisLimit {
  /** The window name, for example "5-hour" or "Weekly". */
  name: string;
  value: string;
  fraction?: number;
  status: PanelStatus;
  /** Absolute used and limit values, when the source gives them (row meta `used` and `limit`). */
  used?: number;
  cap?: number;
  /** When the window resets, as the source wrote it (row meta `resetsAt`). */
  resetsAt?: string;
}

/** One limit window of a pool, summed over the members that report it. */
export interface AisJointLimit extends AisLimit {
  /** The members that report this window. */
  reporting: number;
  /** `absolute` when every reporting member gave used and limit values, else `share`. */
  basis: 'share' | 'absolute';
}

/** The joint usage of a pool: one value for each limit window, over all members. */
export interface AisJoint {
  /** The members of the pool. */
  members: number;
  /** The members that report at least one window. */
  reporting: number;
  limits: AisJointLimit[];
  /** The joint status: the worst of the joint windows. Model windows do not count. */
  status: PanelStatus;
}

export interface AisLogin {
  status: PanelStatus;
  /** The word for the state: "Logged in", "Expiring" or "Expired". */
  word: string;
  detail: string;
}

export interface AisIdentity {
  /** One key for the identity across the panels. */
  key: string;
  name: string;
  /** The real provider name, for example "Anthropic". */
  provider: string;
  login?: AisLogin;
  limits: AisLimit[];
  /** The name of the pool, when the identity is a member of one. */
  pool?: string;
  /** The registry marks the identity as the active member of its pool. */
  active: boolean;
  /** False when the identity is marked as not allowed in its pool. */
  allowed?: boolean;
  /**
   * The gateway really serves the identity now: the agents data names it for its gateway-routed
   * pool. Absent when the agents data says nothing about the pool.
   */
  serving?: boolean;
  /** The worst status of the login state and the limits. Model windows do not count. */
  status: PanelStatus;
  /** The raw link of the first row that names the identity. The widget maps it to a dashboard tab. */
  link?: string;
}

/** One provider inside a pool, with its members and its own joint usage. */
export interface AisPoolProvider {
  key: string;
  providerId: string;
  title: string;
  members: AisIdentity[];
  active?: string;
  serving?: string[];
  joint: AisJoint;
  link?: string;
}

export interface AisGroup {
  key: string;
  kind: 'pool' | 'provider';
  title: string;
  members: AisIdentity[];
  /** The providers inside a pool, in first-seen order. */
  providers?: AisPoolProvider[];
  /** The name of the registry active member of a pool. */
  active?: string;
  /**
   * The members that a gateway-routed pool really serves now, from the agents data (the member the
   * gateway served last). Absent when the agents data does not name one. It can differ from `active`:
   * the gateway picks a member for each request, so the registry value can be old.
   */
  serving?: string[];
  /**
   * The limits of a pool: the limits of the member that it serves now (the worst one, when it
   * serves several), else the limits of its registry active member. Work goes through that member,
   * so its windows decide what the pool can do now. A pool with no such member has none.
   */
  poolLimits?: AisLimit[];
  /** The member whose limits `poolLimits` holds. */
  poolLimitsOf?: string;
  /** The worst status of the pool limits. */
  poolStatus?: PanelStatus;
  /** The joint usage of all members, for each limit window. */
  joint?: AisJoint;
  link?: string;
}

export interface AisModel {
  groups: AisGroup[];
  /** Every limit name once, in display order. */
  limits: string[];
  stats: Stat[];
  /** The indexes of `stats` that hold a name and not a number. */
  textTiles: number[];
  summary: string;
  /** The login states in one line, for example "20 logged in, 1 expiring, 2 expired". Empty without login data. */
  loginSummary: string;
  status: PanelStatus;
  identityCount: number;
}

export interface AisPanels {
  limits?: PanelModel | null;
  identities?: PanelModel | null;
  pools?: PanelModel | null;
  swap?: PanelModel | null;
  agents?: PanelModel | null;
}

/** The identity provider keys that the login panel uses, and the provider names that the limits panel uses. */
export const LIMIT_PROVIDER: Record<string, string> = {
  claude: 'anthropic',
  claudecode: 'anthropic',
  codex: 'openai',
  chatgpt: 'openai',
  grok: 'xai',
  kimi: 'kimi',
  zai: 'zai',
  opencode: 'opencodego',
  ali: 'alibaba',
  qwen: 'alibaba',
  gemini: 'google',
  google: 'google',
  googleone: 'google',
  googleoneai: 'google',
  subq: 'subq',
};

/** The real provider name for each key of the login panel. */
export const PROVIDER_NAME: Record<string, string> = {
  claude: 'Anthropic',
  codex: 'OpenAI',
  grok: 'xAI',
  kimi: 'Kimi',
  zai: 'Z.ai',
  opencode: 'OpenCode Go',
  pi: 'Pi',
  gemini: 'Google',
  google: 'Google',
  googleone: 'Google One AI',
  googleoneai: 'Google One AI',
  subq: 'SubQ',
};

const RANK: Record<PanelStatus, number> = { ok: 0, unknown: 1, warn: 2, crit: 3 };
export const worse = (a: PanelStatus, b: PanelStatus): PanelStatus => (RANK[b] > RANK[a] ? b : a);

/** The joint thresholds: the share of a window at which the pool shows a warning or is critical. */
export const JOINT_WARN = 0.8;
export const JOINT_CRIT = 0.95;
export const jointStatus = (fraction: number): PanelStatus =>
  fraction >= JOINT_CRIT ? 'crit' : fraction >= JOINT_WARN ? 'warn' : 'ok';

/**
 * A model window is a limit for one model, such as "Weekly (Fable)": its name ends with the model
 * in brackets. The AIS source has no model field, so the name is the only sign. A model window
 * stays visible, but it never counts towards the total of an identity, a pool or the widget.
 */
export const isModelLimit = (name: string): boolean => /\([^()]+\)\s*$/.test(name);

/** The windows that count towards a total: every window that is not a model window. */
export const overallLimits = <T extends { name: string }>(limits: ReadonlyArray<T>): T[] =>
  limits.filter(l => !isModelLimit(l.name));

const unit = (f: number): number => Math.min(1, Math.max(0, f));
const percent = (f: number): string => `${Math.round(unit(f) * 100)}%`;

/** The earliest valid time of a list of times as written, or undefined. */
function earliest(times: ReadonlyArray<string | undefined>): string | undefined {
  let best: { at: number; raw: string } | undefined;
  for (const raw of times) {
    if (raw === undefined) continue;
    const at = Date.parse(raw);
    if (Number.isFinite(at) && (!best || at < best.at)) best = { at, raw };
  }
  return best?.raw;
}

/**
 * The joint usage of the members of a pool. For each window, only the members that report it count.
 * With used and limit values on every reporting member the joint value is sum(used) / sum(limit).
 * Else every member is one equal unit of capacity and the joint value is the mean of the shares.
 * The reset is the earliest one of the reporting members: that window frees capacity first.
 */
export function jointLimits(members: ReadonlyArray<AisIdentity>): AisJoint {
  const names: string[] = [];
  for (const m of members)
    for (const l of m.limits)
      if (l.fraction !== undefined && !names.includes(l.name)) names.push(l.name);
  const limits: AisJointLimit[] = [];
  for (const name of orderLimits(names)) {
    const own = members
      .map(m => m.limits.find(l => l.name === name))
      .filter((l): l is AisLimit => l !== undefined && l.fraction !== undefined);
    const absolute = own.every(l => l.used !== undefined && l.cap !== undefined && l.cap > 0);
    const fraction = absolute
      ? unit(own.reduce((s, l) => s + (l.used ?? 0), 0) / own.reduce((s, l) => s + (l.cap ?? 0), 0))
      : unit(own.reduce((s, l) => s + unit(l.fraction ?? 0), 0) / own.length);
    limits.push({
      name,
      value: percent(fraction),
      fraction,
      status: jointStatus(fraction),
      resetsAt: earliest(own.map(l => l.resetsAt)),
      reporting: own.length,
      basis: absolute ? 'absolute' : 'share',
    });
  }
  return {
    members: members.length,
    reporting: members.filter(m => m.limits.some(l => l.fraction !== undefined)).length,
    limits,
    status:
      overallLimits(limits).length === 0
        ? 'unknown'
        : overallLimits(limits).reduce<PanelStatus>((s, l) => worse(s, l.status), 'ok'),
  };
}

const canon = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const providerId = (s: string): string => LIMIT_PROVIDER[canon(s)] ?? canon(s);
const capital = (s: string): string => (s === '' ? s : s[0].toUpperCase() + s.slice(1));

/** "Provider / name" as two parts. A label with no separator has no provider. */
export function splitLabel(label: string): { provider: string; name: string } {
  const at = label.indexOf(' / ');
  return at < 0
    ? { provider: '', name: label.trim() }
    : { provider: label.slice(0, at).trim(), name: label.slice(at + 3).trim() };
}

/** "Pool / Provider / name" as three parts, or "Pool / name" when the label has two parts. */
function splitPoolLabel(label: string): { pool: string; provider: string; name: string } {
  const parts = label.split(' / ').map(s => s.trim());
  if (parts.length >= 3) {
    return { pool: parts[0], provider: parts[1], name: parts.slice(2).join(' / ') };
  }
  if (parts.length === 2) {
    return { pool: parts[0], provider: '', name: parts[1] };
  }
  return { pool: '', provider: '', name: label.trim() };
}

const keyOf = (provider: string, name: string): string => `${providerId(provider)}/${canon(name)}`;

/** The name of a limit from a swap or pool detail such as "Active, weekly". */
function swapLimitName(detail: string): string {
  const part = detail.split(',')[1]?.trim() ?? '';
  return part === '' ? 'Weekly' : capital(part);
}

interface Draft extends AisIdentity {
  order: number;
}

interface PoolMemberEntry {
  draft: Draft;
  active: boolean;
  allowed: boolean;
  order: number;
  link?: string;
}

interface PoolProviderBucket {
  providerId: string;
  title: string;
  link?: string;
  active?: string;
  members: PoolMemberEntry[];
}

interface PoolBucket {
  name: string;
  link?: string;
  providers: PoolProviderBucket[];
}

interface ServingRecord {
  pool: string;
  identity: string;
  providerId?: string;
}

/** The number in a stat value such as "98", or 0. */
const count = (v: string): number => {
  const n = Number(v.replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

const statValue = (panel: PanelModel | null | undefined, label: string): Stat | undefined =>
  panel?.stats.find(s => s.label.toLowerCase() === label.toLowerCase());

export function joinAis(panels: AisPanels): AisModel {
  const drafts = new Map<string, Draft>();
  const ensure = (provider: string, name: string, link: string | undefined): Draft => {
    const key = keyOf(provider, name);
    let d = drafts.get(key);
    if (!d) {
      d = {
        key,
        name,
        provider,
        limits: [],
        active: false,
        status: 'ok',
        link,
        order: drafts.size,
      };
      drafts.set(key, d);
    }
    if (!d.link && link) d.link = link;
    return d;
  };

  // The real provider name of a limits row wins over the short key of a login row.
  const limitRows: PanelRow[] = panels.limits?.rows ?? [];
  for (const row of limitRows) {
    const { provider, name } = splitLabel(row.label);
    const d = ensure(provider, name, row.link);
    d.provider = provider || d.provider;
    const used = Number(row.meta?.used);
    const cap = Number(row.meta?.limit);
    d.limits.push({
      name: row.detail === '' ? 'Value' : row.detail,
      value: row.value,
      fraction: row.fraction,
      status: row.status,
      ...(row.meta?.used !== undefined && Number.isFinite(used) ? { used } : {}),
      ...(row.meta?.limit !== undefined && Number.isFinite(cap) ? { cap } : {}),
      ...(row.meta?.resetsAt ? { resetsAt: row.meta.resetsAt } : {}),
    });
  }

  for (const row of panels.identities?.rows ?? []) {
    const { provider, name } = splitLabel(row.label);
    const existing = drafts.get(keyOf(provider, name));
    const d = existing ?? ensure(provider, name, row.link);
    // A login-only identity has the short key as provider, so it gets the real name.
    if (!existing) d.provider = PROVIDER_NAME[canon(provider)] ?? capital(provider);
    d.login = { status: row.status, word: row.value || row.detail, detail: row.detail };
  }

  // The pool members. Prefer the multi-provider `pools` panel when present, else fall back to `claude-swap`.
  const poolPanel =
    panels.pools !== undefined && panels.pools !== null ? panels.pools : panels.swap;
  const fromPools = panels.pools !== undefined && panels.pools !== null;
  const poolBuckets: PoolBucket[] = [];
  const poolByName = new Map<string, PoolBucket>();
  const inAnyPool = new Set<string>();
  let memberSeq = 0;

  const addPoolMember = (args: {
    pool: string;
    providerKey: string;
    providerTitle: string;
    name: string;
    active: boolean;
    allowed: boolean;
    row: PanelRow;
  }): void => {
    const { pool, providerKey, providerTitle, name, active, allowed, row } = args;
    if (pool === '' || name === '') return;
    let bucket = poolByName.get(pool);
    if (!bucket) {
      bucket = { name: pool, link: row.link, providers: [] };
      poolByName.set(pool, bucket);
      poolBuckets.push(bucket);
    }
    const pid = providerId(providerKey);
    let prov = bucket.providers.find(p => p.providerId === pid);
    if (!prov) {
      prov = { providerId: pid, title: providerTitle, link: row.link, members: [] };
      bucket.providers.push(prov);
    }
    const existing = drafts.get(keyOf(providerKey, name));
    const d = existing ?? ensure(providerKey, name, row.link);
    if (!existing) d.provider = PROVIDER_NAME[canon(providerKey)] ?? providerTitle;
    if (d.limits.length === 0 && row.fraction !== undefined) {
      d.limits.push({
        name: swapLimitName(row.detail),
        value: row.value,
        fraction: row.fraction,
        status: row.status,
      });
    }
    inAnyPool.add(d.key);
    if (active && !prov.active) prov.active = d.name;
    if (!prov.members.some(m => m.draft.key === d.key)) {
      prov.members.push({
        draft: d,
        active,
        allowed,
        order: memberSeq++,
        link: row.link,
      });
    }
  };

  if (fromPools) {
    for (const row of panels.pools?.rows ?? []) {
      const split = splitPoolLabel(row.label);
      const pool = row.meta?.pool?.trim() || split.pool;
      const metaProv = row.meta?.provider?.trim() || '';
      const tool = row.meta?.tool?.trim() || '';
      const effectiveProv = metaProv || split.provider || tool || 'Anthropic';
      const pid = providerId(effectiveProv);
      const providerTitle =
        (split.provider && providerId(split.provider) === pid ? split.provider : '') ||
        PROVIDER_NAME[canon(effectiveProv)] ||
        capital(effectiveProv);
      const name = row.meta?.identity?.trim() || split.name;
      const active =
        row.meta?.active !== undefined ? row.meta.active === 'true' : /^active\b/i.test(row.detail);
      const allowed =
        row.meta?.allowed !== undefined
          ? row.meta.allowed !== 'false'
          : !/^not allowed\b/i.test(row.detail);
      addPoolMember({
        pool,
        providerKey: effectiveProv,
        providerTitle,
        name,
        active,
        allowed,
        row,
      });
    }
  } else {
    for (const row of panels.swap?.rows ?? []) {
      const { provider: pool, name } = splitLabel(row.label);
      const active = /^active\b/i.test(row.detail);
      const allowed = !/^not allowed\b/i.test(row.detail);
      addPoolMember({
        pool,
        providerKey: 'Anthropic',
        providerTitle: 'Claude',
        name,
        active,
        allowed,
        row,
      });
    }
  }

  for (const d of drafts.values()) {
    d.status = overallLimits(d.limits).reduce<PanelStatus>(
      (s, l) => worse(s, l.status),
      d.login?.status ?? 'ok'
    );
  }

  const all = Array.from(drafts.values());
  const bySeverity = (a: Draft, b: Draft): number =>
    RANK[b.status] - RANK[a.status] || a.order - b.order;

  // The members that the gateway really serves, with provider when `tool` is present.
  const servingRecords: ServingRecord[] = [];
  for (const a of agentTable(panels.agents) ?? []) {
    if (!GATEWAY_SOURCES.includes(a.source) || a.pool === null || a.identity === null) continue;
    const tool = a.tool.trim();
    servingRecords.push({
      pool: a.pool,
      identity: a.identity,
      providerId: tool !== '' ? providerId(tool) : undefined,
    });
  }

  const groups: AisGroup[] = poolBuckets.map(bucket => {
    const pool = bucket.name;
    const poolServing = servingRecords.filter(r => canon(r.pool) === canon(pool));
    const providers: AisPoolProvider[] = bucket.providers.map(prov => {
      const matched = poolServing.filter(r => {
        if (
          r.providerId !== undefined &&
          bucket.providers.some(p => p.providerId === r.providerId)
        ) {
          return r.providerId === prov.providerId;
        }
        return prov.members.some(e => canon(e.draft.name) === canon(r.identity));
      });
      const provServing: string[] | undefined =
        matched.length > 0
          ? matched.reduce<string[]>((acc, r) => {
              const resolved =
                prov.members.find(e => canon(e.draft.name) === canon(r.identity))?.draft.name ??
                r.identity;
              if (!acc.some(n => canon(n) === canon(resolved))) acc.push(resolved);
              return acc;
            }, [])
          : undefined;

      const decorated = prov.members.map(entry => {
        const identity: AisIdentity = {
          ...entry.draft,
          pool,
          active: entry.active,
          allowed: entry.allowed,
          ...(entry.link && !entry.draft.link ? { link: entry.link } : {}),
        };
        if (provServing) {
          identity.serving = provServing.some(n => canon(n) === canon(identity.name));
        }
        return { identity, order: entry.order };
      });

      decorated.sort(
        (a, b) =>
          Number(b.identity.serving ?? false) - Number(a.identity.serving ?? false) ||
          Number(b.identity.active) - Number(a.identity.active) ||
          Number(b.identity.allowed !== false) - Number(a.identity.allowed !== false) ||
          a.order - b.order
      );
      const members = decorated.map(x => x.identity);
      return {
        key: `pool:${pool}:${prov.providerId}`,
        providerId: prov.providerId,
        title: prov.title,
        members,
        active: prov.active,
        serving: provServing,
        joint: jointLimits(members),
        link: prov.link,
      };
    });

    const members = providers.flatMap(p => p.members);
    const seenServing = new Set<string>();
    const serving: string[] | undefined =
      poolServing.length > 0
        ? poolServing.reduce<string[]>((acc, r) => {
            const prov =
              r.providerId !== undefined
                ? providers.find(p => p.providerId === r.providerId)
                : undefined;
            const resolved =
              (prov?.members ?? members).find(m => canon(m.name) === canon(r.identity))?.name ??
              r.identity;
            const dedupeKey = `${prov?.providerId ?? r.providerId ?? ''}/${canon(resolved)}`;
            if (!seenServing.has(dedupeKey)) {
              seenServing.add(dedupeKey);
              acc.push(resolved);
            }
            return acc;
          }, [])
        : undefined;

    const registry = members.find(m => m.active);
    // The pool windows are those of the member that it serves now. With several, the one in the
    // worst state decides what the pool can do. With none, the registry active member decides.
    const serves = members.filter(m => m.serving && m.limits.length > 0);
    const limitsOf =
      serves.reduce<AisIdentity | undefined>(
        (best, m) => (best === undefined || RANK[m.status] > RANK[best.status] ? m : best),
        undefined
      ) ?? registry;
    return {
      key: `pool:${pool}`,
      kind: 'pool',
      title: pool,
      members,
      providers,
      active: providers.find(p => p.active)?.active,
      serving,
      poolLimits: limitsOf?.limits,
      poolLimitsOf: limitsOf?.name,
      poolStatus: limitsOf
        ? overallLimits(limitsOf.limits).reduce<PanelStatus>((s, l) => worse(s, l.status), 'ok')
        : undefined,
      joint: jointLimits(members),
      link: bucket.link,
    };
  });

  const providerOrder: string[] = [];
  for (const d of all) {
    if (inAnyPool.has(d.key)) continue;
    const id = providerId(d.provider);
    if (!providerOrder.includes(id)) providerOrder.push(id);
  }
  for (const id of providerOrder) {
    const members = all.filter(d => !inAnyPool.has(d.key) && providerId(d.provider) === id);
    groups.push({
      key: `provider:${id}`,
      kind: 'provider',
      title: members[0].provider || 'No provider',
      members: members.sort(bySeverity),
      link: members[0].link,
    });
  }

  const names: string[] = [];
  for (const d of all) for (const l of d.limits) if (!names.includes(l.name)) names.push(l.name);
  const limits = orderLimits(names);

  // Stat tiles: sessions, the login states, the pools and the active member of each pool.
  const stats: Stat[] = [];
  const textTiles: number[] = [];
  // The same count as the agents sunburst (see `agentCount`): no helper process, one per agent.
  if (panels.agents) {
    const running = agentCount(panels.agents);
    // An unreadable gateway gives "unavailable", never 0 and never a count of rows.
    stats.push(
      running === null
        ? { label: 'Sessions', value: 'unavailable', status: 'crit' }
        : { label: 'Sessions', value: String(running), status: 'ok' }
    );
  }
  if (panels.identities) {
    for (const label of ['Logged in', 'Expiring', 'Expired', 'Logged out']) {
      const s = statValue(panels.identities, label);
      if (!s) continue;
      // The logged out tile only shows when it has something to say.
      if (label === 'Logged out' && count(s.value) === 0) continue;
      stats.push({ label, value: s.value, status: s.status });
    }
  }
  if (poolBuckets.length > 0) {
    const poolsStat = statValue(poolPanel, 'Pools');
    stats.push({
      label: 'Pools',
      value: poolsStat?.value ?? String(poolBuckets.length),
      status: 'ok',
    });
    for (const group of groups.filter(g => g.kind === 'pool')) {
      const pool = group.title;
      if (group.serving) {
        // The member that the gateway really serves wins over the registry active member. The tile
        // is a number, like the other tiles, so it is never cut. The names are on the pool line and
        // on the member rows.
        stats.push({
          label: poolBuckets.length === 1 ? 'Serving' : `Serving in ${pool}`,
          value: String(group.serving.length),
          status: group.serving.length > 0 ? 'ok' : 'warn',
        });
        continue;
      }
      // No serving data: the tile names the registry active member.
      textTiles.push(stats.length);
      stats.push({
        label: poolBuckets.length === 1 ? 'Active member' : `Active in ${pool}`,
        value: group.active ?? 'None',
        status: group.active ? 'ok' : 'warn',
      });
    }
  }

  const status = all.reduce<PanelStatus>((s, d) => worse(s, d.status), 'ok');
  const sessions = stats.find(s => s.label === 'Sessions');
  const bits: string[] = [];
  if (sessions)
    bits.push(sessions.status === 'crit' ? 'sessions unavailable' : `${sessions.value} sessions`);
  bits.push(`${all.length} identities`);
  if (poolBuckets.length > 0)
    bits.push(`${poolBuckets.length} ${poolBuckets.length === 1 ? 'pool' : 'pools'}`);
  const loginBits = ['Logged in', 'Expiring', 'Expired', 'Logged out']
    .map(label => ({ label, s: statValue(panels.identities, label) }))
    .filter(x => x.s && (x.label !== 'Logged out' || count(x.s.value) > 0))
    .map(x => `${x.s?.value} ${x.label.toLowerCase()}`);
  return {
    groups,
    limits,
    stats,
    textTiles,
    summary: bits.join(', '),
    loginSummary: loginBits.join(', '),
    status,
    identityCount: all.length,
  };
}
