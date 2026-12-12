import { describe, expect, it } from 'vitest';
import { parsePanel } from '../panels/model';
import { formatReset, lineDetails, poolSub, providerSub } from './AisView';
import { type AisIdentity, type AisLimit, joinAis, jointLimits } from './join';

const limit = (name: string, fraction: number, extra: Partial<AisLimit> = {}): AisLimit => ({
  name,
  value: `${Math.round(fraction * 100)}%`,
  fraction,
  status: 'ok',
  ...extra,
});
const member = (name: string, limits: AisLimit[]): AisIdentity => ({
  key: `anthropic/${name}`,
  name,
  provider: 'Anthropic',
  limits,
  active: false,
  status: 'ok',
});
const byName = (j: ReturnType<typeof jointLimits>, name: string) =>
  j.limits.find(l => l.name === name);

describe('jointLimits', () => {
  it('gives every member one equal share: the mean of the shares', () => {
    const j = jointLimits([
      member('a', [limit('Weekly', 1)]),
      member('b', [limit('Weekly', 0.5)]),
      member('c', [limit('Weekly', 0)]),
      member('d', [limit('Weekly', 0.5)]),
    ]);
    expect(byName(j, 'Weekly')?.fraction).toBe(0.5);
    expect(byName(j, 'Weekly')?.value).toBe('50%');
    expect(byName(j, 'Weekly')?.basis).toBe('share');
    expect(byName(j, 'Weekly')?.reporting).toBe(4);
    expect(j.members).toBe(4);
    expect(j.reporting).toBe(4);
  });

  it('counts only the members that report a window', () => {
    const j = jointLimits([
      member('a', [limit('Weekly', 0.6), limit('Weekly (Fable)', 1)]),
      member('b', [limit('Weekly', 0.2)]),
      member('c', []),
    ]);
    expect(byName(j, 'Weekly')?.fraction).toBeCloseTo(0.4);
    expect(byName(j, 'Weekly')?.reporting).toBe(2);
    // One member reports this window, so it is the whole joint value, not a third of it.
    expect(byName(j, 'Weekly (Fable)')?.fraction).toBe(1);
    expect(byName(j, 'Weekly (Fable)')?.reporting).toBe(1);
    expect(j.members).toBe(3);
    expect(j.reporting).toBe(2);
  });

  it('sets the joint status by the other windows: a full model window does not count', () => {
    const j = jointLimits([
      member('a', [limit('Weekly', 0.4), limit('Weekly (Fable)', 1, { status: 'crit' })]),
    ]);
    expect(j.status).toBe('ok');
    // The model window stays in the list, with its own value and status.
    expect(byName(j, 'Weekly (Fable)')?.fraction).toBe(1);
    expect(byName(j, 'Weekly (Fable)')?.status).toBe('crit');
    expect(byName(j, 'Weekly')?.status).toBe('ok');
  });

  it('sets the joint status by the weekly value, warn included', () => {
    const j = jointLimits([member('a', [limit('Weekly', 0.85), limit('Weekly (Fable)', 1)])]);
    expect(j.status).toBe('warn');
  });

  it('has an unknown joint status when only model windows report', () => {
    const j = jointLimits([member('a', [limit('Weekly (Fable)', 1)])]);
    expect(j.status).toBe('unknown');
    expect(j.limits).toHaveLength(1);
  });

  it('keeps the display order of the windows and drops a window that nobody reports', () => {
    const j = jointLimits([
      member('a', [limit('Monthly', 0.1), limit('Weekly', 0.1), limit('5-hour', 0.1)]),
      member('b', [{ name: 'Daily', value: '', status: 'ok' }]),
    ]);
    expect(j.limits.map(l => l.name)).toEqual(['5-hour', 'Weekly', 'Monthly']);
  });

  it('uses sum(used) / sum(limit) when every reporting member gives absolute values', () => {
    const j = jointLimits([
      member('a', [limit('Weekly', 1, { used: 100, cap: 100 })]),
      member('b', [limit('Weekly', 0.1, { used: 10, cap: 400 })]),
      member('c', [limit('Weekly', 0)]),
    ]);
    // Member c has no value, so it does not count. 110 / 500 = 0.22, not the mean share of 0.55.
    expect(byName(j, 'Weekly')?.reporting).toBe(3);
    expect(byName(j, 'Weekly')?.basis).toBe('share');
    const k = jointLimits([
      member('a', [limit('Weekly', 1, { used: 100, cap: 100 })]),
      member('b', [limit('Weekly', 0.025, { used: 10, cap: 400 })]),
    ]);
    expect(byName(k, 'Weekly')?.basis).toBe('absolute');
    expect(byName(k, 'Weekly')?.fraction).toBeCloseTo(110 / 500);
    expect(byName(k, 'Weekly')?.value).toBe('22%');
  });

  it('takes the earliest reset: that window frees capacity first', () => {
    const j = jointLimits([
      member('a', [limit('Weekly', 0.5, { resetsAt: '2026-11-25T10:00:00Z' })]),
      member('b', [limit('Weekly', 0.5, { resetsAt: '2026-11-23T08:30:00Z' })]),
      member('c', [limit('Weekly', 0.5, { resetsAt: 'not a time' })]),
      member('d', [limit('Weekly', 0.5)]),
    ]);
    expect(byName(j, 'Weekly')?.resetsAt).toBe('2026-11-23T08:30:00Z');
    expect(jointLimits([member('a', [limit('Weekly', 0.5)])]).limits[0].resetsAt).toBeUndefined();
  });

  it('follows the member thresholds for the status: warning from 80 %, critical from 95 %', () => {
    const status = (f: number) => jointLimits([member('a', [limit('Weekly', f)])]).status;
    expect(status(0.79)).toBe('ok');
    expect(status(0.8)).toBe('warn');
    expect(status(0.95)).toBe('crit');
    // The joint status is the worst window.
    const j = jointLimits([member('a', [limit('Weekly', 0.1), limit('Monthly', 0.97)])]);
    expect(j.status).toBe('crit');
    expect(jointLimits([member('a', [])]).status).toBe('unknown');
  });

  it('is empty for no member', () => {
    expect(jointLimits([])).toEqual({ members: 0, reporting: 0, limits: [], status: 'unknown' });
  });
});

describe('joint usage from the panels', () => {
  const row = (label: string, detail: string, f: number, meta?: Record<string, string>) => ({
    label,
    detail,
    value: `${Math.round(f * 100)}%`,
    fraction: f,
    status: 'ok',
    ...(meta ? { meta } : {}),
  });
  const panel = (id: string, rows: unknown[]) =>
    parsePanel({ version: 1, id, title: id, status: 'ok', summary: '', stats: [], rows });
  const swapRow = (name: string) => ({
    label: `pool / ${name}`,
    detail: 'Standby, weekly',
    value: '0%',
    status: 'ok',
  });

  it('reads used, limit and resetsAt from the row meta', () => {
    const m = joinAis({
      limits: panel('limits', [
        row('Anthropic / a', 'Weekly', 1, {
          used: '100',
          limit: '100',
          resetsAt: '2026-11-24T00:00:00Z',
        }),
        row('Anthropic / b', 'Weekly', 0.025, {
          used: '10',
          limit: '400',
          resetsAt: '2026-11-23T00:00:00Z',
        }),
      ]),
      swap: panel('claude-swap', [swapRow('a'), swapRow('b'), swapRow('c')]),
    });
    const j = m.groups[0].joint;
    expect(j?.members).toBe(3);
    const weekly = j?.limits.find(l => l.name === 'Weekly');
    expect(weekly?.basis).toBe('absolute');
    expect(weekly?.value).toBe('22%');
    expect(weekly?.resetsAt).toBe('2026-11-23T00:00:00Z');
    // Member c has no limit row and no swap value: it is in the pool but does not report.
    expect(weekly?.reporting).toBe(2);
    expect(j?.reporting).toBe(2);
  });

  it('ignores a bad used or limit value', () => {
    const m = joinAis({
      limits: panel('limits', [row('Anthropic / a', 'Weekly', 0.5, { used: 'x', limit: '0' })]),
      swap: panel('claude-swap', [swapRow('a')]),
    });
    const weekly = m.groups[0].joint?.limits[0];
    expect(weekly?.basis).toBe('share');
    expect(weekly?.value).toBe('50%');
  });
});

describe('the text of a pool line', () => {
  const joint = jointLimits([
    member('a', [limit('Weekly', 0.6, { resetsAt: '2026-11-23T08:30:00Z' })]),
    member('b', []),
  ]);
  it('says how many members report when not all do', () => {
    expect(poolSub(joint)).toBe('Pool total, 1 of 2 members report');
    expect(poolSub(jointLimits([member('a', [limit('Weekly', 0.1)])]))).toBe(
      'Pool total, 1 member'
    );
  });
  it('lists every window with its reporters and reset in the tooltip', () => {
    const pool = member('pool-x', joint.limits);
    expect(lineDetails(pool, ['Weekly'], joint)).toEqual([
      'pool-x: Pool total, 2 members',
      '1 of 2 members report',
      'Weekly: 60%, 1 of 2 members report, resets 2026-11-23 08:30 UTC',
    ]);
  });
  it('marks a window that a member does not report', () => {
    const a = member('a', [limit('Weekly', 0.4)]);
    a.login = { status: 'warn', word: 'Expiring', detail: 'Expires soon' };
    expect(lineDetails(a, ['Weekly', 'Monthly'])).toEqual([
      'Anthropic / a',
      'Login: Expiring',
      'Weekly: 40%',
      'Monthly: no data',
    ]);
  });
  it('writes a reset for people, and keeps text that is not a time', () => {
    expect(formatReset('2026-11-22T14:00:00+07:00')).toBe('2026-11-22 07:00 UTC');
    expect(formatReset('in 3 hours')).toBe('in 3 hours');
  });
  it('shows provider count on multi-provider pool subtitles and member counts on provider subtitles', () => {
    expect(poolSub(joint, 3)).toBe('3 providers, 1 of 2 report');
    expect(poolSub(jointLimits([member('a', [limit('Weekly', 0.1)])]), 2)).toBe(
      '2 providers, 1 member'
    );
    expect(providerSub(joint)).toBe('1 of 2 report');
    expect(providerSub(jointLimits([member('a', [limit('Weekly', 0.1)])]))).toBe('1 member');
  });
});

describe('multi-provider pools panel', () => {
  const panel = (id: string, rows: unknown[], extra: Record<string, unknown> = {}) =>
    parsePanel({ version: 1, id, title: id, status: 'ok', summary: '', stats: [], rows, ...extra });

  const poolRow = (
    pool: string,
    providerLabel: string,
    identity: string,
    detail: string,
    fraction: number,
    meta?: Record<string, unknown>
  ) => ({
    label: `${pool} / ${providerLabel} / ${identity}`,
    detail,
    value: `${Math.round(fraction * 100)}%`,
    fraction,
    status: fraction >= 0.95 ? 'crit' : fraction >= 0.8 ? 'warn' : 'ok',
    ...(meta ? { meta } : {}),
  });

  it('groups multi-provider pool members by provider with per-provider joints and sorting', () => {
    const limits = panel('limits', [
      { label: 'Anthropic / red', detail: 'Weekly', value: '60%', fraction: 0.6, status: 'ok' },
      { label: 'Anthropic / blue', detail: 'Weekly', value: '20%', fraction: 0.2, status: 'ok' },
      { label: 'OpenAI / codex-a', detail: 'Weekly', value: '80%', fraction: 0.8, status: 'warn' },
      { label: 'Google / gem-1', detail: 'Daily', value: '30%', fraction: 0.3, status: 'ok' },
      { label: 'SubQ / sub-1', detail: 'Monthly', value: '10%', fraction: 0.1, status: 'ok' },
    ]);
    const pools = panel(
      'pools',
      [
        poolRow('team', 'Claude', 'blocked', 'Not allowed, weekly', 0.1, {
          pool: 'team',
          provider: 'claude',
          tool: 'claude',
          identity: 'blocked',
          active: false,
          allowed: false,
        }),
        poolRow('team', 'Claude', 'blue', 'Standby, weekly', 0.2, {
          pool: 'team',
          provider: 'claude',
          tool: 'claude',
          identity: 'blue',
          active: false,
          allowed: true,
        }),
        poolRow('team', 'Claude', 'red', 'Active, weekly', 0.6, {
          pool: 'team',
          provider: 'claude',
          tool: 'claude',
          identity: 'red',
          active: true,
          allowed: true,
        }),
        poolRow('team', 'Codex', 'codex-a', 'Active, weekly', 0.8, {
          pool: 'team',
          provider: 'codex',
          tool: 'codex',
          identity: 'codex-a',
          active: true,
          allowed: true,
        }),
        poolRow('team', 'Google One AI', 'gem-1', 'Active, daily', 0.3, {
          pool: 'team',
          provider: 'google-one-ai',
          tool: 'gemini',
          identity: 'gem-1',
          active: true,
          allowed: true,
        }),
        poolRow('team', 'SubQ', 'sub-1', 'Active, monthly', 0.1, {
          pool: 'team',
          provider: 'subq',
          tool: 'subq',
          identity: 'sub-1',
          active: true,
          allowed: true,
        }),
      ],
      { stats: [{ label: 'Pools', value: '1', status: 'ok' }] }
    );

    const m = joinAis({ limits, pools });
    expect(m.groups).toHaveLength(1);
    const pool = m.groups[0];
    expect(pool.kind).toBe('pool');
    expect(pool.providers?.map(p => p.title)).toEqual(['Claude', 'Codex', 'Google One AI', 'SubQ']);
    // Claude members sort: active (red), allowed standby (blue), not allowed (blocked).
    expect(pool.providers?.[0].members.map(x => [x.name, x.active, x.allowed])).toEqual([
      ['red', true, true],
      ['blue', false, true],
      ['blocked', false, false],
    ]);
    // Claude joint Weekly = (0.6 + 0.2 + 0.1) / 3 = 30%.
    expect(pool.providers?.[0].joint.limits[0].value).toBe('30%');
    // Codex joint Weekly = 80% (warn).
    expect(pool.providers?.[1].joint.limits[0].value).toBe('80%');
    expect(pool.providers?.[1].joint.status).toBe('warn');
    // Google One AI joined with Google / gem-1 from limits.
    expect(pool.providers?.[2].providerId).toBe('google');
    expect(pool.providers?.[2].members[0].limits[0].name).toBe('Daily');
    // SubQ joined with SubQ / sub-1 from limits.
    expect(pool.providers?.[3].providerId).toBe('subq');
    expect(pool.providers?.[3].members[0].limits[0].name).toBe('Monthly');
    // Flattened pool members match all 6 entries.
    expect(pool.members).toHaveLength(6);
    expect(m.stats.find(s => s.label === 'Pools')?.value).toBe('1');
  });

  it('supports one identity in multiple pools without overwriting pool state', () => {
    const limits = panel('limits', [
      { label: 'Anthropic / shared', detail: 'Weekly', value: '40%', fraction: 0.4, status: 'ok' },
      { label: 'Anthropic / solo', detail: 'Weekly', value: '20%', fraction: 0.2, status: 'ok' },
    ]);
    const pools = panel('pools', [
      poolRow('pool-a', 'Claude', 'shared', 'Active, weekly', 0.4, {
        pool: 'pool-a',
        provider: 'claude',
        identity: 'shared',
        active: true,
        allowed: true,
      }),
      poolRow('pool-b', 'Claude', 'shared', 'Not allowed, weekly', 0.4, {
        pool: 'pool-b',
        provider: 'claude',
        identity: 'shared',
        active: false,
        allowed: false,
      }),
    ]);

    const m = joinAis({ limits, pools });
    const poolA = m.groups.find(g => g.key === 'pool:pool-a');
    const poolB = m.groups.find(g => g.key === 'pool:pool-b');
    const anthropic = m.groups.find(g => g.key === 'provider:anthropic');
    expect(poolA?.members[0]).toMatchObject({
      name: 'shared',
      pool: 'pool-a',
      active: true,
      allowed: true,
    });
    expect(poolB?.members[0]).toMatchObject({
      name: 'shared',
      pool: 'pool-b',
      active: false,
      allowed: false,
    });
    // `shared` is excluded from standalone Anthropic group; `solo` stays there.
    expect(anthropic?.members.map(x => x.name)).toEqual(['solo']);
    expect(m.identityCount).toBe(2);
  });

  it('matches serving agents per (pool, providerId, identity) when tool is set and falls back when empty', () => {
    const pools = panel('pools', [
      poolRow('team', 'Claude', 'alpha', 'Active, weekly', 0.5, {
        pool: 'team',
        provider: 'claude',
        identity: 'alpha',
        active: true,
        allowed: true,
      }),
      poolRow('team', 'Codex', 'alpha', 'Active, weekly', 0.3, {
        pool: 'team',
        provider: 'codex',
        identity: 'alpha',
        active: true,
        allowed: true,
      }),
      poolRow('team', 'Codex', 'beta', 'Standby, weekly', 0.1, {
        pool: 'team',
        provider: 'codex',
        identity: 'beta',
        active: false,
        allowed: true,
      }),
    ]);
    const columns = ['pool', 'identity', 'tool', 'identitySource', 'age'].map(key => ({
      key,
      label: key,
      align: 'left',
    }));
    const agents = panel('agents', [], {
      tables: [
        {
          title: 'Agents',
          columns,
          rows: [
            {
              pool: 'team',
              identity: 'alpha',
              tool: 'claude',
              identitySource: 'gateway-ledger',
              age: '1m',
            },
            {
              pool: 'team',
              identity: 'beta',
              tool: '',
              identitySource: 'gateway-ledger',
              age: '2m',
            },
          ],
        },
      ],
    });

    const pool = joinAis({ pools, agents }).groups[0];
    const claude = pool.providers?.find(p => p.providerId === 'anthropic');
    const codex = pool.providers?.find(p => p.providerId === 'openai');
    expect(claude?.serving).toEqual(['alpha']);
    expect(claude?.members[0].serving).toBe(true);
    // `tool: 'claude'` did not mark Codex's `alpha`; empty tool fell back and matched `beta`.
    expect(codex?.serving).toEqual(['beta']);
    expect(codex?.members.map(x => [x.name, x.serving])).toEqual([
      ['beta', true],
      ['alpha', false],
    ]);
  });

  it('falls back to legacy claude-swap with a single Claude provider entry', () => {
    const swap = panel('claude-swap', [
      {
        label: 'legacy / red',
        detail: 'Active, weekly',
        value: '50%',
        fraction: 0.5,
        status: 'ok',
      },
    ]);
    const pool = joinAis({ pools: null, swap }).groups[0];
    expect(pool.providers).toHaveLength(1);
    expect(pool.providers?.[0].title).toBe('Claude');
    expect(pool.providers?.[0].providerId).toBe('anthropic');
    expect(pool.providers?.[0].members.map(x => x.name)).toEqual(['red']);
  });
});
