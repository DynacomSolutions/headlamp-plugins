/*
 * The agents of the AIS `agents` panel, read from its `Agents` table.
 *
 * A new AIS source (the one that names the pool and the real login of each agent) adds an `Agents`
 * table with one row for each running agent and the columns pool, identity, tool, identitySource
 * and age. The row fields of the panel carry the same data, but the panel parser drops unknown row
 * fields, so this module reads the table. An older source has no such table: `agentTable` gives
 * null and the callers fall back to the old rows, where one word in `detail` names the identity.
 *
 * The count of agents lives here, so the sunburst and the Sessions tile use one number.
 */
import type { PanelAgentAccount, PanelModel, PanelTable } from '../panels/model';

/** One running agent, as the `Agents` table reports it. */
export interface AgentRecord {
  /** The swap pool, or null for a direct login (or when the pool is not reported). */
  pool: string | null;
  /** The real login now, or null when the source could not resolve it. */
  identity: string | null;
  tool: string;
  /** Each account that the session used, newest first. Empty when the source gives no split. */
  accounts: PanelAgentAccount[];
  /** Where the identity came from, for example `gateway-ledger`. Empty when not reported. */
  source: string;
  /** The pool identity that the session runs under, for example an idle pool agent. Null if none. */
  sessionIdentity: string | null;
  /** `pool` or `pin`, as the feed says. Empty for a legacy feed or a table row. */
  route: string;
  age: string;
}

/** The `identitySource` of an agent that a pool pod keeps ready and that runs no session. */
export const IDLE_SOURCE = 'pod-idle';

const TABLE_TITLE = /^agents$/i;

function findTable(panel: PanelModel | null | undefined): PanelTable | undefined {
  const tables = panel?.tables ?? [];
  const byTitle = tables.find(t => TABLE_TITLE.test(t.title.trim()));
  if (byTitle) return byTitle;
  // A table without the title still counts when it has the pool and identity columns.
  return tables.find(
    t => t.columns.some(c => c.key === 'pool') && t.columns.some(c => c.key === 'identity')
  );
}

const text = (v: string | number | undefined): string => (v === undefined ? '' : String(v).trim());

/**
 * The agents of the panel, or null for an older source. A row that carries the agent fields is the
 * best record: it has the active account and the account split, which a table cell cannot hold. Else
 * the `Agents` table gives the records. An empty table is an empty list: the source said that no
 * agent runs.
 */
export function agentTable(panel: PanelModel | null | undefined): AgentRecord[] | null {
  // An unavailable count has one error row. It is not an agent.
  if (agentsUnavailable(panel) !== null) return [];
  const withFields = (panel?.rows ?? []).filter(r => r.agent !== undefined);
  if (withFields.length > 0) {
    return withFields.map(r => {
      const a = r.agent!;
      return {
        pool: a.pool,
        // The active account wins over the identity that the console resolved.
        identity: a.activeIdentity ?? a.identity,
        tool: r.label.trim(),
        accounts: a.identities,
        source: a.identitySource,
        sessionIdentity: a.sessionIdentity,
        route: a.route,
        age: r.value.trim(),
      };
    });
  }
  const table = findTable(panel);
  if (!table) return null;
  return table.rows.map(r => ({
    pool: text(r.pool) || null,
    identity: text(r.identity) || null,
    tool: text(r.tool),
    accounts: [],
    source: text(r.identitySource),
    sessionIdentity: text(r.sessionIdentity) || null,
    route: text(r.route).toLowerCase(),
    age: text(r.age),
  }));
}

/** A number in a stat value such as "98", or 0. */
const count = (v: string): number => {
  const n = Number(v.replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

/** The words of the summary that the console writes when the gateway session ledger cannot be read. */
const UNAVAILABLE_SUMMARY = /^agent count unavailable/i;

/**
 * Why the agent count is unavailable, or null when the panel carries a count. The console answers a
 * `crit` panel with one error row when the gateway session ledger cannot be read. That row is not an
 * agent, and the count is never 0 and never a count of rows.
 */
export function agentsUnavailable(panel: PanelModel | null | undefined): string | null {
  if (!panel) return null;
  if (!UNAVAILABLE_SUMMARY.test(panel.summary.trim()) && panel.status !== 'crit') return null;
  const reason = panel.summary.trim().replace(UNAVAILABLE_SUMMARY, '').replace(/^:\s*/, '');
  return reason === '' ? 'the gateway sessions cannot be read' : reason;
}

/**
 * The total that the console states in its summary: "31 agents running (...)" or "No agents running".
 * It counts every running agent of every cluster node (gateway sessions and idle agent pods). It is
 * the source of the count. The rows can be fewer (the console caps them), and the sunburst leaves out
 * idle pods. Null when the summary states no total.
 */
export function statedTotal(panel: PanelModel | null | undefined): number | null {
  const summary = panel?.summary.trim() ?? '';
  const m = /^(\d+)\s+agents?\s+running\b/i.exec(summary);
  if (m) return Number(m[1]);
  return /^no agents running\b/i.test(summary) ? 0 : null;
}

/**
 * The number of running agents across all cluster nodes, or null when the console says that the count
 * is unavailable. The total of the gateway wins. Without a stated total (an older source) the table is
 * the truth, else the rows are the agents, and a panel with stats only uses the sum of its stats. This
 * never counts the processes of the console node.
 */
export function agentCount(panel: PanelModel | null | undefined): number | null {
  if (!panel) return 0;
  if (agentsUnavailable(panel) !== null) return null;
  const stated = statedTotal(panel);
  if (stated !== null) return stated;
  const table = agentTable(panel);
  if (table) return table.length;
  if (panel.rows.length > 0) return panel.rows.length;
  return panel.stats.reduce((n, s) => n + count(s.value), 0);
}

/** The sources that make a member the one that a gateway-routed pool serves now. */
export const GATEWAY_SOURCES = ['gateway-ledger', 'gateway-session'];

/**
 * For each pool (by name), the members that the gateway served last, as the agents table says. Only
 * a record with the source `gateway-ledger` or `gateway-session` counts: a plain pool follows its registry active member,
 * and that member already carries the Active mark. The names keep the first-seen order.
 */
export function servingByPool(panel: PanelModel | null | undefined): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const a of agentTable(panel) ?? []) {
    if (!GATEWAY_SOURCES.includes(a.source) || a.pool === null || a.identity === null) continue;
    const names = out.get(a.pool) ?? [];
    if (!names.includes(a.identity)) names.push(a.identity);
    out.set(a.pool, names);
  }
  return out;
}
