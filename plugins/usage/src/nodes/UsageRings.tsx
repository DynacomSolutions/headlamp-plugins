/*
 * The Usage dashboard as a dashboard widget (`usage.dashboard-rings`): the same CPU and memory
 * sunbursts as the Usage > Dashboard page, drawn by the same code (NodeView, useNodeTrees,
 * useNodesData). The page keeps its view in the URL. The widget keeps it in local state and never
 * touches the URL: zoom path, selected arc, node and category filters and the ring count.
 * It fills the widget (side by side, or stacked when narrow), fetches once and then only when the
 * dashboard refresh signal changes, and never on a layout drag. In the kiosk it uses the kiosk
 * look (black surfaces, touch filters, no hover) and, as the page does, returns to the overview
 * after the idle time.
 */
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import CircularProgress from '@mui/material/CircularProgress';
import { ThemeProvider } from '@mui/material/styles';
import React from 'react';
import { useNodesSettings } from '../settings';
import { detailFor } from './detail';
import { Filters } from './Filters';
import { kioskQuietSx, useKioskTheme } from './Kiosk';
import { DEFAULT_RINGS, MAX_RINGS, MIN_RINGS } from './nodesUrl';
import { NodeView } from './NodeView';
import { Sunburst } from './Sunburst';
import type { NodeTree, Resource } from './tree';
import { useBoxSize } from './useBoxSize';
import { useIdle } from './useIdle';
import { NodesData, useNodesData } from './useNodesData';
import { useNodeTrees } from './useNodeTrees';

/** The widget settings. */
export interface UsageRingsConfig {
  /** Rings drawn in both charts at the start, 2 to 6. The ring toggle in the widget changes it. */
  rings: number;
  /** Show the node and category filters in the top bar. */
  filters: boolean;
}

export const DEFAULT_RINGS_CONFIG: UsageRingsConfig = { rings: DEFAULT_RINGS, filters: true };

/** A usable ring count: a whole number from 2 to 6, the default for anything else. */
export function ringsOf(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isInteger(n) ? Math.min(MAX_RINGS, Math.max(MIN_RINGS, n)) : DEFAULT_RINGS;
}

interface ViewProps {
  data: NodesData;
  config: UsageRingsConfig;
  kiosk: boolean;
}

/** The height of the heading above a ring in the focus view, in px. */
const FOCUS_HEAD = 20;
const FOCUS_GAP = 4;
/** The share of the radius for the centre disc of a ring that shows alone. */
const SINGLE_CENTRE = 0.4;

/**
 * The ring size and the layout of the focus view: side by side or stacked, whichever gives the
 * bigger rings in the box.
 */
export function focusRingLayout(width: number, height: number): { size: number; stacked: boolean } {
  if (width <= 0 || height <= 0) return { size: 0, stacked: false };
  const side = Math.min((width - FOCUS_GAP) / 2, height - FOCUS_HEAD);
  const stack = Math.min(width, (height - FOCUS_GAP) / 2 - FOCUS_HEAD);
  return side >= stack
    ? { size: Math.max(0, Math.floor(side)), stacked: false }
    : { size: Math.max(0, Math.floor(stack)), stacked: true };
}

/** The ring size for one ring alone: the biggest circle in the box, under its heading. */
export function focusSingleSize(width: number, height: number): number {
  if (width <= 0 || height <= 0) return 0;
  return Math.max(0, Math.floor(Math.min(width, height - FOCUS_HEAD - FOCUS_GAP)));
}

/**
 * The focus view (a small screen): only the two rings, as big as the box allows. No filters, no
 * buttons, no summary. The rings show the whole view at the root, with no zoom. A tap selects an arc.
 */
function FocusedRings({
  data,
  rings,
  only,
}: {
  data: NodesData;
  rings: number;
  /** The one ring to show (`ring=` in the URL). Without it both rings show. */
  only?: Resource;
}): JSX.Element {
  const { cpu, mem } = useNodeTrees(data, [], []);
  const box = useBoxSize<HTMLDivElement>();
  const pair = focusRingLayout(box.width, box.height);
  const size = only ? focusSingleSize(box.width, box.height) : pair.size;
  const stacked = pair.stacked;
  const subject = React.useMemo(() => detailFor(cpu, mem, []).focus, [cpu, mem]);
  // A tap on an arc selects it and the centre names it. A second tap, or a tap beside, clears it.
  const [sel, setSel] = React.useState<string[] | null>(null);
  const chart = (resource: Resource, tree: NodeTree) => (
    <Box
      data-focus-ring={resource}
      sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', flex: 'none' }}
    >
      <Box component="span" sx={{ fontSize: 14, lineHeight: `${FOCUS_HEAD}px`, fontWeight: 600 }}>
        {resource === 'cpu' ? 'CPU' : 'Memory'}
      </Box>
      <Sunburst
        tree={tree}
        resource={resource}
        focus={[]}
        selected={sel}
        onSelect={setSel}
        size={size}
        rings={rings}
        subject={{ label: subject.label, icon: subject.icon }}
        quiet
        // One ring alone is big, so its centre disc is bigger and the centre text reads.
        centre={only ? SINGLE_CENTRE : undefined}
      />
    </Box>
  );
  return (
    <Box sx={{ flex: '1 1 0', minHeight: 0, width: '100%', position: 'relative' }}>
      <Box
        ref={box.ref}
        data-usage-focused
        sx={{
          position: 'absolute',
          inset: 0,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: stacked ? 'column' : 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: `${FOCUS_GAP}px`,
        }}
      >
        {size > 0 && (!only || only === 'cpu') && chart('cpu', cpu)}
        {size > 0 && (!only || only === 'memory') && chart('memory', mem)}
      </Box>
    </Box>
  );
}

/** The view state is local. A new initial ring count (a settings change) restarts it, via `key`. */
function RingsView({
  data,
  config,
  kiosk,
  openFocus,
}: ViewProps & { openFocus?: (ring: Resource) => void }): JSX.Element {
  const settings = useNodesSettings();
  const [nodes, setNodes] = React.useState<string[]>([]);
  const [cats, setCats] = React.useState<string[]>([]);
  const [path, setPath] = React.useState<string[]>([]);
  const [sel, setSel] = React.useState<string[]>([]);
  const [rings, setRings] = React.useState(ringsOf(config.rings));
  const { cpu, mem, alerts } = useNodeTrees(data, nodes, cats);
  // A filter change resets the zoom: its keys may not exist in the new selection.
  const reset = React.useCallback(() => {
    setPath([]);
    setSel([]);
  }, []);
  useIdle(kiosk && (path.length > 0 || sel.length > 0), settings.idleSeconds, reset);
  const toolbar = config.filters ? (
    <Filters
      nodeOptions={data.metrics.map(m => m.node)}
      nodes={nodes}
      cats={cats}
      onNodes={n => {
        setNodes(n);
        reset();
      }}
      onCats={c => {
        setCats(c);
        reset();
      }}
      touch={kiosk}
    />
  ) : undefined;
  return (
    <NodeView
      cpu={cpu}
      mem={mem}
      alerts={alerts}
      path={path}
      sel={sel}
      onSelect={setSel}
      kiosk={kiosk}
      fit
      widget
      rings={rings}
      onRings={setRings}
      // A zoom change clears the selection, as it does on the page.
      onPath={p => {
        setPath(p);
        setSel([]);
      }}
      toolbar={toolbar}
      onFocusRing={openFocus}
    />
  );
}

export function UsageRings(props: {
  config: UsageRingsConfig;
  refreshSignal: number;
  reportRefreshed: (at?: number) => void;
  kiosk: boolean;
  /** The focus view of a small screen: only the rings, as big as the box allows. */
  focused?: boolean;
  /** In the focus view, the one ring to show. */
  focusRing?: Resource;
  /** Opens the focus view of one ring. Set in view mode only. */
  openFocus?: (ring: Resource) => void;
}): JSX.Element {
  const {
    config,
    refreshSignal,
    reportRefreshed,
    kiosk,
    focused = false,
    focusRing,
    openFocus,
  } = props;
  const manual = React.useMemo(
    () => ({ signal: refreshSignal, onLoaded: reportRefreshed }),
    [refreshSignal, reportRefreshed]
  );
  const data = useNodesData(manual);
  const kioskTheme = useKioskTheme();

  let body: React.ReactNode;
  if (data.loading) {
    body = (
      <Box sx={{ display: 'flex', justifyContent: 'center', p: 2 }}>
        <CircularProgress size={24} aria-label="Loading usage" />
      </Box>
    );
  } else if (data.metrics.length === 0) {
    body = data.metricsError ? (
      <Alert severity="error">Could not query the metrics service: {data.metricsError}</Alert>
    ) : (
      <Alert severity="info">
        No node metrics found. Check that node-exporter and cAdvisor metrics are scraped by the
        metrics service.
      </Alert>
    );
  } else {
    body = (
      <>
        {data.stale && !focused && (
          <Alert severity="warning" sx={{ mb: 1 }}>
            Refresh failed, showing the last data received: {data.metricsError}
          </Alert>
        )}
        {(focused ? [] : data.errors).map((e, i) => (
          <Alert key={`${i}:${e}`} severity="warning" sx={{ mb: 1 }}>
            Agent backend unavailable: {e}
          </Alert>
        ))}
        {focused ? (
          <FocusedRings data={data} rings={ringsOf(config.rings)} only={focusRing} />
        ) : (
          <RingsView
            key={ringsOf(config.rings)}
            data={data}
            config={config}
            kiosk={kiosk}
            openFocus={openFocus}
          />
        )}
      </>
    );
  }

  const box = (
    <Box
      data-usage-rings
      sx={{
        height: '100%',
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        // A widget smaller than its content scrolls. In the kiosk it scrolls by touch, with no scrollbar.
        overflowY: focused ? 'hidden' : 'auto',
        ...(kiosk
          ? { scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' }, ...kioskQuietSx }
          : {}),
      }}
    >
      {body}
    </Box>
  );
  return kiosk ? <ThemeProvider theme={kioskTheme}>{box}</ThemeProvider> : box;
}
