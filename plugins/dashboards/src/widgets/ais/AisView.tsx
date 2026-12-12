/*
 * Draws the AIS model (see `join.ts`): fixed stat tiles on top, a fixed legend with one colour for
 * each limit window, then one scroll area with the groups. A group is a pool or a provider (its
 * identities that are in no pool). Every identity is one thin line: its name on the left (a small
 * icon before it when the login needs attention, a small dot after it for the served or registry
 * active member of a pool), its limit windows as thin bars stacked in the middle (the colour of a
 * window is the colour of the legend, never written on the line). Every bar has its own lane: the bar, then
 * its countdown (the time to the reset of that window: "3d 4h", "5h 12m"), then its percentage in the status
 * colour of that window. A reset in the past shows "now", muted. A bar with no valid reset shows no
 * countdown. Model windows (for example "Weekly (Fable)") show their own percentage too, but they never set
 * the status of an identity, a pool or the widget (see `join.ts`). All lines (pool, member, provider
 * identity) share the same columns: the name column has one width, so the bars, the countdowns and the
 * percentages stand at the same x on every line, and the indent of a member stays inside the name column.
 * A narrow widget makes the tracks shorter and never drops a countdown or a percentage. One timer redraws the countdowns
 * every 30 s. The tooltip of a line lists every window with its percentage and reset time.
 *
 * The pool is a line of its own with two text rows: the name and "Pool total, N members". Its bars are
 * the joint usage of all members (see `jointLimits`). A member with no data for a window shows an
 * empty dashed lane there. Every row is drawn: nothing folds into a "+N more" line and no group is
 * named "Other". A row links only to a dashboard tab (see `links.tsx`).
 *
 * A narrow widget (under STACK_WIDTH, measured on the widget, not on the window) draws the stat
 * tiles in a small grid on top, then one column of lines.
 */
import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import Tooltip from '@mui/material/Tooltip';
import React from 'react';
import { FitRows } from '../../components/FitRows';
import { ScrollArea } from '../../components/ScrollArea';
import { InternalLink, useResolveLink } from '../../links';
import { WidgetFooter } from '../footer';
import { limitColours } from '../panels/limitColours';
import type { Stat } from '../panels/model';
import { StatTiles } from '../panels/StatTiles';
import { STATUS_WORD, StatusMark } from '../panels/StatusMark';
import { useTokens } from '../panels/tokens';
import { useElementSize } from '../promql/useElementSize';
import { COUNTDOWN_PAST, COUNTDOWN_TICK_MS, formatCountdown } from './countdown';
import type { AisGroup, AisIdentity, AisJoint, AisModel, AisPoolProvider } from './join';
import { ProviderIcon } from './providerIcon';

/** A widget at least this wide draws the status key. A row at least WIDE_ROW wide draws wide columns. */
export const WIDE_WIDTH = 640;
export const WIDE_ROW = 520;
/** A widget at least this wide draws the identities of a group in two columns. */
export const TWO_COLUMNS = 1000;
/** An overview widget narrower than this draws its stat tiles in a small grid (see `isStacked`). */
export const STACK_WIDTH = 560;
/** The number of stat tiles in each row of a stacked widget. */
export const STACK_TILE_COLUMNS = 3;
/** True when the widget is narrow: the stat tiles in a grid, no status key. */
export const isStacked = (width: number): boolean => width > 0 && width < STACK_WIDTH;
/** The width of the countdown after each bar, with a gap on the left, in px. */
export const COUNTDOWN_WIDTH = 46;
/** The width of the percentage after each countdown, with a gap on the left, in px. */
export const PERCENT_WIDTH = 32;
/** The least width of the bar track, as in the grid of a line. */
const TRACK_MIN = 24;
/** The width of the name column of every line, in px. The indent of a member is inside it. */
export const nameColumn = (wideRow: boolean): number => (wideRow ? 250 : 186);
/** The indent of a pool member inside the name column, with its rail, in px. */
const MEMBER_INDENT = 12;
/** The height of an identity line, a pool provider line and the pool line, in px. */
export const LINE_HEIGHT = 24;
export const PROVIDER_LINE_HEIGHT = 36;
export const POOL_LINE_HEIGHT = 42;
const GROUP_HEIGHT = 27;
/**
 * The compact box (2 columns by 10 rows, about 290 by 430 px): a narrower name column, a lower line
 * and 11 px text in every lane. A lane is 12 px high, so a line is as high as its windows need.
 * No countdown and no percentage is dropped: the columns only get narrower.
 */
const COMPACT_NAME = 150;
const COMPACT_LINE = 22;
const COMPACT_PROVIDER_LINE = 34;
const COMPACT_INDENT = 6;
const COMPACT_POOL_LINE = 44;
const COMPACT_FONT = 11;
const COMPACT_LANE = 11;
const COMPACT_COUNTDOWN_WIDTH = 46;
const COMPACT_PERCENT_WIDTH = 32;
/** The short name of a window in the compact key; the full name stays in the tooltip. */
export const compactKeyName = (name: string): string => {
  const m = /^Weekly \((.+)\)$/.exec(name);
  return m ? `${m[1].replace(/^Third-party$/, '3rd-party')} wk` : name;
};
/** The most px of one bar, and of one lane (the bar and its countdown text) in a line. */
const BAR_MAX = 6;
const LANE_MAX = 12;
/** The font size of the countdown and of the percentage of a bar, in px. One size for every line. */
export const LANE_FONT = 7.5;
/**
 * The focus view (a small screen) reads from a distance, so its text is at least 12 px: the lane
 * font, the lane height and the countdown and percentage columns are larger.
 */
export const FOCUS_FONT = 12;
const FOCUS_LANE = 15;
const FOCUS_COUNTDOWN_WIDTH = 54;
const FOCUS_PERCENT_WIDTH = 40;
const clamp = (f: number): number => Math.min(1, Math.max(0, f));

/**
 * The time now in ms, redrawn every COUNTDOWN_TICK_MS. One timer serves the whole widget and the
 * cleanup stops it on unmount. It makes no fetch: the countdowns are derived from the reset times.
 */
export function useNow(tickMs: number = COUNTDOWN_TICK_MS): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), tickMs);
    return () => clearInterval(id);
  }, [tickMs]);
  return now;
}

const LINK_STYLE: React.CSSProperties = { color: 'inherit', textDecoration: 'none' };

/** A reset time for people: "2026-11-22 14:00 UTC" for a valid time, else the text as written. */
export function formatReset(raw: string): string {
  const at = Date.parse(raw);
  return Number.isFinite(at)
    ? `${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC`
    : raw;
}

/** The text of a line for its tooltip and its label: the identity, its login and every window. */
export function lineDetails(
  identity: AisIdentity,
  windows: ReadonlyArray<string>,
  joint?: AisJoint,
  heading?: string
): string[] {
  const out: string[] = [];
  if (joint) {
    out.push(heading ?? `${identity.name}: ${poolTotalText(joint.members)}`);
    if (!heading && joint.reporting < joint.members)
      out.push(`${joint.reporting} of ${joint.members} members report`);
    for (const l of joint.limits) {
      out.push(
        [
          `${l.name}: ${l.value}`,
          l.reporting < joint.members ? `${l.reporting} of ${joint.members} members report` : '',
          l.resetsAt ? `resets ${formatReset(l.resetsAt)}` : '',
        ]
          .filter(t => t !== '')
          .join(', ')
      );
    }
    return out;
  }
  out.push(`${identity.provider} / ${identity.name}`);
  if (identity.login) out.push(`Login: ${identity.login.word}`);
  if (identity.allowed === false) out.push('Pool role: Not allowed');
  for (const name of windows) {
    const l = identity.limits.find(x => x.name === name && x.fraction !== undefined);
    out.push(
      l
        ? `${name}: ${l.value}${l.resetsAt ? `, resets ${formatReset(l.resetsAt)}` : ''}`
        : `${name}: no data`
    );
  }
  return out;
}

const poolTotalText = (members: number): string =>
  `Pool total, ${members} ${members === 1 ? 'member' : 'members'}`;

/** The narrowest compact count tile of the focus view, in px (the chip label must stay readable). */
const FOCUS_TILE_MIN = 64;
/** The count tiles that stay when the focus view is too narrow for all of them, in order. */
const FOCUS_TILE_KEEP = ['Sessions', 'Logged in', 'Expired', 'Pools'];

/**
 * The count tiles of the focus view: one row of compact tiles. When the width cannot hold every
 * tile, only Sessions, Logged in, Expired and Pools stay (the tiles that tell most).
 */
export function focusTiles(stats: ReadonlyArray<Stat>, width: number): Stat[] {
  if (width <= 0) return [...stats];
  const room = Math.max(1, Math.floor((width + 6) / (FOCUS_TILE_MIN + 6)));
  if (stats.length <= room) return [...stats];
  // First drop the zero tiles that tell least (Expiring, Serving, Logged out).
  const isZero = (s: Stat): boolean => s.value.trim() === '0';
  const noZero = stats.filter(s => !(isZero(s) && !FOCUS_TILE_KEEP.includes(s.label)));
  if (noZero.length <= room) return noZero;
  return stats.filter(s => FOCUS_TILE_KEEP.includes(s.label)).slice(0, room);
}

/** Estimated width of a one-line key (swatch, name and gap for each window), in px. */
export const legendWidth = (names: ReadonlyArray<string>): number =>
  names.reduce((n, name) => n + 23 + Math.ceil(name.length * 6.6) + 12, 0);

function Legend(props: {
  limits: string[];
  wide: boolean;
  oneLine?: boolean;
  tight?: boolean;
}): JSX.Element {
  const tk = useTokens();
  const colours = React.useMemo(() => limitColours(props.limits, tk.mode), [props.limits, tk.mode]);
  return (
    <Box
      data-legend
      role="list"
      aria-label="Limits"
      sx={{
        display: 'flex',
        flexWrap: props.oneLine ? 'nowrap' : 'wrap',
        overflow: props.oneLine ? 'hidden' : undefined,
        gap: props.oneLine ? '0 12px' : props.tight ? '0 8px' : '2px 20px',
        alignItems: 'center',
        fontSize: props.oneLine ? 12 : props.tight ? 11 : 12.5,
        color: tk.fg2,
        flex: 'none',
      }}
    >
      {props.limits.map(name => {
        const c = colours.get(name);
        return (
          <Box
            key={name}
            role="listitem"
            data-legend-item={name}
            title={props.tight ? name : undefined}
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: props.tight ? '3px' : '5px',
              whiteSpace: 'nowrap',
            }}
          >
            <Box
              data-swatch={c?.colour}
              sx={{
                width: props.tight ? 10 : 18,
                height: 6,
                borderRadius: '3px',
                flex: 'none',
                bgcolor: c?.colour,
                opacity: c?.opacity,
              }}
            />
            {props.tight ? compactKeyName(name) : name}
          </Box>
        );
      })}
      {props.wide && (
        <Box sx={{ display: 'inline-flex', gap: 1.5, ml: 'auto' }}>
          {(['crit', 'warn', 'ok'] as const).map(s => (
            <Box key={s} sx={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
              <StatusMark status={s} size={11} />
              {STATUS_WORD[s]}
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );
}

function GroupHeader(props: {
  group: AisGroup;
  link?: string;
  editing: boolean;
  /** A narrow widget: the header wraps, so the note under the name is never cut. */
  stacked?: boolean;
}): JSX.Element {
  const { group, link, editing, stacked } = props;
  const tk = useTokens();
  const n = group.members.length;
  const title = (
    <Box component="span" sx={{ fontSize: 14, fontWeight: 600 }}>
      {group.title}
    </Box>
  );
  return (
    <Box
      data-ais-group={group.key}
      data-group-kind={group.kind}
      role="heading"
      aria-level={3}
      sx={{
        display: 'flex',
        alignItems: 'baseline',
        gap: 1,
        gridColumn: '1 / -1',
        flex: 'none',
        px: 1.5,
        pt: '8px',
        minWidth: 0,
        ...(stacked
          ? { flexWrap: 'wrap', columnGap: 1, rowGap: 0, pb: '2px' }
          : { height: GROUP_HEIGHT, whiteSpace: 'nowrap' }),
        boxShadow: `inset 0 -1px 0 ${tk.line2}`,
      }}
    >
      {/* A pool is named by its name only. Only a provider group has a logo. */}
      {group.kind !== 'pool' && (
        <Box
          data-group-icon
          sx={{ flex: 'none', alignSelf: 'center', display: 'inline-flex', color: tk.fg }}
        >
          <ProviderIcon name={group.title} />
        </Box>
      )}
      {link && !editing ? (
        <InternalLink to={link} style={LINK_STYLE}>
          {title}
        </InternalLink>
      ) : (
        title
      )}
      <Box component="span" sx={{ fontSize: 12, color: tk.fg2, minWidth: 0 }}>
        {n} {n === 1 ? 'identity' : 'identities'}
      </Box>
    </Box>
  );
}

/** The small marks after a name: the served member (a dot) and the registry active member (a ring). */
function MemberMarks(props: { identity: AisIdentity }): JSX.Element {
  const { identity } = props;
  const tk = useTokens();
  const registryOnly = identity.active && !identity.serving;
  return (
    <>
      {identity.serving && (
        <Box
          component="span"
          data-serving-mark
          role="img"
          aria-label="Serving"
          title="The gateway served this member last, so the agents of the pool run as this login now."
          sx={{ flex: 'none', width: 7, height: 7, borderRadius: '50%', bgcolor: tk.status.ok }}
        />
      )}
      {registryOnly && (
        <Box
          component="span"
          data-active-mark
          role="img"
          aria-label={identity.serving === undefined ? 'Active' : 'Registry active'}
          title={
            identity.serving === undefined
              ? 'The registry lists this member as active.'
              : 'The registry lists this member as active, but the gateway serves another member.'
          }
          sx={{
            flex: 'none',
            width: 7,
            height: 7,
            borderRadius: '50%',
            boxShadow: `inset 0 0 0 1.5px ${
              identity.serving === undefined ? tk.status.ok : tk.fg2
            }`,
          }}
        />
      )}
    </>
  );
}

/** The window names to draw on a line: those of its pool first, then its own, in the display order. */
function laneNames(
  identity: AisIdentity,
  order: ReadonlyArray<string>,
  poolWindows: ReadonlyArray<string>
): string[] {
  const own = identity.limits.filter(l => l.fraction !== undefined).map(l => l.name);
  return order.filter(n => own.includes(n) || poolWindows.includes(n));
}

/**
 * One thin line: the name (with a login icon and the marks) and the stacked bars, each with its
 * countdown and its percentage. The pool line and provider line share the same grid with a second
 * text row under the name.
 */
function IdentityLine(props: {
  identity: AisIdentity;
  /** The windows to draw, in the display order. A window that the identity lacks is drawn empty. */
  windows: string[];
  colours: ReturnType<typeof limitColours>;
  /** The time now in ms, for the countdowns. */
  now: number;
  link?: string;
  editing: boolean;
  wide: boolean;
  /** A pool line: the joint usage, the line under the name and a toggle in front. */
  pool?: {
    joint: AisJoint;
    sub: string;
    open: boolean;
    onToggle: () => void;
  };
  /** A provider line under a pool: the provider logo, its joint usage and a toggle in front. */
  poolProvider?: {
    provider: AisPoolProvider;
    poolTitle: string;
    sub: string;
    open: boolean;
    onToggle: () => void;
  };
  /** Indent steps inside the name column: 0 (top), 1 (provider under pool), 2 (member under provider). */
  indent?: 0 | 1 | 2;
  /** The focus view: text of at least 12 px, a flexible name column. */
  focused?: boolean;
  /** The compact box: see `COMPACT_NAME`. */
  compact?: boolean;
}): JSX.Element {
  const {
    identity,
    windows,
    colours,
    now,
    link,
    editing,
    wide,
    pool,
    poolProvider,
    indent,
    focused = false,
    compact = false,
  } = props;
  const countdownWidth = focused
    ? FOCUS_COUNTDOWN_WIDTH
    : compact
    ? COMPACT_COUNTDOWN_WIDTH
    : COUNTDOWN_WIDTH;
  const percentWidth = focused
    ? FOCUS_PERCENT_WIDTH
    : compact
    ? COMPACT_PERCENT_WIDTH
    : PERCENT_WIDTH;
  const laneFont = focused ? FOCUS_FONT : compact ? COMPACT_FONT : LANE_FONT;
  const tk = useTokens();
  const isJoint = pool !== undefined || poolProvider !== undefined;
  const joint = pool?.joint ?? poolProvider?.provider.joint;
  const baseHeight = compact
    ? pool
      ? COMPACT_POOL_LINE
      : poolProvider
      ? COMPACT_PROVIDER_LINE
      : COMPACT_LINE
    : pool
    ? POOL_LINE_HEIGHT
    : poolProvider
    ? PROVIDER_LINE_HEIGHT
    : LINE_HEIGHT;
  // The focus view grows a line so that every lane has room for 12 px text.
  const height = focused
    ? Math.max(baseHeight, windows.length * FOCUS_LANE + 6)
    : compact
    ? Math.max(baseHeight, windows.length * COMPACT_LANE + 2)
    : baseHeight;
  const indentLevel = indent ?? (poolProvider ? 1 : 0);
  const laneTrack = tk.mode === 'dark' ? 'rgba(255,255,255,0.09)' : 'rgba(0,0,0,0.07)';
  const login = identity.login;
  const loginProblem = !isJoint && (login?.status === 'warn' || login?.status === 'crit');
  const notAllowed = !isJoint && identity.allowed === false;
  const heading = poolProvider
    ? `${poolProvider.poolTitle} / ${poolProvider.provider.title}: ${poolProvider.sub}`
    : undefined;
  const details = lineDetails(identity, windows, joint, heading);
  const hasData = windows.some(w =>
    identity.limits.some(l => l.name === w && l.fraction !== undefined)
  );
  // The lanes fill the height of the line, so the line never grows. A lane holds one bar, its
  // countdown and its percentage.
  const lane = focused
    ? FOCUS_LANE
    : compact
    ? COMPACT_LANE
    : Math.max(1, Math.min(LANE_MAX, Math.floor(height / Math.max(1, windows.length))));
  const barHeight = Math.max(1, Math.min(isJoint ? 5 : BAR_MAX, lane - 2));
  const name = (
    <Box
      component="span"
      sx={{
        fontSize: pool ? 14 : compact ? 12 : 13,
        fontWeight: isJoint ? 600 : undefined,
        color: notAllowed ? tk.mut : undefined,
      }}
    >
      {identity.name}
    </Box>
  );
  return (
    <Tooltip
      placement="top-start"
      enterDelay={250}
      title={
        <Box data-line-tip sx={{ fontSize: 12, lineHeight: 1.5 }}>
          {details.map((d, i) => (
            <div key={i}>{d}</div>
          ))}
        </Box>
      }
    >
      <Box
        data-ais-row={poolProvider ? undefined : identity.key}
        data-pool-provider={poolProvider ? poolProvider.provider.key : undefined}
        data-row-status={identity.status}
        data-line
        data-active={identity.active ? '' : undefined}
        data-serving={identity.serving ? '' : undefined}
        data-not-allowed={notAllowed ? '' : undefined}
        sx={{
          display: 'grid',
          gridTemplateColumns: `${
            focused ? 'minmax(60px, 34%)' : `${compact ? COMPACT_NAME : nameColumn(wide)}px`
          } minmax(${TRACK_MIN + countdownWidth + percentWidth}px, 1fr)`,
          columnGap: compact ? '4px' : '10px',
          alignItems: 'center',
          height,
          flex: 'none',
          minWidth: 0,
          pl: compact ? 0.5 : 1.5,
          pr: compact ? 0.5 : 1.5,
          ...(isJoint ? { gridColumn: '1 / -1' } : {}),
          opacity: notAllowed ? 0.72 : undefined,
          bgcolor: loginProblem && login ? tk.fill[login.status] : 'transparent',
          boxShadow: pool ? `inset 0 -1px 0 ${tk.line2}` : `inset 0 -1px 0 ${tk.line}`,
        }}
      >
        <Box
          data-ais-label
          sx={{
            minWidth: 0,
            lineHeight: 1.15,
            // The indent of a provider or member and its rail stay inside the name column, so the
            // bars of every line start at the same x.
            ...(indentLevel > 0
              ? {
                  alignSelf: 'stretch',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'center',
                  ml: `${(compact ? COMPACT_INDENT : MEMBER_INDENT) * indentLevel}px`,
                  pl: compact ? '5px' : indentLevel === 1 ? '8px' : '10px',
                  borderLeft: `2px solid ${tk.line2}`,
                }
              : {}),
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: '5px', minWidth: 0 }}>
            {pool && (
              <ButtonBase
                data-pool-toggle
                aria-expanded={pool.open}
                aria-label={`${pool.open ? 'Fold' : 'Expand'} ${identity.name}`}
                onClick={pool.onToggle}
                sx={{ flex: 'none', fontSize: 12, width: 16, height: 16, color: tk.fg2 }}
              >
                {pool.open ? '▾' : '▸'}
              </ButtonBase>
            )}
            {poolProvider && (
              <>
                <ButtonBase
                  data-provider-toggle
                  aria-expanded={poolProvider.open}
                  aria-label={`${poolProvider.open ? 'Fold' : 'Expand'} ${
                    poolProvider.provider.title
                  } in ${poolProvider.poolTitle}`}
                  onClick={poolProvider.onToggle}
                  sx={{ flex: 'none', fontSize: 12, width: 16, height: 16, color: tk.fg2 }}
                >
                  {poolProvider.open ? '▾' : '▸'}
                </ButtonBase>
                <ProviderIcon name={poolProvider.provider.title} />
              </>
            )}
            {loginProblem && login && (
              <Box
                component="span"
                data-login={login.status}
                title={`Login: ${login.word}`}
                sx={{ display: 'inline-flex', flex: 'none' }}
              >
                <StatusMark status={login.status} size={11} />
              </Box>
            )}
            <Box
              sx={{
                minWidth: 0,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {link && !editing ? (
                <InternalLink to={link} style={LINK_STYLE}>
                  {name}
                </InternalLink>
              ) : (
                name
              )}
            </Box>
            {!isJoint && <MemberMarks identity={identity} />}
            {notAllowed && (
              <Box
                component="span"
                data-not-allowed-mark
                role="img"
                aria-label="Not allowed"
                title="Not allowed in this pool"
                sx={{
                  flex: 'none',
                  width: 7,
                  height: 2,
                  borderRadius: '1px',
                  bgcolor: tk.mut,
                }}
              />
            )}
          </Box>
          {pool && (
            <Box
              component="span"
              data-pool-sub
              sx={{
                display: 'block',
                pl: '21px',
                fontSize: focused ? FOCUS_FONT : compact ? COMPACT_FONT : 11.5,
                color: tk.mut,
                // The compact name column is narrow: the note wraps instead of a cut.
                whiteSpace: compact ? 'normal' : 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {pool.sub}
            </Box>
          )}
          {poolProvider && (
            <Box
              component="span"
              data-provider-sub
              sx={{
                display: 'block',
                pl: '21px',
                fontSize: focused ? FOCUS_FONT : 11,
                color: tk.mut,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {poolProvider.sub}
            </Box>
          )}
        </Box>
        {hasData ? (
          <Box
            data-bar
            role="img"
            aria-label={details.join('. ')}
            sx={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}
          >
            {windows.map(laneName => {
              const limit = identity.limits.find(
                l => l.name === laneName && l.fraction !== undefined
              );
              const c = colours.get(laneName);
              const f = clamp(limit?.fraction ?? 0);
              const text = limit
                ? compact
                  ? formatCountdown(limit.resetsAt, now).replace(' ', '')
                  : formatCountdown(limit.resetsAt, now)
                : '';
              const past = text === COUNTDOWN_PAST;
              return (
                <Box
                  key={laneName}
                  data-lane={laneName}
                  data-missing={limit ? undefined : ''}
                  sx={{ display: 'flex', alignItems: 'center', height: lane, minWidth: 0 }}
                >
                  <Box
                    data-track
                    sx={{
                      flex: '1 1 0',
                      minWidth: 0,
                      height: barHeight,
                      position: 'relative',
                      borderRadius: '2px',
                      overflow: 'hidden',
                      bgcolor: limit ? laneTrack : 'transparent',
                      ...(limit ? {} : { boxShadow: `inset 0 0 0 1px ${tk.line2}` }),
                    }}
                  >
                    {limit && (
                      <Box
                        data-segment={laneName}
                        data-fill={limit.fraction}
                        sx={{
                          position: 'absolute',
                          left: 0,
                          top: 0,
                          bottom: 0,
                          width: f > 0 ? `max(2px, ${f * 100}%)` : 0,
                          borderRadius: '2px',
                          bgcolor: c?.colour,
                          opacity: c?.opacity,
                        }}
                      />
                    )}
                  </Box>
                  {
                    <Box
                      data-countdown={text === '' ? undefined : laneName}
                      data-countdown-past={past ? '' : undefined}
                      sx={{
                        // A fixed width with a gap on the left: the tracks of all lines end in
                        // the same column and the text never touches the bar.
                        flex: 'none',
                        width: countdownWidth,
                        boxSizing: 'border-box',
                        pl: '4px',
                        overflow: 'hidden',
                        textAlign: 'right',
                        whiteSpace: 'nowrap',
                        fontSize: laneFont,
                        lineHeight: `${lane}px`,
                        fontVariantNumeric: 'tabular-nums',
                        color: past ? tk.mut : tk.fg2,
                      }}
                    >
                      {text !== '' && <span data-countdown-text>{text}</span>}
                    </Box>
                  }
                  <Box
                    data-percent={limit ? laneName : undefined}
                    data-status={limit?.status}
                    sx={{
                      flex: 'none',
                      width: percentWidth,
                      boxSizing: 'border-box',
                      pl: '6px',
                      overflow: 'hidden',
                      textAlign: 'right',
                      whiteSpace: 'nowrap',
                      fontSize: laneFont,
                      lineHeight: `${lane}px`,
                      fontVariantNumeric: 'tabular-nums',
                      color: limit ? tk.status[limit.status] : tk.mut,
                    }}
                  >
                    {limit?.value ?? ''}
                  </Box>
                </Box>
              );
            })}
          </Box>
        ) : (
          <Box data-no-limits sx={{ fontSize: focused ? FOCUS_FONT : 11.5, color: tk.mut }}>
            {isJoint ? 'No member reports' : 'No limit data'}
          </Box>
        )}
      </Box>
    </Tooltip>
  );
}

/** The pool as an identity: the joint limits of all members and the joint status. */
function poolIdentity(group: AisGroup, joint: AisJoint): AisIdentity {
  return {
    key: group.key,
    name: group.title,
    provider: 'Pool',
    limits: joint.limits,
    active: false,
    status: joint.status,
    link: group.link,
  };
}

/** One provider inside a pool as an identity: the joint limits of its members. */
function providerIdentity(poolTitle: string, provider: AisPoolProvider): AisIdentity {
  return {
    key: provider.key,
    name: provider.title,
    provider: poolTitle,
    limits: provider.joint.limits,
    active: false,
    status: provider.joint.status,
    link: provider.link,
  };
}

/** The line under a pool name: provider and member counts, and how many members report. */
export function poolSub(joint: AisJoint, providerCount?: number): string {
  if (providerCount !== undefined && providerCount > 1) {
    return joint.reporting < joint.members
      ? `${providerCount} providers, ${joint.reporting} of ${joint.members} report`
      : `${providerCount} providers, ${joint.members} ${
          joint.members === 1 ? 'member' : 'members'
        }`;
  }
  return joint.reporting < joint.members
    ? `Pool total, ${joint.reporting} of ${joint.members} members report`
    : poolTotalText(joint.members);
}

/** The line under a pool provider name: member count and how many members report. */
export function providerSub(joint: AisJoint): string {
  return joint.reporting < joint.members
    ? `${joint.reporting} of ${joint.members} report`
    : `${joint.members} ${joint.members === 1 ? 'member' : 'members'}`;
}

export type AisViewMode = 'overview' | 'console';

export function AisView(props: {
  model: AisModel;
  sourceId: string;
  kiosk: boolean;
  editing: boolean;
  /** `console` is the AIS tab: one list, no stat tiles. */
  view?: AisViewMode;
  /** Collapse pool providers by default. Defaults to true in Overview and false in Console tab. */
  minimisePools?: boolean;
  /** The focus view: the stat tiles, then only the whole lines that fit, then "+N more". */
  focused?: boolean;
  /** Inline count pairs and a tighter key, so the whole tree fits a small box. Off by default. */
  compact?: boolean;
}): JSX.Element {
  const { model, sourceId, editing, focused = false, compact = false } = props;
  const consoleView = props.view === 'console';
  const minimisePools = props.minimisePools ?? !consoleView;
  const tk = useTokens();
  const now = useNow();
  const resolveLink = useResolveLink();
  const root = useElementSize<HTMLDivElement>();
  // A pool starts open until the user folds it. The state belongs to the widget, not to the data.
  const [folded, setFolded] = React.useState<ReadonlySet<string>>(new Set());
  const togglePool = (key: string): void =>
    setFolded(prev => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  // Provider overrides relative to `minimisePools`. Reset when `minimisePools` changes.
  const [providerOverrides, setProviderOverrides] = React.useState<ReadonlySet<string>>(new Set());
  React.useEffect(() => {
    setProviderOverrides(new Set());
  }, [minimisePools]);
  const toggleProvider = (key: string): void =>
    setProviderOverrides(prev => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const isProviderOpen = (key: string): boolean =>
    minimisePools ? providerOverrides.has(key) : !providerOverrides.has(key);
  const columns = !consoleView && !focused && root.size.width >= TWO_COLUMNS ? 2 : 1;
  const wide = root.size.width >= WIDE_WIDTH;
  const wideRow = root.size.width / columns >= WIDE_ROW;
  const stacked = !consoleView && isStacked(root.size.width);
  const colours = React.useMemo(() => limitColours(model.limits, tk.mode), [model.limits, tk.mode]);
  const [shown, setShown] = React.useState(Number.MAX_SAFE_INTEGER);
  // Every link goes to the AIS tab of the dashboard, or is dropped.
  const linkOf = (raw: string | undefined): string | undefined =>
    resolveLink(raw, { panelId: 'ais', sourceId });
  // One flat list of lines: a group header or a pool line, then its provider and member lines.
  const rows: JSX.Element[] = model.groups.flatMap(group => {
    const pool = group.kind === 'pool' && group.joint ? group : undefined;
    const open = !folded.has(group.key);
    const poolWindows = pool?.joint?.limits.map(l => l.name) ?? [];
    const providers = pool?.providers ?? [];
    const out: JSX.Element[] = [];
    if (pool && pool.joint) {
      out.push(
        <IdentityLine
          key={group.key}
          identity={poolIdentity(pool, pool.joint)}
          windows={model.limits.filter(n => poolWindows.includes(n))}
          colours={colours}
          now={now}
          link={linkOf(pool.link)}
          editing={editing}
          wide={wideRow}
          focused={focused}
          compact={compact}
          pool={{
            joint: pool.joint,
            sub: poolSub(pool.joint, providers.length),
            open,
            onToggle: () => togglePool(group.key),
          }}
        />
      );
    } else {
      out.push(
        <GroupHeader
          key={group.key}
          group={group}
          link={linkOf(group.link)}
          editing={editing}
          stacked={stacked}
        />
      );
    }
    if (pool && open && providers.length > 0) {
      for (const provider of providers) {
        const provOpen = isProviderOpen(provider.key);
        const providerWindows = provider.joint.limits.map(l => l.name);
        out.push(
          <IdentityLine
            key={provider.key}
            identity={providerIdentity(pool.title, provider)}
            windows={model.limits.filter(n => providerWindows.includes(n))}
            colours={colours}
            now={now}
            link={linkOf(provider.link ?? pool.link)}
            editing={editing}
            wide={wideRow}
            focused={focused}
            compact={compact}
            poolProvider={{
              provider,
              poolTitle: pool.title,
              sub: providerSub(provider.joint),
              open: provOpen,
              onToggle: () => toggleProvider(provider.key),
            }}
            indent={1}
          />
        );
        if (provOpen)
          for (const identity of provider.members)
            out.push(
              <IdentityLine
                key={`${provider.key}:${identity.key}`}
                identity={identity}
                windows={laneNames(identity, model.limits, providerWindows)}
                colours={colours}
                now={now}
                link={linkOf(identity.link)}
                editing={editing}
                wide={wideRow}
                focused={focused}
                compact={compact}
                indent={2}
              />
            );
      }
    } else if (!pool || open) {
      for (const identity of group.members)
        out.push(
          <IdentityLine
            key={`${group.key}:${identity.key}`}
            identity={identity}
            windows={laneNames(identity, model.limits, poolWindows)}
            colours={colours}
            now={now}
            link={linkOf(identity.link)}
            editing={editing}
            wide={wideRow}
            focused={focused}
            compact={compact}
            indent={pool !== undefined ? 1 : 0}
          />
        );
    }
    return out;
  });
  // The focus view draws the key only for the windows of the lines that show, and only on one line.
  const rowWindows = (r: JSX.Element): string[] =>
    (r.props as { windows?: string[] }).windows ?? [];
  const windowsOf = (count: number): string[] =>
    model.limits.filter(n => rows.slice(0, count).some(r => rowWindows(r).includes(n)));
  // Whether the key shows depends on the first two lines only, which always show, so the key never
  // flips on and off as the lines are counted. The names are those of the lines that show.
  const guaranteed = windowsOf(2);
  const fromShown = windowsOf(Math.min(shown, rows.length));
  // A latch: when fewer than two lines show with the key, the key stays off until the box changes.
  const [keyOff, setKeyOff] = React.useState(false);
  const boxKey = `${root.size.width}x${root.size.height}`;
  React.useLayoutEffect(() => setKeyOff(false), [boxKey]);
  React.useLayoutEffect(() => {
    if (focused && !keyOff && shown < Math.min(2, rows.length) && rows.length > 0) setKeyOff(true);
  }, [focused, keyOff, shown, rows.length]);
  const focusKey =
    !focused || keyOff
      ? []
      : legendWidth(fromShown) <= root.size.width
      ? fromShown
      : legendWidth(guaranteed) <= root.size.width
      ? guaranteed
      : [];
  return (
    <Box
      ref={root.ref}
      data-ais
      data-ais-view={consoleView ? 'console' : 'overview'}
      data-ais-layout={stacked ? 'stacked' : wide ? 'wide' : 'compact'}
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: focused || compact ? 0.5 : 1,
        minWidth: 0,
        height: '100%',
        minHeight: 0,
        overflow: 'hidden',
      }}
    >
      {!consoleView && model.stats.length > 0 && (
        <StatTiles
          // The focus view keeps the count tiles only, in small tiles, so more lines fit.
          stats={
            focused
              ? focusTiles(
                  model.stats.filter((_s, i) => !model.textTiles.includes(i)),
                  root.size.width
                )
              : model.stats
          }
          width={root.size.width}
          textTiles={focused ? [] : model.textTiles}
          columns={stacked && !focused ? STACK_TILE_COLUMNS : undefined}
          compact={focused}
          inline={compact && !focused}
        />
      )}
      {!focused && model.limits.length > 0 && (
        <Legend limits={model.limits} wide={wide} tight={compact} />
      )}
      {focusKey.length > 0 && <Legend limits={focusKey} wide={false} oneLine />}
      {focused ? (
        <FitRows label="Limits by pool and identity" rows={rows} onShown={setShown} />
      ) : (
        <ScrollArea label="Limits by pool and identity">
          <Box
            data-ais-list
            data-columns={columns}
            sx={{
              display: 'grid',
              gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              columnGap: '28px',
              alignContent: 'start',
              minWidth: 0,
            }}
          >
            {rows}
          </Box>
        </ScrollArea>
      )}
      <WidgetFooter status={model.status}>
        <span data-ais-summary>
          {consoleView && model.loginSummary !== ''
            ? `${model.summary}. Logins: ${model.loginSummary}`
            : model.summary}
        </span>
      </WidgetFooter>
    </Box>
  );
}
