export const CONFIG_KEY = 'browser-profiles';

/* ---------- settings ---------- */

export interface Settings {
  /** Namespace of the browser-profiles launcher Service. */
  namespace: string;
  /** Name of the browser-profiles launcher Service. */
  service: string;
  /** Service port (number or port name). */
  port: string;
  /** Seconds between automatic refreshes (2 to 300). */
  refreshSeconds: number;
  /** Query string appended to proxied VNC iframe URLs. */
  vncQuery: string;
}

export const DEFAULT_SETTINGS: Settings = {
  namespace: 'chrome-mcp',
  service: 'chrome-mcp-launcher',
  port: '8080',
  refreshSeconds: 10,
  vncQuery: 'autoconnect=true&resize=scale',
};

export function resolveSettings(
  stored: Partial<Settings> | undefined,
  defaults: Partial<Settings> | undefined
): Settings {
  const blank = (v: unknown) =>
    v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
  const pick = <K extends keyof Settings>(key: K): Settings[K] => {
    const s = stored?.[key];
    const d = defaults?.[key];
    if (!blank(s)) return s as Settings[K];
    if (!blank(d)) return d as Settings[K];
    return DEFAULT_SETTINGS[key];
  };
  const rawRefresh = Number(pick('refreshSeconds'));
  const refreshSeconds = Number.isFinite(rawRefresh)
    ? Math.min(300, Math.max(2, Math.round(rawRefresh)))
    : DEFAULT_SETTINGS.refreshSeconds;
  return {
    namespace: String(pick('namespace')).trim(),
    service: String(pick('service')).trim(),
    port: String(pick('port')).trim(),
    refreshSeconds,
    vncQuery: String(pick('vncQuery')).trim().replace(/^\?/, ''),
  };
}

/** Base Kubernetes API service-proxy path for the launcher Service. */
export function proxyBaseUrl(s: Settings): string {
  const e = encodeURIComponent;
  const ns = s.namespace || DEFAULT_SETTINGS.namespace;
  const svc = s.service || DEFAULT_SETTINGS.service;
  const port = s.port || DEFAULT_SETTINGS.port;
  return `/api/v1/namespaces/${e(ns)}/services/http:${e(svc)}:${e(port)}/proxy`;
}

/** Kubernetes service-proxy URL for a launcher API path. */
export function backendUrl(s: Settings, path: string): string {
  const normalised = path.startsWith('/') ? path : `/${path}`;
  return `${proxyBaseUrl(s)}${normalised}`;
}

/* ---------- domain types ---------- */

export type VpnExitStatus = 'connected' | 'degraded' | 'disconnected' | 'direct';

export interface VpnExit {
  id: string;
  label: string;
  status: VpnExitStatus;
  publicIp?: string;
  country?: string;
  city?: string;
  dedicated?: boolean;
  routedDomains: string[];
}

export type ProfileStatus = 'idle' | 'starting' | 'running' | 'stopping' | 'error';

export type AttentionKind = 'captcha' | 'login_wall' | 'bot_wall' | 'manual_vnc';

export type SolverState = 'pending' | 'solving' | 'needs_human' | 'cleared';

export interface ProfileAttention {
  kind: AttentionKind;
  reason: string;
  url?: string;
  reportedBy: string;
  solverState: SolverState;
  since: string;
  expiresAt?: string;
}

export interface ActiveClient {
  holder: string;
  clientType?: string;
  reason?: string;
  acquiredAt: string;
  expiresAt: string;
}

export interface BrowserProfile {
  name: string;
  deployment: string;
  namespace: string;
  profileType: string;
  networkMode: string;
  bindingName?: string;
  status: ProfileStatus;
  desiredReplicas: number;
  readyReplicas: number;
  podName?: string;
  nodeName?: string;
  podPhase?: string;
  cpuMillicores: number;
  memoryBytes: number;
  activeClients: ActiveClient[];
  lastUsedAt: string | null;
  idleTimeoutSeconds: number;
  idleShutdownAt: string | null;
  vncUrl: string | null;
  vncProxyPath?: string | null;
  vpnExit?: string | null;
  vpnStatus?: string | null;
  vpnCountry?: string | null;
  vpnPublicIp?: string | null;
  vpnRoutedDomains?: string[];
  attention: ProfileAttention | null;
  managed: boolean;
}

export interface ProfilesSummary {
  total: number;
  running: number;
  starting: number;
  idle: number;
  needsHuman: number;
  totalCpuMillicores: number;
  totalMemoryBytes: number;
  totalActiveLeases: number;
}

export interface ProfilesResponse {
  generatedAt: string | null;
  launcherVersion: string | null;
  summary: ProfilesSummary;
  vpnExits: VpnExit[];
  profiles: BrowserProfile[];
}

/* ---------- parsing ---------- */

const VALID_VPN_STATUSES: ReadonlySet<string> = new Set([
  'connected',
  'degraded',
  'disconnected',
  'direct',
]);

const VALID_PROFILE_STATUSES: ReadonlySet<string> = new Set([
  'idle',
  'starting',
  'running',
  'stopping',
  'error',
]);

const VALID_ATTENTION_KINDS: ReadonlySet<string> = new Set([
  'captcha',
  'login_wall',
  'bot_wall',
  'manual_vnc',
]);

const VALID_SOLVER_STATES: ReadonlySet<string> = new Set([
  'pending',
  'solving',
  'needs_human',
  'cleared',
]);

const asStr = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

const asOptStr = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim() : undefined;

const asNum = (v: unknown, fallback = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const asStrArray = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((item): item is string => typeof item === 'string' && !!item.trim()) : [];

function parseVpnExit(raw: unknown): VpnExit | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const id = asStr(o.id);
  if (!id) return null;
  const rawStatus = typeof o.status === 'string' ? o.status : 'disconnected';
  const status: VpnExitStatus = VALID_VPN_STATUSES.has(rawStatus)
    ? (rawStatus as VpnExitStatus)
    : 'disconnected';
  return {
    id,
    label: asStr(o.label) || id,
    status,
    publicIp: asOptStr(o.publicIp),
    country: asOptStr(o.country),
    city: asOptStr(o.city),
    dedicated: typeof o.dedicated === 'boolean' ? o.dedicated : undefined,
    routedDomains: asStrArray(o.routedDomains),
  };
}

function parseAttention(raw: unknown): ProfileAttention | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const rawKind = typeof o.kind === 'string' ? o.kind : '';
  const rawSolver = typeof o.solverState === 'string' ? o.solverState : '';
  const kind: AttentionKind = VALID_ATTENTION_KINDS.has(rawKind)
    ? (rawKind as AttentionKind)
    : 'manual_vnc';
  const solverState: SolverState = VALID_SOLVER_STATES.has(rawSolver)
    ? (rawSolver as SolverState)
    : 'needs_human';
  return {
    kind,
    reason: asStr(o.reason) || 'Human attention requested',
    url: asOptStr(o.url),
    reportedBy: asStr(o.reportedBy) || 'unknown',
    solverState,
    since: asStr(o.since) || '',
    expiresAt: asOptStr(o.expiresAt),
  };
}

function parseActiveClient(raw: unknown): ActiveClient | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const holder = asStr(o.holder);
  if (!holder) return null;
  return {
    holder,
    clientType: asOptStr(o.clientType),
    reason: asOptStr(o.reason),
    acquiredAt: asStr(o.acquiredAt) || '',
    expiresAt: asStr(o.expiresAt) || '',
  };
}

function parseProfile(raw: unknown): BrowserProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const name = asStr(o.name);
  if (!name) return null;
  const rawStatus = typeof o.status === 'string' ? o.status : 'idle';
  const status: ProfileStatus = VALID_PROFILE_STATUSES.has(rawStatus)
    ? (rawStatus as ProfileStatus)
    : 'idle';
  const activeClients = Array.isArray(o.activeClients)
    ? o.activeClients.map(parseActiveClient).filter((c): c is ActiveClient => c !== null)
    : [];
  const vpnRoutedDomains = asStrArray(o.vpnRoutedDomains);
  return {
    name,
    deployment: asStr(o.deployment) || name,
    namespace: asStr(o.namespace) || DEFAULT_SETTINGS.namespace,
    profileType: asStr(o.profileType) || 'chromium',
    networkMode: asStr(o.networkMode) || 'direct',
    bindingName: asOptStr(o.bindingName),
    status,
    desiredReplicas: asNum(o.desiredReplicas, 0),
    readyReplicas: asNum(o.readyReplicas, 0),
    podName: asOptStr(o.podName),
    nodeName: asOptStr(o.nodeName),
    podPhase: asOptStr(o.podPhase),
    cpuMillicores: Math.max(0, asNum(o.cpuMillicores, 0)),
    memoryBytes: Math.max(0, asNum(o.memoryBytes, 0)),
    activeClients,
    lastUsedAt: asStr(o.lastUsedAt),
    idleTimeoutSeconds: Math.max(0, asNum(o.idleTimeoutSeconds, 0)),
    idleShutdownAt: asStr(o.idleShutdownAt),
    vncUrl: asStr(o.vncUrl),
    vncProxyPath: asStr(o.vncProxyPath),
    vpnExit: asStr(o.vpnExit),
    vpnStatus: asStr(o.vpnStatus),
    vpnCountry: asStr(o.vpnCountry),
    vpnPublicIp: asStr(o.vpnPublicIp),
    vpnRoutedDomains: vpnRoutedDomains.length > 0 ? vpnRoutedDomains : undefined,
    attention: parseAttention(o.attention),
    managed: typeof o.managed === 'boolean' ? o.managed : true,
  };
}

export function needsHumanAttention(profile: BrowserProfile): boolean {
  return profile.attention?.solverState === 'needs_human';
}

export function parseProfilesResponse(json: unknown): ProfilesResponse {
  const o = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
  const profiles = Array.isArray(o.profiles)
    ? o.profiles.map(parseProfile).filter((p): p is BrowserProfile => p !== null)
    : [];
  const vpnExits = Array.isArray(o.vpnExits)
    ? o.vpnExits.map(parseVpnExit).filter((v): v is VpnExit => v !== null)
    : [];
  const rawSummary = (o.summary && typeof o.summary === 'object'
    ? o.summary
    : {}) as Record<string, unknown>;

  const computedSummary: ProfilesSummary = {
    total: profiles.length,
    running: profiles.filter(p => p.status === 'running').length,
    starting: profiles.filter(p => p.status === 'starting').length,
    idle: profiles.filter(p => p.status === 'idle').length,
    needsHuman: profiles.filter(needsHumanAttention).length,
    totalCpuMillicores: profiles.reduce((acc, p) => acc + p.cpuMillicores, 0),
    totalMemoryBytes: profiles.reduce((acc, p) => acc + p.memoryBytes, 0),
    totalActiveLeases: profiles.reduce((acc, p) => acc + p.activeClients.length, 0),
  };

  const summary: ProfilesSummary = {
    total: rawSummary.total !== undefined ? asNum(rawSummary.total, computedSummary.total) : computedSummary.total,
    running:
      rawSummary.running !== undefined
        ? asNum(rawSummary.running, computedSummary.running)
        : computedSummary.running,
    starting:
      rawSummary.starting !== undefined
        ? asNum(rawSummary.starting, computedSummary.starting)
        : computedSummary.starting,
    idle: rawSummary.idle !== undefined ? asNum(rawSummary.idle, computedSummary.idle) : computedSummary.idle,
    needsHuman:
      rawSummary.needsHuman !== undefined
        ? asNum(rawSummary.needsHuman, computedSummary.needsHuman)
        : computedSummary.needsHuman,
    totalCpuMillicores:
      rawSummary.totalCpuMillicores !== undefined
        ? asNum(rawSummary.totalCpuMillicores, computedSummary.totalCpuMillicores)
        : computedSummary.totalCpuMillicores,
    totalMemoryBytes:
      rawSummary.totalMemoryBytes !== undefined
        ? asNum(rawSummary.totalMemoryBytes, computedSummary.totalMemoryBytes)
        : computedSummary.totalMemoryBytes,
    totalActiveLeases:
      rawSummary.totalActiveLeases !== undefined
        ? asNum(rawSummary.totalActiveLeases, computedSummary.totalActiveLeases)
        : computedSummary.totalActiveLeases,
  };

  return {
    generatedAt: asStr(o.generatedAt),
    launcherVersion: asStr(o.launcherVersion),
    summary,
    vpnExits,
    profiles,
  };
}

/* ---------- VNC URL construction ---------- */

/**
 * Builds the iframe URL for a profile's VNC viewer.
 * Prefers the centralised launcher proxy path through Headlamp's Kubernetes
 * service proxy, appending vncQuery. Falls back to profile.vncUrl when
 * vncProxyPath is absent. That one must be an absolute http or https URL: another
 * scheme, such as javascript:, would run code in the page of Headlamp.
 */
export function buildVncIframeUrl(s: Settings, profile: BrowserProfile): string | null {
  const proxyPath = profile.vncProxyPath?.trim();
  if (proxyPath) {
    const normalised = proxyPath.startsWith('/') ? proxyPath : `/${proxyPath}`;
    const base = `${proxyBaseUrl(s)}${normalised}`;
    const query = s.vncQuery.trim().replace(/^\?/, '');
    if (!query) return base;
    return `${base}${base.includes('?') ? '&' : '?'}${query}`;
  }
  try {
    const direct = new URL(profile.vncUrl ?? '');
    return direct.protocol === 'http:' || direct.protocol === 'https:' ? direct.href : null;
  } catch {
    return null; // absent, or not an absolute URL
  }
}

/* ---------- filtering ---------- */

export type StatusFilter = 'all' | 'running' | 'idle' | 'needs_attention';

export function filterProfiles(
  profiles: BrowserProfile[],
  filter: StatusFilter,
  search: string
): BrowserProfile[] {
  const q = search.trim().toLowerCase();
  return profiles.filter(p => {
    if (filter === 'running' && p.status !== 'running') return false;
    if (filter === 'idle' && p.status !== 'idle') return false;
    if (filter === 'needs_attention' && !needsHumanAttention(p)) return false;

    if (!q) return true;
    const haystack: string[] = [
      p.name,
      p.deployment,
      p.profileType,
      p.networkMode,
      p.bindingName || '',
      p.podName || '',
      p.nodeName || '',
      p.vpnExit || '',
      p.vpnStatus || '',
      p.vpnCountry || '',
      p.vpnPublicIp || '',
      ...(p.vpnRoutedDomains || []),
      ...p.activeClients.flatMap(c => [c.holder, c.clientType || '', c.reason || '']),
      p.attention?.reason || '',
      p.attention?.url || '',
      p.attention?.kind || '',
    ];
    return haystack.some(part => part.toLowerCase().includes(q));
  });
}

/* ---------- formatters ---------- */

export function formatCpu(millicores: number): string {
  if (!Number.isFinite(millicores) || millicores <= 0) return '0m';
  if (millicores < 1000) return `${Math.round(millicores)}m`;
  return `${(millicores / 1000).toFixed(2)} cores`;
}

export function formatMemory(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  if (idx === 0) return `${Math.round(val)} B`;
  const decimals = val >= 100 ? 0 : 1;
  return `${val.toFixed(decimals)} ${units[idx]}`;
}

export function formatRelativeTime(iso: string | null, nowMs: number = Date.now()): string {
  if (!iso) return 'Never';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'Unknown';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 5) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

export function formatCountdown(iso: string | null, nowMs: number = Date.now()): string {
  if (!iso) return '-';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '-';
  const diffSec = Math.floor((ts - nowMs) / 1000);
  if (diffSec <= 0) return 'expired';
  if (diffSec < 60) return `${diffSec}s`;
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  if (mins < 60) return `${mins}m ${String(secs).padStart(2, '0')}s`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${hrs}h ${String(remMins).padStart(2, '0')}m`;
}

export function formatStatusLabel(status: ProfileStatus): string {
  switch (status) {
    case 'running':
      return 'Running';
    case 'starting':
      return 'Starting';
    case 'stopping':
      return 'Stopping';
    case 'error':
      return 'Error';
    default:
      return 'Idle';
  }
}

export function formatAttentionKind(kind: AttentionKind): string {
  switch (kind) {
    case 'captcha':
      return 'CAPTCHA';
    case 'login_wall':
      return 'Login Wall';
    case 'bot_wall':
      return 'Bot Wall';
    default:
      return 'Manual VNC';
  }
}

export function formatVpnStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case 'connected':
      return 'Connected';
    case 'degraded':
      return 'Degraded';
    case 'disconnected':
      return 'Disconnected';
    case 'direct':
      return 'Direct';
    default:
      return 'Unknown';
  }
}
