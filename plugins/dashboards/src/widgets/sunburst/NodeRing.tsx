/*
 * One node-first ring, drawn as SVG: the node ring, the category ring, the child ring and the free
 * crosshatch of each node. It holds no state. The parent owns the highlight, so one legend can
 * drive several rings (see `UsagePair`), and the parent owns the colours, so the same node and the
 * same category have the same colour in every ring. Every group is its own arc at its real size:
 * no "Other" arc and no top-N cut.
 */
import { useTheme } from '@mui/material/styles';
import React from 'react';
import type { AppIcon } from '../../icons/appIcons';
import { ArcIcon } from '../../icons/ArcIcon';
import type { IconArc } from '../../icons/arcIcons';
import { inkOn } from '../ais/contrast';
import { centreAction, CentreTapTarget } from './centreTap';
import {
  arcPath,
  CENTRE,
  freeKey,
  layoutNodeArcs,
  NodeArcKind,
  NodeArcShape,
  nodeSpan,
  SunburstData,
  SunburstNode,
} from './geometry';
import { childShade, colourAt, Mode } from './palette';
import { canvasMeasure, fitHole, fitRingLabel, FittedLabel, HoleItem, HoleLine } from './ringFit';
import { percent, RADIUS, VIEW } from './shared';

/** Pattern ids must be unique on a page that holds several charts. */
let patternCounter = 0;

/** The side of a logo that only has to exist, in viewBox units. The fit sets the real size. */
const ICON = 7;
/** The largest text of a pool name and of an identity or provider name, in viewBox units. */
const NODE_FONT = 7.5;
const RING_FONT = 6.5;
/** The largest logo that stands alone on an arc, in viewBox units. */
const MAX_ICON = 10;
/** The largest app icon that stands alone on an arc. It is larger, so a big ring reads from afar. */
const MAX_ARC_ICON = 16;
/**
 * The smallest text and logo that show, in CSS pixels. Under the text minimum the text goes and the
 * logo stays. Under the logo minimum the logo goes too. The arc keeps its tooltip and its label for
 * a screen reader.
 */
export const MIN_TEXT_PX = 10;
export const MIN_ICON_PX = 10;
/** The pixels of one viewBox unit when the ring fills its box and has no size of its own. */
const DEFAULT_PX_PER_UNIT = 2.4;

/** The crosshatch: two sets of thin lines at right angles, turned by 45 degrees. */
const HATCH_STEP = 3.4;
const HATCH_OPACITY = 0.42;

export const arcId = (a: Pick<NodeArcShape, 'kind' | 'nodeKey' | 'categoryKey' | 'key'>): string =>
  `${a.kind}\u0000${a.nodeKey}\u0000${a.categoryKey}\u0000${a.key}`;

export const nodeArcId = (nodeKey: string): string =>
  arcId({ kind: 'node', nodeKey, categoryKey: '', key: nodeKey });
export const categoryArcId = (nodeKey: string, categoryKey: string): string =>
  arcId({ kind: 'category', nodeKey, categoryKey, key: categoryKey });
export const freeArcId = (nodeKey: string): string =>
  arcId({ kind: 'free', nodeKey, categoryKey: '', key: freeKey(nodeKey) });

/** The id of the category that holds a child id. Other ids stay as they are. */
export const categoryOf = (id: string): string => {
  const [kind, nodeKey, categoryKey] = id.split('\u0000');
  return kind === 'child' ? categoryArcId(nodeKey, categoryKey) : id;
};

/** The free capacity of a node. */
export const freeOf = (n: Pick<SunburstNode, 'capacity' | 'used'>): number =>
  Math.max(0, nodeSpan(n) - Math.max(0, n.used));

/** What names an arc for a paint function: its kind, its node, its category and its own key. */
export interface ArcRef {
  kind: NodeArcKind;
  nodeKey: string;
  categoryKey: string;
  key: string;
}

/** The fill of an arc and the text colour (`ink`) that reads on it. */
export interface ArcPaint {
  fill: string;
  ink: string;
}

/** What a ring needs to word the text of an arc. */
export interface ArcTextContext {
  nodes: ReadonlyArray<SunburstNode>;
  format: (value: number) => string;
  unit?: string;
  /** The text between the parts of a path. Default ` / `. */
  separator?: string;
}

/**
 * The text of an arc, for its tooltip and its screen reader label. `path` is the names from the node
 * to the arc, `figure` is the value with its share and `note` is the detail of the data, if any.
 */
export function arcText(
  a: NodeArcShape,
  share: number,
  ctx: ArcTextContext
): { path: string; figure: string; note: string; text: string } {
  const { nodes, format, separator = ' / ' } = ctx;
  // A unit such as "agents" is plural. One agent is "1 agent".
  const unit = ctx.unit && a.value === 1 ? ctx.unit.replace(/s$/, '') : ctx.unit;
  const n = nodes.find(x => x.key === a.nodeKey);
  let path = a.label;
  let figure = `${format(a.value)} (${percent(share)})`;
  if (a.kind === 'node' && unit) figure = `${format(a.value)} ${unit} (${percent(share)})`;
  else if (a.kind === 'node') {
    const own = n && nodeSpan(n) > 0 ? ` (${percent(Math.max(0, n.used) / nodeSpan(n))} used)` : '';
    figure = `${format(a.value)} of ${format(n ? nodeSpan(n) : a.value)}${own}`;
  } else if (a.kind === 'free') path = `${a.nodeLabel} free`;
  else if (a.kind === 'category') path = [a.nodeLabel, a.label].join(separator);
  else path = [a.nodeLabel, a.categoryLabel, a.label].join(separator);
  if (a.kind === 'free') figure = `${format(a.value)} (${percent(share)})`;
  if (a.kind === 'category' || a.kind === 'child') {
    if (unit) figure = `${format(a.value)} ${unit} (${percent(share)})`;
  }
  const note = a.kind === 'category' || a.kind === 'child' ? a.detail ?? '' : '';
  const text = `${path}: ${figure}${note ? `, ${note}` : ''}`;
  return { path, figure, note, text };
}

export interface NodeColours {
  baseColour: (categoryKey: string) => string;
  /** The opacity of the node arc. Two tones alternate, so neighbours stay apart. */
  nodeTone: (nodeKey: string) => number;
  mode: Mode;
}

/**
 * Colours that follow the key, not the size or the position in one chart. The categories are
 * sorted over every chart given, so a refresh never repaints a category, a category has the same
 * colour on every node and in every chart. A node keeps its tone by its place in the first list
 * that names it.
 */
/**
 * One colour per category key and one tone per node, shared by the rings that are drawn together.
 * `extra` holds lists that come and go, such as a zoomed ring. Their new keys get the colours after
 * the keys of `lists`, so a zoom never changes the colours of the rings that were already on screen.
 */
export function useNodeColours(
  lists: ReadonlyArray<ReadonlyArray<SunburstNode>>,
  extra: ReadonlyArray<ReadonlyArray<SunburstNode>> = []
): NodeColours {
  const theme = useTheme();
  const mode: Mode = theme.palette.mode === 'dark' ? 'dark' : 'light';
  const sign = (ls: ReadonlyArray<ReadonlyArray<SunburstNode>>) =>
    ls.map(l => l.map(n => `${n.key}:${n.categories.map(c => c.key).join(',')}`).join('|')).join('#');
  const signature = `${sign(lists)}##${sign(extra)}`;
  return React.useMemo(() => {
    const keysOf = (ls: ReadonlyArray<ReadonlyArray<SunburstNode>>) =>
      [...new Set(ls.flatMap(l => l.flatMap(n => n.categories.map(c => c.key))))].sort();
    const base = keysOf(lists);
    const known = new Set(base);
    const categories = [...base, ...keysOf(extra).filter(k => !known.has(k))];
    const colourIndex = new Map(categories.map((k, i) => [k, i]));
    const nodeKeys = [...new Set([...lists, ...extra].flatMap(l => l.map(n => n.key)))];
    const nodeIndex = new Map(nodeKeys.map((k, i) => [k, i]));
    return {
      mode,
      baseColour: (key: string) => colourAt(colourIndex.get(key) ?? 0, mode),
      nodeTone: (key: string) => ((nodeIndex.get(key) ?? 0) % 2 === 0 ? 0.2 : 0.34),
    };
    // `signature` covers every key that matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, mode]);
}

export interface NodeRingProps {
  data: SunburstData;
  format: (value: number) => string;
  /** The title in the centre when nothing is shown, for example `CPU`. */
  title: string;
  colours: NodeColours;
  kiosk?: boolean;
  /** The id of the arc to show, or null. A child id that this ring has not falls back to its category. */
  shown: string | null;
  onActive: (id: string | null) => void;
  onPick: (id: string) => void;
  /** Whether an arc is selected (picked), so a tap on the centre clears it. */
  hasPick?: boolean;
  /** Clears the selection. The centre tap calls it (see `centreTap.tsx`). */
  onClear?: () => void;
  /**
   * Set when the ring is zoomed in: the centre then names the current level (`name`) and shows the
   * way down from the top (`trail`) instead of the title and the share of capacity.
   */
  level?: { name: string; trail: string };
  /** Goes up one level. With it, a tap on the centre goes up when nothing is selected. */
  onUp?: () => void;
  /** The side of the square in px. 0 fills the box. */
  size?: number;
  /** What the values count, for example `agents`. A count has no capacity to fill. */
  unit?: string;
  /** A small logo before a node label in the ring, or null (see `SunburstChartProps`). */
  labelIcon?: (
    label: string,
    size: number,
    at?: { x: number; y: number },
    kind?: ArcRef['kind'],
    /** The fill that the logo sits on, so the logo can keep its contrast with it. */
    onFill?: string
  ) => JSX.Element | null;
  /**
   * The icon of an arc, from its keys (see `iconForArc`). An arc with an icon shows it on the ring
   * where it fits, with its name beside it when the name fits too. It goes before `labelIcon`.
   */
  arcIcon?: (arc: IconArc) => AppIcon | undefined;
  /**
   * What an arc shows. `text` (default): the name of a node, with its icon, and the names of the
   * other arcs when `ringLabels` is set. `icons`: icons only and no text on any arc. The name of a
   * tapped arc then shows in the centre. The focus view uses `icons`.
   */
  labelStyle?: 'text' | 'icons';
  /** The fill and the ink of an arc. An arc that it gives nothing for keeps the default colours. */
  paint?: (arc: ArcRef) => ArcPaint | undefined;
  /** The text between the parts of a path in an arc label. Default ` / `. */
  pathSeparator?: string;
  /** Name the identity and the provider arcs on the ring, where the name fits. */
  ringLabels?: boolean;
  /** The ring draws no `<title>` of its own, because the parent shows a tooltip. */
  customTooltip?: boolean;
  /**
   * An extra small line under the centre text when nothing is shown, for example `R 12 MB/s`. It is
   * the first line to go when the hole is small.
   */
  centreExtra?: string;
  /**
   * A thin track outside the ring, for example the queued GPU work. `fraction` is the part of the
   * full circle (0 to 1, clamped). The track starts at the top and runs clockwise.
   */
  outerTrack?: { fraction: number; colour: string; label: string };
}

export function NodeRing({
  data,
  format,
  title,
  colours,
  kiosk = false,
  shown,
  onActive,
  onPick,
  hasPick = false,
  onClear,
  level,
  onUp,
  size = 0,
  unit,
  labelIcon,
  arcIcon,
  labelStyle = 'text',
  paint,
  pathSeparator,
  ringLabels = false,
  customTooltip = false,
  centreExtra,
  outerTrack,
}: NodeRingProps): JSX.Element {
  const theme = useTheme();
  const instanceId = React.useRef(++patternCounter).current;
  const hatchId = `sb-hatch-${instanceId}`;
  const centreClipId = `sb-centre-${instanceId}`;
  const { baseColour, mode } = colours;

  const nodes = React.useMemo(() => data.nodes ?? [], [data.nodes]);
  const arcs = React.useMemo(() => layoutNodeArcs(nodes, RADIUS), [nodes]);
  const scale = React.useMemo(() => nodes.reduce((s, n) => s + nodeSpan(n), 0), [nodes]);

  // Number the children inside their category on each node, for the alternating shade.
  const siblingIndex = new Map<string, number>();
  const perCategory = new Map<string, number>();
  for (const a of arcs) {
    if (a.kind !== 'child') continue;
    const group = `${a.nodeKey}\u0000${a.categoryKey}`;
    const n = perCategory.get(group) ?? 0;
    siblingIndex.set(arcId(a), n);
    perCategory.set(group, n + 1);
  }
  const shade = (a: NodeArcShape): string =>
    a.kind === 'child'
      ? childShade(baseColour(a.categoryKey), siblingIndex.get(arcId(a)) ?? 0, mode)
      : baseColour(a.categoryKey);

  const used = nodes.reduce((s, n) => s + Math.max(0, n.used), 0);
  const capacity = Math.max(data.capacity, scale);
  const share = (v: number): number => (scale > 0 ? v / scale : 0);
  const shownArc = shown
    ? arcs.find(a => arcId(a) === shown) ?? arcs.find(a => arcId(a) === categoryOf(shown))
    : undefined;

  const textContext: ArcTextContext = { nodes, format, unit, separator: pathSeparator };
  const arcTitle = (a: NodeArcShape): string => arcText(a, share(a.value), textContext).text;

  const summary =
    nodes.length === 0
      ? `${title}: no usage`
      : `${title}: ${format(used)} of ${format(data.capacity)} used on ${
          nodes.length
        } nodes. ${nodes.map(n => `${n.label} ${percent(share(Math.max(0, n.used)))}`).join(', ')}`;

  const surface = theme.palette.background.paper;
  const hatchColour = theme.palette.text.secondary;
  // Hover is a help for a mouse. The kiosk is a touch screen, so a tap selects instead.
  const hoverProps = (id: string) =>
    kiosk ? {} : { onMouseEnter: () => onActive(id), onMouseLeave: () => onActive(null) };
  const related = (a: NodeArcShape): boolean => {
    if (!shown) return true;
    // The shown arc is not in this ring: nothing here is related.
    if (!shownArc) return false;
    if (a.nodeKey !== shownArc.nodeKey) return false;
    if (a.kind === 'node' || shownArc.kind === 'node') return true;
    if (a.kind === 'free' || shownArc.kind === 'free') return a.kind === shownArc.kind;
    return a.categoryKey === shownArc.categoryKey;
  };

  const centreLabel = shownArc ? shownArc.label : level?.name ?? title;
  const centreValue = shownArc ? format(shownArc.value) : format(used);
  const centreSub = shownArc
    ? shownArc.kind === 'node'
      ? `${percent(share(shownArc.value))} of ${unit ?? 'capacity'}`
      : `${shownArc.nodeLabel} · ${percent(share(shownArc.value))}`
    : level
    ? level.trail
    : unit
    ? unit
    : `of ${format(data.capacity)} (${percent(capacity > 0 ? Math.min(1, used / capacity) : 0)})`;

  /**
   * What an arc shows on the ring (see `ringFit.ts`). Without `ringLabels` only a node name shows.
   * Text and logo stay whole and inside the arc. The text shrinks to the minimum size, then goes and
   * leaves the logo. When the logo does not fit either, the arc shows nothing.
   */
  const pxPerUnit = size > 0 ? size / VIEW : DEFAULT_PX_PER_UNIT;
  const family = theme.typography.fontFamily ?? 'sans-serif';
  // A font that loads after the first draw changes the text widths, so the fit runs again.
  const [fontsLoaded, setFontsLoaded] = React.useState(0);
  React.useEffect(() => {
    const fonts = typeof document === 'undefined' ? undefined : document.fonts;
    if (!fonts?.addEventListener) return undefined;
    const again = (): void => setFontsLoaded(n => n + 1);
    fonts.addEventListener('loadingdone', again);
    return () => fonts.removeEventListener('loadingdone', again);
  }, []);
  const labels = React.useMemo(() => {
    const measure = canvasMeasure(family);
    const minFont = MIN_TEXT_PX / pxPerUnit;
    const minIcon = MIN_ICON_PX / pxPerUnit;
    const out: Array<{ arc: NodeArcShape; fit: FittedLabel; icon?: AppIcon }> = [];
    for (const a of arcs) {
      const kind = a.kind === 'node' || a.kind === 'category' || a.kind === 'child' ? a.kind : null;
      if (!kind) continue;
      const appIcon = arcIcon?.({
        kind,
        nodeKey: a.nodeKey,
        categoryKey: a.categoryKey,
        key: a.key,
        label: a.label,
      });
      const hasIcon = appIcon !== undefined || !!labelIcon?.(a.label, ICON, undefined, kind);
      // Only a node shows its name unless `ringLabels` is set. The icons-only style shows no name.
      const named = labelStyle === 'text' && (kind === 'node' || ringLabels);
      if (!named && !hasIcon) continue;
      const fit = fitRingLabel(
        { inner: a.inner, outer: a.outer, start: a.start, end: a.end },
        {
          text: named ? a.label : '',
          hasIcon,
          weight: kind === 'node' ? 600 : 500,
          maxFont: kind === 'node' ? NODE_FONT : RING_FONT,
          minFont,
          maxIcon: appIcon ? MAX_ARC_ICON : MAX_ICON,
          minIcon,
          measure,
        }
      );
      if (fit) out.push({ arc: a, fit, icon: appIcon });
    }
    return out;
    // `fontsLoaded` only asks for a new measure when a font arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arcs, ringLabels, labelIcon, arcIcon, labelStyle, pxPerUnit, family, fontsLoaded]);

  // The centre text. It stays inside the hole: it shrinks to the minimum size, breaks into two
  // lines when it can, and leaves out the lines that do not fit (the tooltip names the arc).
  const centre = React.useMemo((): HoleLine[] => {
    const items: HoleItem[] = [
      { id: 'value', text: centreValue, base: 22, weight: 600, canSplit: false, rank: 0 },
      { id: 'label', text: centreLabel, base: 9.5, weight: 400, canSplit: true, rank: 1 },
      { id: 'sub', text: centreSub, base: 8, weight: 400, canSplit: true, rank: 2 },
    ];
    if (centreExtra && !shownArc)
      items.push({ id: 'extra', text: centreExtra, base: 8, weight: 400, canSplit: true, rank: 3 });
    // Show the lines in reading order: label, value, sub, extra.
    const order = ['label', 'value', 'sub', 'extra'];
    const sorted = items.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    const hole = RADIUS * CENTRE;
    const minFont = MIN_TEXT_PX / pxPerUnit;
    const measure = canvasMeasure(family);
    const lines = fitHole(sorted, { hole, minFont, measure });
    if (lines.length > 0 || minFont <= 5) return lines;
    return fitHole(sorted, { hole, minFont: Math.min(minFont, 5), measure });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centreLabel, centreValue, centreSub, centreExtra, pxPerUnit, family, fontsLoaded]);

  return (
    <svg
      role="img"
      aria-label={summary}
      data-ring={title}
      viewBox={`${-VIEW / 2} ${-VIEW / 2} ${VIEW} ${VIEW}`}
      style={{
        width: size > 0 ? Math.round(size) : '100%',
        height: size > 0 ? Math.round(size) : '100%',
        flex: 'none',
        display: 'block',
        touchAction: 'manipulation',
      }}
    >
      <defs>
        <pattern
          id={hatchId}
          patternUnits="userSpaceOnUse"
          width={HATCH_STEP}
          height={HATCH_STEP}
          patternTransform="rotate(45)"
        >
          <path
            d={`M0 0H${HATCH_STEP}M0 0V${HATCH_STEP}`}
            stroke={hatchColour}
            strokeOpacity={HATCH_OPACITY}
            strokeWidth={0.4}
            fill="none"
          />
        </pattern>
        <clipPath id={centreClipId}>
          <circle r={RADIUS * CENTRE - 1.5} />
        </clipPath>
      </defs>
      {arcs.map(a => {
        const d = arcPath(a.inner, a.outer, a.start, a.end);
        if (!d) return null;
        const id = arcId(a);
        const dim = shown !== null && !related(a);
        const isFree = a.kind === 'free';
        const common = {
          d,
          fillRule: 'evenodd' as const,
          'data-arc': a.kind,
          'data-key': a.key,
          'data-node': a.nodeKey,
          'data-dim': dim ? 'true' : undefined,
          onClick: () => onPick(id),
          style: { cursor: 'pointer', outline: 'none', opacity: dim ? 0.4 : 1 },
          ...hoverProps(id),
        };
        const painted = a.kind === 'free' ? undefined : paint?.(a);
        const fill = isFree
          ? `url(#${hatchId})`
          : painted
          ? painted.fill
          : a.kind === 'node'
          ? theme.palette.text.primary
          : shade(a);
        const style = {
          fill,
          fillOpacity: a.kind === 'node' && !painted ? colours.nodeTone(a.nodeKey) : 1,
          stroke: isFree ? hatchColour : surface,
          strokeOpacity: isFree ? 0.3 : 1,
          strokeWidth: isFree ? 0.4 : 0.75,
        };
        const interactive = a.kind === 'node' || a.kind === 'category' || isFree;
        return interactive ? (
          <path
            key={id}
            {...common}
            {...style}
            role="button"
            tabIndex={0}
            aria-label={arcTitle(a)}
            onKeyDown={e => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onPick(id);
              }
            }}
            onFocus={kiosk ? undefined : () => onActive(id)}
            onBlur={kiosk ? undefined : () => onActive(null)}
          >
            {!customTooltip && <title>{arcTitle(a)}</title>}
          </path>
        ) : (
          <path key={id} {...common} {...style} role="img" aria-label={arcTitle(a)}>
            {!customTooltip && <title>{arcTitle(a)}</title>}
          </path>
        );
      })}
      {labels.map(({ arc: a, fit, icon: appIcon }) => {
        const kind = a.kind as ArcRef['kind'];
        const mid = (a.start + a.end) / 2;
        const r = (a.inner + a.outer) / 2;
        const x = r * Math.sin(mid);
        const y = -r * Math.cos(mid);
        // Turn the label with the arc and keep it upright. Along the tangent the text runs round
        // the ring. Along the radius it runs out from the centre. An icon alone stays upright.
        const deg = (mid * 180) / Math.PI;
        const turn =
          fit.along === 'tangent'
            ? deg > 90 && deg < 270
              ? deg + 180
              : deg
            : Math.sin(mid) < 0
            ? deg + 90
            : deg - 90;
        const iconOnly = fit.text === '';
        // The logo goes before the text. Together they are centred on the middle of the arc.
        const left = x - fit.length / 2;
        const painted = paint?.(a);
        // An app icon sits on the colour of its category, so its ink follows that colour.
        const ink =
          painted?.ink ??
          (appIcon && kind !== 'node'
            ? inkOn(baseColour(a.categoryKey))
            : theme.palette.text.primary);
        const icon =
          fit.icon > 0 ? (
            appIcon ? (
              <g transform={`translate(${left.toFixed(3)} ${(y - fit.icon / 2).toFixed(3)})`}>
                <ArcIcon icon={appIcon} size={fit.icon} color={ink} />
              </g>
            ) : (
              labelIcon?.(a.label, fit.icon, { x: left, y: y - fit.icon / 2 }, kind, painted?.fill)
            )
          ) : null;
        const id = arcId(a);
        return (
          <g
            key={`label-${id}`}
            data-label-along={fit.along}
            data-label-arc={a.kind}
            data-label-key={a.key}
            data-label-node={a.nodeKey}
            data-label-icon-only={iconOnly ? 'true' : undefined}
            transform={
              iconOnly ? undefined : `rotate(${turn.toFixed(2)} ${x.toFixed(3)} ${y.toFixed(3)})`
            }
            // The label dims with its arc, so a dimmed arc never keeps a full-strength label.
            style={{ pointerEvents: 'none', opacity: shown !== null && !related(a) ? 0.4 : 1 }}
          >
            {icon && (
              <g data-node-icon={a.key} style={{ color: ink }}>
                {icon}
              </g>
            )}
            {fit.text && (
              <text
                data-node-label={a.key}
                data-ring-label={a.kind}
                x={left + (fit.icon > 0 ? fit.icon + fit.gap : 0)}
                y={y}
                textAnchor="start"
                dominantBaseline="central"
                fontSize={fit.font}
                fontWeight={kind === 'node' ? 600 : 500}
                fill={ink}
                {...(fit.exact
                  ? { textLength: fit.textWidth, lengthAdjust: 'spacingAndGlyphs' }
                  : {})}
              >
                {fit.text}
              </text>
            )}
          </g>
        );
      })}
      <g
        data-sunburst-centre
        clipPath={`url(#${centreClipId})`}
        style={{ pointerEvents: 'none' }}
        textAnchor="middle"
        fill={theme.palette.text.primary}
      >
        {centre.map((line, i) => (
          <text
            key={`${line.id}-${i}`}
            data-centre-line={line.id}
            y={line.y}
            dominantBaseline="central"
            fontSize={line.font}
            fontWeight={line.id === 'value' ? 600 : undefined}
            fill={line.id === 'value' ? undefined : theme.palette.text.secondary}
            style={line.id === 'value' ? { fontVariantNumeric: 'tabular-nums' } : undefined}
          >
            {line.text}
          </text>
        ))}
      </g>
      {outerTrack && outerTrack.fraction > 0 && (
        <path
          data-outer-track
          d={arcPath(RADIUS + 1, VIEW / 2, 0, Math.min(1, outerTrack.fraction) * Math.PI * 2)}
          fill={outerTrack.colour}
        >
          <title>{outerTrack.label}</title>
        </path>
      )}
      {onClear && (
        <CentreTapTarget
          r={RADIUS * CENTRE - 1.5}
          action={centreAction(hasPick, onUp !== undefined)}
          onClear={onClear}
          onUp={onUp}
        />
      )}
    </svg>
  );
}
