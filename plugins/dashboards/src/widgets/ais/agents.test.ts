import { describe, expect, it } from 'vitest';
import { parsePanel } from '../panels/model';
import { agentCount, agentsUnavailable, agentTable, servingByPool, statedTotal } from './agents';

const COLUMNS = [
  { key: 'pool', label: 'Pool', align: 'left' },
  { key: 'identity', label: 'Identity', align: 'left' },
  { key: 'tool', label: 'Tool', align: 'left' },
  { key: 'identitySource', label: 'Source', align: 'left' },
  { key: 'age', label: 'Age', align: 'right' },
];
const rec = (pool: string, identity: string, tool: string, identitySource: string) => ({
  pool,
  identity,
  tool,
  identitySource,
  age: '1h 2m',
});
const newPanel = (rows: ReturnType<typeof rec>[], withRows = true) =>
  parsePanel({
    version: 1,
    id: 'agents',
    title: 'Agents',
    status: 'ok',
    summary: '',
    stats: [{ label: 'claude', value: String(rows.length * 2), status: 'ok' }],
    // The row fields are unknown to the parser. It drops them. The table keeps the data.
    rows: withRows
      ? rows.map(r => ({
          label: r.tool,
          detail: r.pool ? `${r.pool} / ${r.identity}` : r.identity,
          value: r.age,
          status: 'ok',
          tool: r.tool,
          pool: r.pool,
          identity: r.identity,
          identitySource: r.identitySource,
        }))
      : [],
    tables: [{ title: 'Agents', columns: COLUMNS, rows }],
  });
const oldPanel = parsePanel({
  version: 1,
  id: 'agents',
  title: 'Agents',
  status: 'ok',
  summary: '',
  stats: [{ label: 'claude', value: '4', status: 'ok' }],
  rows: [
    { label: 'claude', detail: 'pool-x', value: '1h', status: 'ok' },
    { label: 'claude', detail: 'unknown identity', value: '1h', status: 'ok' },
  ],
});

describe('agentTable', () => {
  it('reads the records of the Agents table', () => {
    const t = agentTable(newPanel([rec('pool-x', 'red', 'claude', 'gateway-ledger')]));
    expect(t).toEqual([
      {
        pool: 'pool-x',
        identity: 'red',
        tool: 'claude',
        accounts: [],
        source: 'gateway-ledger',
        sessionIdentity: null,
        route: '',
        age: '1h 2m',
      },
    ]);
  });
  it('turns an empty pool or identity into null', () => {
    const t = agentTable(newPanel([rec('', '', 'codex', 'unresolved')]));
    expect(t?.[0]).toMatchObject({ pool: null, identity: null, source: 'unresolved' });
  });
  it('is null for an older source with no table, and null for no panel', () => {
    expect(agentTable(oldPanel)).toBeNull();
    expect(agentTable(null)).toBeNull();
  });
  it('is an empty list for an empty table: the source said that no agent runs', () => {
    expect(agentTable(newPanel([], false))).toEqual([]);
  });
});

describe('agentTable with the agent fields on the rows', () => {
  const rowPanel = parsePanel({
    version: 1,
    id: 'agents',
    stats: [],
    rows: [
      {
        label: 'claude',
        detail: 'pool-x / red',
        value: '2h',
        status: 'ok',
        pool: 'pool-x',
        identity: 'red',
        activeIdentity: 'blue',
        identitySource: 'gateway-session',
        identities: [
          {
            identity: 'blue',
            turns: 4,
            inputTokens: 10,
            outputTokens: 2,
            cacheReadTokens: 1,
            cacheWriteTokens: 0,
          },
          { identity: '', turns: 1 },
          'bad',
        ],
      },
      {
        label: 'codex',
        detail: 'solo',
        value: '1h',
        status: 'ok',
        pool: null,
        identity: 'solo',
        identitySource: 'config-dir',
      },
    ],
    tables: [{ title: 'Agents', columns: COLUMNS, rows: [rec('x', 'table', 'claude', 'x')] }],
  });
  it('reads the rows before the table, takes the active identity and drops a bad account', () => {
    const t = agentTable(rowPanel);
    expect(t?.map(a => [a.pool, a.identity, a.tool, a.source, a.age, a.accounts.length])).toEqual([
      ['pool-x', 'blue', 'claude', 'gateway-session', '2h', 1],
      [null, 'solo', 'codex', 'config-dir', '1h', 0],
    ]);
    expect(t?.[0].accounts[0]).toMatchObject({ identity: 'blue', turns: 4, inputTokens: 10 });
  });
  it('lists a gateway-session member as served by its pool', () => {
    expect(Array.from(servingByPool(rowPanel))).toEqual([['pool-x', ['blue']]]);
  });
});

describe('agentTable with an idle pool agent', () => {
  it('keeps the session identity and the pod-idle source of a row with a null identity', () => {
    const panel = parsePanel({
      version: 1,
      id: 'agents',
      title: 'Agents',
      status: 'ok',
      summary: '',
      stats: [],
      rows: [
        {
          label: 'claude',
          detail: 'x',
          value: '2h',
          status: 'ok',
          pool: 'pool-x',
          identity: null,
          identitySource: 'pod-idle',
          sessionIdentity: 'pool-session-a',
        },
      ],
    });
    expect(agentTable(panel)).toEqual([
      {
        pool: 'pool-x',
        identity: null,
        tool: 'claude',
        accounts: [],
        source: 'pod-idle',
        sessionIdentity: 'pool-session-a',
        route: '',
        age: '2h',
      },
    ]);
  });
});

describe('agentCount', () => {
  it('counts the table records, not the stat sum', () => {
    const p = newPanel([rec('', 'red', 'claude', 'session-marker')]);
    expect(agentCount(p)).toBe(1);
  });
  it('counts the rows of an older source, and uses the stats for a panel with no rows', () => {
    expect(agentCount(oldPanel)).toBe(2);
    expect(
      agentCount(
        parsePanel({
          version: 1,
          id: 'agents',
          stats: [{ label: 'a', value: '40', status: 'ok' }],
          rows: [],
        })
      )
    ).toBe(40);
    expect(agentCount(null)).toBe(0);
  });
});

const summaryPanel = (summary: string, status = 'ok', rows: unknown[] = []) =>
  parsePanel({ version: 1, id: 'agents', title: 'Agents', status, summary, stats: [], rows });

describe('agentCount, all cluster nodes', () => {
  it('uses the total that the console states, not the rows (the console caps and the sunburst drops idle pods)', () => {
    const p = summaryPanel('31 agents running (sessions with a request in 10 minutes)', 'ok', [
      {
        label: 'claude',
        detail: 'x',
        value: '1m',
        status: 'ok',
        identitySource: 'gateway-session',
      },
    ]);
    expect(statedTotal(p)).toBe(31);
    expect(agentCount(p)).toBe(31);
    expect(agentCount(summaryPanel('1 agent running (rule)'))).toBe(1);
    expect(agentCount(summaryPanel('No agents running (rule)'))).toBe(0);
  });
  it('is unavailable, never 0 and never a row count, when the gateway cannot be read', () => {
    const p = summaryPanel('Agent count unavailable: gateway sessions unreadable', 'crit', [
      { label: 'Gateway sessions', detail: 'unreadable', value: 'error', status: 'crit' },
    ]);
    expect(agentsUnavailable(p)).toBe('gateway sessions unreadable');
    expect(agentCount(p)).toBeNull();
    expect(agentTable(p)).toEqual([]);
  });
  it('is available for a normal panel', () => {
    expect(agentsUnavailable(summaryPanel('3 agents running (rule)'))).toBeNull();
    expect(agentsUnavailable(null)).toBeNull();
  });
});

describe('servingByPool', () => {
  it('lists the members that the gateway served, once each, by pool', () => {
    const p = newPanel([
      rec('pool-x', 'red', 'claude', 'gateway-ledger'),
      rec('pool-x', 'red', 'claude', 'gateway-ledger'),
      rec('pool-x', 'blue', 'claude', 'gateway-ledger'),
      rec('pool-y', 'green', 'claude', 'pool-active'),
      rec('', 'solo', 'codex', 'session-marker'),
    ]);
    expect(Array.from(servingByPool(p))).toEqual([['pool-x', ['red', 'blue']]]);
  });
  it('is empty for an older source', () => {
    expect(servingByPool(oldPanel).size).toBe(0);
  });
});
