/*
 * The band of the Operations Overview (`agent.usage-pair` with `layout: "band"`): on the left the
 * colour key and one line for each node (CPU, memory, disk, pods and temperature), on the right a
 * row of sunbursts: CPU, memory, storage and GPU. The rings use one node order and one colour for
 * each category, so a node and an owner look the same in every ring. A figure with no data shows
 * "No data", never 0.
 */
import Box from '@mui/material/Box';
import { useTheme } from '@mui/material/styles';
import Tooltip from '@mui/material/Tooltip';
import React from 'react';
import { iconForArc } from '../../icons/arcIcons';
import type { PanelRing } from '../panels/model';
import { ringToSunburst } from '../panels/model';
import { ringFormat } from '../panels/PanelView';
import { useElementSize } from '../promql/useElementSize';
import { SunburstData } from '../sunburst/geometry';
import { LegendSwatch } from '../sunburst/LegendSwatch';
import { NodeColours, NodeRing, useNodeColours } from '../sunburst/NodeRing';
import { inOrder } from '../sunburst/pairModel';
import { BandData } from './data';
import { gpuQueueTrack, gpuSunburst } from './gpu';
import { bandOrder, Line, NodeLines, nodeLines, Seg } from './lines';
import {
  formatRate,
  formatSi,
  KUBERNETES_KEY,
  storageSunburst,
  sumRates,
  SYSTEM_KEY,
} from './storage';
import { fromFocus, pathForArc, toFocus, validPath, zoomData, zoomNames } from './zoom';

export const BAND_RINGS = ['cpu', 'memory', 'storage', 'gpu'] as const;
export type BandRingId = (typeof BAND_RINGS)[number];

/** The ring ids that a config names, in band order. A missing or empty list gives all four. */
export function bandRingIds(config: unknown): BandRingId[] {
  const list = Array.isArray(config) ? config : [];
  const ids = BAND_RINGS.filter(id => list.includes(id));
  return ids.length > 0 ? ids : [...BAND_RINGS];
}

interface RingSpec {
  id: BandRingId;
  title: string;
  data?: SunburstData;
  format: (v: number) => string;
  extra?: string;
  /** The thin outer track, for example the GPU queue. */
  track?: { fraction: number; colour: string; label: string };
  /** The text of an empty ring: no data yet, or none of this kind. */
  empty: string;
}

const PENDING = '#8FD0F5';
const OTHER = '#7b8794';
const IP = '#B39DDB';
const READ = '#2FBF9B';
const WRITE = '#E59BC4';
const HATCH = (c: string): string =>
  `repeating-linear-gradient(45deg, transparent 0 1.5px, ${c} 1.5px 2.2px)`;

const tempColour = (v: number): string => (v >= 90 ? '#F07F3C' : v >= 80 ? '#F5B841' : '#2FBF9B');

function segColour(seg: Seg, colours: NodeColours): string {
  switch (seg.kind) {
    case 'ring':
      return colours.baseColour(seg.key ?? '');
    case 'k8s':
    case 'running':
      return colours.baseColour(KUBERNETES_KEY);
    case 'system':
      return colours.baseColour(SYSTEM_KEY);
    case 'pending':
      return PENDING;
    case 'temp':
      return tempColour(seg.value);
    default:
      return OTHER;
  }
}

const EXTRA_COLOUR = { ip: IP, read: READ, write: WRITE };

/** One thin line with its value right aligned above it. A missing line says "No data". */
function LineCell({ line, colours }: { line?: Line; colours: NodeColours }): JSX.Element {
  const theme = useTheme();
  const bar = (children: React.ReactNode, h: number) => (
    <Box
      sx={{
        display: 'flex',
        height: h,
        borderRadius: '1px',
        overflow: 'hidden',
        bgcolor: 'action.hover',
      }}
    >
      {children}
    </Box>
  );
  if (!line)
    return (
      <Box data-band-cell="empty" sx={{ minWidth: 0, textAlign: 'right' }}>
        <Box component="span" sx={{ fontSize: 11, lineHeight: '13px', color: 'text.disabled' }}>
          No data
        </Box>
      </Box>
    );
  const used = line.segs.reduce((s, x) => s + x.value, 0);
  const free = Math.max(0, line.total - used);
  const hatch = HATCH(theme.palette.text.secondary);
  return (
    <Tooltip title={line.title} arrow placement="top" enterDelay={80}>
      <Box data-band-cell="line" aria-label={line.title} sx={{ minWidth: 0 }}>
        <Box
          component="span"
          sx={{
            display: 'block',
            textAlign: 'right',
            fontSize: 11,
            lineHeight: '13px',
            whiteSpace: 'nowrap',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {line.text}
        </Box>
        {bar(
          <>
            {line.segs.map((s, i) => (
              <Box
                key={`${s.kind}-${s.key ?? i}`}
                sx={{ flex: `${s.value} 1 0`, minWidth: '1px', bgcolor: segColour(s, colours) }}
              />
            ))}
            {free > 0 && <Box sx={{ flex: `${free} 1 0`, backgroundImage: hatch }} />}
          </>,
          4
        )}
        {line.extra && line.extra.length > 0 && (
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: `repeat(${line.extra.length}, minmax(0, 1fr))`,
              columnGap: '6px',
              mt: '3px',
            }}
          >
            {line.extra.map(e => (
              <Box key={e.kind} data-band-extra={e.kind} sx={{ minWidth: 0 }}>
                <Box
                  component="span"
                  sx={{
                    display: 'block',
                    fontSize: 11,
                    lineHeight: '13px',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  <Box component="span" sx={{ color: EXTRA_COLOUR[e.kind], fontWeight: 600 }}>
                    {e.label}
                  </Box>{' '}
                  {e.text}
                </Box>
                {bar(
                  <>
                    <Box
                      sx={{
                        flex: `${Math.min(e.value, e.total)} 1 0`,
                        minWidth: e.value > 0 ? '2px' : 0,
                        bgcolor: EXTRA_COLOUR[e.kind],
                      }}
                    />
                    <Box
                      sx={{ flex: `${Math.max(0, e.total - e.value)} 1 0`, backgroundImage: hatch }}
                    />
                  </>,
                  3
                )}
              </Box>
            ))}
          </Box>
        )}
      </Box>
    </Tooltip>
  );
}

const COLUMNS = ['CPU', 'Memory', 'Disk', 'Pods', 'Temp'] as const;
/**
 * Name, CPU, Memory, Disk, Pods, Temp. Disk and Pods are wider, because they carry the
 * labelled read, write and pod IP lines.
 */
const GRID = [
  'minmax(104px, 1.4fr)',
  'minmax(0, 0.8fr)',
  'minmax(0, 0.8fr)',
  'minmax(0, 1.6fr)',
  'minmax(0, 1.2fr)',
  'minmax(0, 0.8fr)',
].join(' ');

function NodeRow({
  n,
  colours,
  stacked = false,
}: {
  n: NodeLines;
  colours: NodeColours;
  stacked?: boolean;
}): JSX.Element {
  return (
    <Box
      component="li"
      data-band-node={n.name}
      sx={{
        display: 'grid',
        gridTemplateColumns: GRID,
        columnGap: '8px',
        alignItems: 'center',
        flex: stacked ? 'none' : '1 1 0',
        ...(stacked ? { py: '4px' } : { minHeight: 0 }),
        borderBottom: 1,
        borderColor: 'divider',
        '&:last-of-type': { borderBottom: 0 },
      }}
    >
      <Box sx={{ minWidth: 0 }}>
        <Box
          sx={{
            fontSize: 12,
            fontWeight: 700,
            lineHeight: '14px',
            display: 'flex',
            alignItems: 'center',
            gap: '3px',
            minWidth: 0,
          }}
        >
          {n.stalled && (
            <Box
              component="span"
              data-band-stall
              title="IO stall at or above 10%"
              aria-label="IO stall at or above 10%"
              sx={{ color: '#F5B841', fontSize: 11, lineHeight: 1 }}
            >
              ▲
            </Box>
          )}
          <Box
            component="span"
            sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          >
            {n.name}
          </Box>
        </Box>
        <Box
          sx={{
            fontSize: 11,
            lineHeight: '13px',
            color: 'text.secondary',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {n.sub}
        </Box>
      </Box>
      <LineCell line={n.cpu} colours={colours} />
      <LineCell line={n.memory} colours={colours} />
      <LineCell line={n.disk} colours={colours} />
      <LineCell line={n.pods} colours={colours} />
      <LineCell line={n.temp} colours={colours} />
    </Box>
  );
}

export interface BandViewProps {
  cpu?: PanelRing;
  memory?: PanelRing;
  rings: BandRingId[];
  data: BandData;
  loading?: boolean;
  kiosk?: boolean;
  focused?: boolean;
  focusRing?: string;
  fillRound?: boolean;
  /**
   * The zoom of the rings, in the focus path of the dashboard: `[ringId, ...path]` (see `zoom.ts`).
   * A tap on an arc with arcs below it zooms in and `setFocus` pushes the path, so Back goes up.
   * Without `setFocus` the zoom is kept in this view.
   */
  focus?: string[];
  setFocus?: (segments: string[] | null) => void;
}

const GAP = 6;
const STACKED_RING_GAP = 8;
export const BAND_STACK_WIDTH = 680;

/** The side of one ring when `count` rings share the box, on one row or in a grid. */
export function bandRingSize(width: number, height: number, count: number): number {
  if (width <= 0 || height <= 0 || count <= 0) return 0;
  let best = 0;
  for (let cols = 1; cols <= count; cols += 1) {
    const rows = Math.ceil(count / cols);
    const side = Math.min((width - GAP * (cols - 1)) / cols, (height - GAP * (rows - 1)) / rows);
    best = Math.max(best, side);
  }
  return Math.max(0, Math.floor(best));
}

export function BandView({
  cpu,
  memory,
  rings,
  data,
  kiosk = false,
  focused = false,
  focusRing,
  fillRound = false,
  focus,
  setFocus,
}: BandViewProps): JSX.Element {
  const box = useElementSize<HTMLDivElement>();
  const [active, setActive] = React.useState<string | null>(null);
  const [picked, setPicked] = React.useState<string | null>(null);
  const shown = active ?? picked;

  const specs = React.useMemo((): RingSpec[] => {
    const keys = new Map<string, string>();
    for (const r of [cpu, memory]) for (const n of r?.nodes ?? []) keys.set(n.label, n.key);
    const nodeKey = (name: string): string => keys.get(name) ?? `node:${name}`;
    const out: RingSpec[] = [];
    for (const id of rings) {
      if (id === 'cpu' || id === 'memory') {
        const ring = id === 'cpu' ? cpu : memory;
        out.push({
          id,
          title: ring?.label ?? (id === 'cpu' ? 'CPU' : 'Memory'),
          data: ring ? ringToSunburst(ring, { groupBy: 'node' }) : undefined,
          format: ring ? ringFormat(ring) : String,
          empty: 'No data',
        });
      } else if (id === 'storage') {
        const rate = (m: Map<string, number> | undefined) => formatRate(sumRates(m));
        const r = rate(data.read);
        const w = rate(data.write);
        // One shared unit when both rates have it: `R 224 · W 140 MB/s`.
        const unit = r.split(' ').pop();
        const short =
          unit && unit === w.split(' ').pop() && unit !== 'data'
            ? `R ${r.slice(0, -unit.length - 1)} · W ${w.slice(0, -unit.length - 1)} ${unit}`
            : `R ${r} · W ${w}`;
        out.push({
          id,
          title: 'Storage',
          data: data.filesystems ? storageSunburst(data.filesystems, nodeKey) : undefined,
          format: formatSi,
          extra: data.filesystems ? short : undefined,
          empty: 'No data',
        });
      } else {
        out.push({
          id,
          title: 'GPU',
          data: data.gpu && data.gpu.nodes.length > 0 ? gpuSunburst(data.gpu, nodeKey) : undefined,
          format: v => `${Math.round(v)}`,
          extra: data.gpu ? `${data.gpu.queued} queued` : undefined,
          track: data.gpu ? gpuQueueTrack(data.gpu, PENDING) : undefined,
          empty: data.gpu ? 'No GPUs' : 'No data',
        });
      }
    }
    return out;
  }, [cpu, memory, rings, data.filesystems, data.read, data.write, data.gpu]);

  const order = React.useMemo(
    () => bandOrder(specs.flatMap(s => (s.data ? [s.data] : []))),
    [specs]
  );
  const ordered = React.useMemo(
    () => specs.map(s => (s.data ? inOrder(s.data, order) : undefined)),
    [specs, order]
  );
  const [localFocus, setLocalFocus] = React.useState<string[] | null>(null);
  const zoomFocus = setFocus ? focus : localFocus ?? undefined;
  const zoomKey = (zoomFocus ?? []).join('\u0001');
  // What each ring draws: the whole ring, or the arc that the zoom path names as its root.
  const zoomed = React.useMemo(
    () =>
      specs.map((s, i) => {
        const root = ordered[i];
        if (!root) return { root, path: [] as string[], data: root };
        const path = validPath(root, fromFocus(zoomFocus, s.id));
        return { root, path, data: path.length > 0 ? zoomData(root, path) : root };
      }),
    // `zoomKey` stands for `zoomFocus`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [specs, ordered, zoomKey]
  );
  // The unzoomed rings fix the colours. A zoomed ring only adds colours for its new arcs.
  const colours = useNodeColours(
    ordered.map(d => d?.nodes ?? []),
    zoomed.map(z => (z.path.length > 0 ? z.data?.nodes ?? [] : []))
  );
  const select = (id: string) => setPicked(p => (p === id ? null : id));
  const goTo = (ring: string, path: string[]) => {
    setPicked(null);
    setActive(null);
    const segments = toFocus(ring, path);
    if (setFocus) setFocus(segments);
    else setLocalFocus(segments);
  };
  const lines = React.useMemo(
    () =>
      nodeLines(
        order.map(o => o.label),
        {
          cpu,
          memory,
          storage: data.storage,
          pods: data.pods,
          temps: data.temps,
          read: data.read,
          write: data.write,
          stall: data.stall,
        }
      ),
    [order, cpu, memory, data]
  );

  const only =
    focused && focusRing
      ? specs.findIndex(s => s.id === focusRing || s.title.toLowerCase() === focusRing)
      : -1;
  const visible = specs
    .map((s, i) => ({ s, d: ordered[i], z: zoomed[i] }))
    .filter((_, i) => only < 0 || i === only);

  const ringBox = (
    spec: RingSpec,
    root: SunburstData | undefined,
    zoom: { path: string[]; data?: SunburstData } | undefined,
    size: number
  ): JSX.Element => {
    const data = zoom?.data ?? root;
    const path = zoom?.path ?? [];
    const names = root ? zoomNames(root, path) : [];
    return data && root && size > 0 ? (
      <NodeRing
        key={spec.id}
        data={data}
        format={spec.format}
        title={spec.title}
        colours={colours}
        kiosk={kiosk || focused}
        shown={shown}
        onActive={setActive}
        onPick={id => {
          // An arc with arcs below it zooms in. Any other arc only highlights.
          const next = pathForArc(root, path, id);
          if (next) goTo(spec.id, next);
          else select(id);
        }}
        hasPick={picked !== null}
        onClear={() => setPicked(null)}
        level={
          path.length > 0
            ? { name: names[names.length - 1], trail: [spec.title, ...names].join(' › ') }
            : undefined
        }
        onUp={path.length > 0 ? () => goTo(spec.id, path.slice(0, -1)) : undefined}
        size={size}
        arcIcon={iconForArc}
        labelStyle={focused ? 'icons' : 'text'}
        centreExtra={spec.extra}
        outerTrack={spec.track}
      />
    ) : (
      <Box
        key={spec.id}
        data-band-empty={spec.id}
        sx={{
          width: size,
          height: size,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 12,
          color: 'text.secondary',
        }}
      >
        <Box sx={{ fontWeight: 700 }}>{spec.title}</Box>
        {spec.empty}
      </Box>
    );
  };

  if (focused) {
    const side = fillRound
      ? Math.floor(Math.min(box.size.width, box.size.height) / (visible.length > 1 ? 2 : 1) - 4)
      : bandRingSize(box.size.width, box.size.height, visible.length);
    return (
      <Box
        ref={box.ref}
        data-usage-pair
        data-layout="band-focused"
        sx={{
          position: 'absolute',
          inset: 0,
          overflow: 'hidden',
          display: 'flex',
          flexWrap: 'wrap',
          gap: `${GAP}px`,
          alignContent: 'center',
          justifyContent: 'center',
        }}
      >
        {visible.map(v => ringBox(v.s, v.d, v.z, side))}
      </Box>
    );
  }

  const stacked = !kiosk && box.size.width > 0 && box.size.width < BAND_STACK_WIDTH;
  const leftWidth = Math.max(380, Math.min(560, Math.round(box.size.width * 0.34)));
  const ringSide = stacked
    ? Math.max(
        110,
        Math.min(
          180,
          Math.floor((box.size.width - STACKED_RING_GAP) / (visible.length === 1 ? 1 : 2))
        )
      )
    : Math.max(
        0,
        Math.min(
          box.size.height,
          Math.floor((box.size.width - leftWidth - GAP * specs.length) / specs.length)
        )
      );
  const keyEntries: Array<[string, React.ReactNode]> = [
    ['Kubernetes', <LegendSwatch key="k" colour={colours.baseColour(KUBERNETES_KEY)} />],
    ['System', <LegendSwatch key="s" colour={colours.baseColour(SYSTEM_KEY)} />],
    ['Free', <LegendSwatch key="f" hatched />],
    ['Pending', <LegendSwatch key="p" colour={PENDING} />],
    ['Read', <LegendSwatch key="r" colour={READ} />],
    ['Write', <LegendSwatch key="w" colour={WRITE} />],
  ];
  const podsTotal = data.pods?.nodes.reduce((s, n) => s + n.running + n.pending + n.other, 0);
  const slots = data.pods?.nodes.reduce((s, n) => s + (n.allocatable ?? 0), 0);
  const nodeTable = (
    <>
      <Box
        data-band-head
        sx={{
          display: 'grid',
          gridTemplateColumns: GRID,
          columnGap: '8px',
          flex: 'none',
          fontSize: 11,
          lineHeight: '14px',
          fontWeight: 700,
          color: 'text.secondary',
          borderBottom: 1,
          borderColor: 'divider',
        }}
      >
        <span>Node</span>
        {COLUMNS.map(c => (
          <Box key={c} component="span" sx={{ textAlign: 'right' }}>
            {c}
          </Box>
        ))}
      </Box>
      <Box
        component="ul"
        aria-label="Nodes"
        sx={{
          listStyle: 'none',
          m: 0,
          p: 0,
          flex: stacked ? 'none' : '1 1 0',
          ...(stacked ? {} : { minHeight: 0, overflow: kiosk ? 'hidden' : 'auto' }),
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {lines.map(n => (
          <NodeRow key={n.name} n={n} colours={colours} stacked={stacked} />
        ))}
      </Box>
    </>
  );
  return (
    <Box
      ref={box.ref}
      data-usage-pair
      data-layout="band"
      data-band-stacked={stacked ? 'true' : undefined}
      tabIndex={stacked ? 0 : undefined}
      role={stacked ? 'region' : undefined}
      aria-label={stacked ? 'Resources summary' : undefined}
      sx={{
        display: 'flex',
        flexDirection: stacked ? 'column' : 'row',
        alignItems: 'stretch',
        gap: stacked ? '12px' : `${GAP}px`,
        height: '100%',
        width: '100%',
        ...(stacked
          ? {
              overflowY: 'auto',
              overflowX: 'hidden',
              overscrollBehavior: 'contain',
              minHeight: 0,
            }
          : {}),
      }}
    >
      <Box
        data-band-list
        sx={{
          width: stacked ? '100%' : leftWidth,
          flex: 'none',
          minHeight: 0,
          ...(stacked ? { minWidth: 0 } : {}),
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <Box
          data-legend-key
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            columnGap: '10px',
            fontSize: 11,
            lineHeight: '14px',
            flex: 'none',
          }}
        >
          {keyEntries.map(([label, swatch]) => (
            <Box
              key={label}
              component="span"
              sx={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
            >
              {swatch}
              {label}
            </Box>
          ))}
        </Box>
        {stacked ? (
          <Box
            data-band-scroll
            tabIndex={0}
            role="region"
            aria-label="Nodes table"
            sx={{
              overflowX: 'auto',
              overscrollBehavior: 'contain',
              minWidth: 0,
              touchAction: 'pan-x pan-y',
            }}
          >
            <Box sx={{ minWidth: 440, display: 'flex', flexDirection: 'column' }}>
              {nodeTable}
            </Box>
          </Box>
        ) : (
          nodeTable
        )}
        <Box
          data-band-foot
          sx={{
            flex: 'none',
            fontSize: 11,
            lineHeight: '14px',
            color: 'text.secondary',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {data.pods && podsTotal !== undefined
            ? `Pods ${podsTotal} of ${slots}, ${data.pods.unassignedPending} pending with no node`
            : 'Pods: No data'}
          {data.errors.length > 0 ? ` · Not loaded: ${data.errors.join(', ')}` : ''}
        </Box>
      </Box>
      <Box
        data-band-rings
        sx={
          stacked
            ? {
                flex: 'none',
                display: 'grid',
                gridTemplateColumns:
                  visible.length === 1 ? '1fr' : 'repeat(2, minmax(0, 1fr))',
                justifyItems: 'center',
                gap: `${STACKED_RING_GAP}px`,
              }
            : {
                flex: '1 1 0',
                minWidth: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-around',
              }
        }
      >
        {visible.map(v => ringBox(v.s, v.d, v.z, ringSide))}
      </Box>
    </Box>
  );
}
