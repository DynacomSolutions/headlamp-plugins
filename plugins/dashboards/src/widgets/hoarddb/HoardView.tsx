/*
 * Draws the HoardDB model (see `join.ts`): one tile for each engine, in a grid that wraps. A tile
 * has the engine icon in the middle of a ring, the engine name and its database count under it.
 * The ring has one section for each node that runs the engine, coloured by its status, with a dot
 * on the primary. The node name and status show on hover. A fixed legend names the nodes, and the
 * footer holds the summary. The tiles scroll when they do not fit: there is no "+N more" tile.
 * Every tile links only to the HoardDB tab of the dashboard.
 */
import Box from '@mui/material/Box';
import React from 'react';
import { ScrollArea } from '../../components/ScrollArea';
import { InternalLink, useResolveLink } from '../../links';
import { WidgetFooter } from '../footer';
import type { PanelStatus } from '../panels/model';
import { darkIconFilter, useRowIconUrl } from '../panels/RowIcon';
import type { PanelSource } from '../panels/sources';
import { StatusMark } from '../panels/StatusMark';
import { useTokens } from '../panels/tokens';
import { useElementSize } from '../promql/useElementSize';
import { arcPath, TAU } from '../sunburst/geometry';
import {
  engineStatusWord,
  type HoardEngine,
  type HoardModel,
  nodeStatusWord,
  ringSectionStatus,
} from './join';

/** The ring, in the units of its 100 by 100 view box. */
export const RING = { outer: 46, inner: 35, gap: 0.07 } as const;

export interface Section {
  node: string;
  /** The instance name, when the source sends the `instances` field. */
  instance?: string;
  role?: string;
  status: PanelStatus;
  primary: boolean;
  /** A short reason for a status that is not ok. */
  note?: string;
  path: string;
  /** The centre of the section, for the primary dot. */
  mid: [number, number];
}

/** The sections of a ring: equal sections with a small gap, clockwise from the top. */
export function sectionsOf(engine: HoardEngine): Section[] {
  const n = engine.nodes.length;
  if (n === 0) return [];
  const step = TAU / n;
  const gap = n === 1 ? 0 : RING.gap;
  const middle = (RING.outer + RING.inner) / 2;
  return engine.nodes.map((node, i) => {
    const start = i * step + gap / 2;
    const end = (i + 1) * step - gap / 2;
    const at = (start + end) / 2;
    return {
      node: node.name,
      instance: node.instance,
      role: node.role,
      status: node.status,
      primary: node.primary,
      note: node.note,
      path: arcPath(RING.inner, RING.outer, start, end),
      mid: [middle * Math.sin(at), -middle * Math.cos(at)],
    };
  });
}

const extraNote = (word: string, note?: string): string | undefined => {
  if (!note) return undefined;
  if (word === 'Recovering' && note.trim().toLowerCase() === 'recovering') return undefined;
  return note;
};

/** The tooltip of a section: the instance name, node, role and status, and the reason if there is one. */
export const sectionTitle = (engine: HoardEngine, s: Section, note?: string): string => {
  const rawNote = note ?? s.note;
  const word = nodeStatusWord(s.status, rawNote);
  const reason = extraNote(word, rawNote);
  return s.instance !== undefined
    ? `${engine.name}, instance ${s.instance}, node ${s.node}, role ${
        s.role ?? 'unknown'
      }, status ${word.toLowerCase()}${reason ? `, reason: ${reason}` : ''}`
    : `${engine.name}, ${s.node}: ${word}${s.primary ? ', primary' : ''}${
        reason ? `. ${reason}` : ''
      }`;
};

/** The tooltip of the icon: the engine with its count, and one line for each instance. */
export const engineTitle = (engine: HoardEngine): string =>
  [
    `${engine.name}: ${engineStatusWord(engine)}, ${engine.countText}`,
    ...engine.nodes.map(n => {
      const word = nodeStatusWord(n.status, n.note);
      const reason = extraNote(word, n.note);
      return n.instance !== undefined
        ? `${n.instance}, node ${n.name}, role ${
            n.role ?? 'unknown'
          }, status ${word.toLowerCase()}${reason ? `, reason: ${reason}` : ''}`
        : `${n.name}: ${word}${n.primary ? ', primary' : ''}${reason ? `. ${reason}` : ''}`;
    }),
  ].join('\n');

/** The vertical layout, in px: the grid gap, the tile padding and gap, and the two label lines. */
export const VERTICAL = {
  gap: 4,
  padX: 2,
  padY: 3,
  inner: 2,
  fontSize: 12,
  lineHeight: 1.2,
  /** The smallest ring, so the engine icon stays readable. */
  minRing: 24,
} as const;

/**
 * The minimum height needed to show `count` vertical tiles at `VERTICAL.minRing` without clipping
 * their labels. When the measured box is shorter, the grid scrolls inside `ScrollArea`.
 */
export function verticalMinHeight(count: number): number {
  if (count <= 0) return 0;
  const tile =
    VERTICAL.minRing +
    2 * VERTICAL.padY +
    2 * VERTICAL.inner +
    Math.ceil(2 * VERTICAL.fontSize * VERTICAL.lineHeight);
  return count * tile + VERTICAL.gap * Math.max(0, count - 1);
}

/**
 * The side of one square ring in the vertical layout. The ring fills the tile: it is the smaller of
 * the free width and the free height of one tile, after the padding, the gaps and the two label
 * lines (name and count). A taller or wider box gives a bigger ring. Width and height are equal.
 */
export function verticalRingSize(box: { width: number; height: number }, count: number): number {
  if (count <= 0 || box.width <= 0 || box.height <= 0) return 0;
  const labels = 2 * VERTICAL.fontSize * VERTICAL.lineHeight;
  const tileHeight = (box.height - VERTICAL.gap * (count - 1)) / count;
  const free = tileHeight - 2 * VERTICAL.padY - 2 * VERTICAL.inner - labels;
  const wide = box.width - 2 * VERTICAL.padX;
  return Math.max(VERTICAL.minRing, Math.floor(Math.min(wide, free)));
}

function EngineRing(props: {
  engine: HoardEngine;
  source: PanelSource | undefined;
  maxSize?: number;
  /** An exact side in px: the ring is then a fixed square. */
  size?: number;
}): JSX.Element {
  const { engine, source, maxSize = 72, size } = props;
  const tk = useTokens();
  const url = useRowIconUrl(source, engine.icon);
  const sections = sectionsOf(engine);
  const track = tk.mode === 'dark' ? 'rgba(255,255,255,0.09)' : 'rgba(0,0,0,0.07)';
  return (
    <Box
      data-hoard-ring
      sx={{
        position: 'relative',
        ...(size !== undefined
          ? { width: size, height: size, flex: 'none' }
          : { width: '100%', maxWidth: maxSize }),
        aspectRatio: '1 / 1',
        mx: 'auto',
      }}
    >
      <svg
        viewBox="-50 -50 100 100"
        width="100%"
        height="100%"
        role="img"
        aria-label={`${engine.name}: ${engineStatusWord(engine)}. ${engine.nodes
          .map(
            n =>
              `${n.instance !== undefined ? `${n.instance} on ` : ''}${n.name} ${nodeStatusWord(
                n.status,
                n.note
              )}${n.primary ? ' (primary)' : ''}`
          )
          .join(', ')}`}
        style={{ display: 'block' }}
      >
        {/* The icon tooltip: the engine, its count and every instance. The circle catches the hover. */}
        <circle data-ring-hit r={RING.outer} fill="transparent">
          <title>{engineTitle(engine)}</title>
        </circle>
        {sections.length === 0 && <path d={arcPath(RING.inner, RING.outer, 0, TAU)} fill={track} />}
        {sections.map(s => {
          const displayStatus = ringSectionStatus(engine, s.status);
          return (
            <path
              key={`${s.instance ?? ''}/${s.node}`}
              data-section={s.node}
              data-instance={s.instance}
              data-section-status={displayStatus}
              data-primary={s.primary ? '' : undefined}
              d={s.path}
              fill={tk.status[displayStatus]}
              opacity={displayStatus === 'unknown' ? 0.55 : 1}
            >
              <title>
                {displayStatus !== s.status
                  ? `${sectionTitle(engine, s)} (engine status ${engineStatusWord(
                      engine
                    ).toLowerCase()})`
                  : sectionTitle(engine, s)}
              </title>
            </path>
          );
        })}
        {sections
          .filter(s => s.primary)
          .map(s => (
            <circle
              key={`p-${s.instance ?? ''}/${s.node}`}
              data-primary-dot
              cx={s.mid[0]}
              cy={s.mid[1]}
              r={3.2}
              fill={tk.mode === 'dark' ? '#101418' : '#ffffff'}
              pointerEvents="none"
            />
          ))}
      </svg>
      <Box
        sx={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          pointerEvents: 'none',
        }}
      >
        {url !== null && engine.icon && (
          <Box
            component="img"
            data-row-icon
            src={url}
            alt={engine.icon.alt}
            sx={{
              width: '36%',
              height: '36%',
              objectFit: 'contain',
              filter: tk.mode === 'dark' ? darkIconFilter(engine.icon.src) : undefined,
            }}
          />
        )}
      </Box>
    </Box>
  );
}

function EngineTile(props: {
  engine: HoardEngine;
  source: PanelSource | undefined;
  link?: string;
  editing: boolean;
  vertical?: boolean;
  /** The measured side of the ring in the vertical layout. */
  ringSize?: number;
}): JSX.Element {
  const { engine, source, link, editing, vertical, ringSize } = props;
  const tk = useTokens();
  const count = engine.countText;
  const body = (
    <Box
      data-engine={engine.name}
      data-engine-status={engine.status}
      title={`${engine.name}: ${engineStatusWord(engine)}${
        engine.issue ? `, ${engine.issue}` : ''
      }. ${count}.`}
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: vertical ? '2px' : '3px',
        ...(vertical
          ? {
              justifyContent: 'center',
              height: '100%',
              boxSizing: 'border-box',
              minHeight: 0,
              overflow: 'hidden',
            }
          : {}),
        minWidth: 0,
        p: vertical ? '3px 2px' : '6px 2px',
        borderRadius: '8px',
        bgcolor: engine.status === 'ok' ? 'transparent' : tk.fill[engine.status],
        '&:hover': { bgcolor: tk.hover },
      }}
    >
      <EngineRing
        engine={engine}
        source={source}
        maxSize={vertical ? 48 : undefined}
        size={vertical && ringSize ? ringSize : undefined}
      />
      <Box
        data-engine-label
        sx={{
          fontSize: VERTICAL.fontSize,
          lineHeight: VERTICAL.lineHeight,
          maxWidth: '100%',
          minWidth: 0,
          textAlign: 'center',
          ...(vertical
            ? { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
            : { overflowWrap: 'anywhere' }),
        }}
      >
        {engine.name}
      </Box>
      <Box
        data-engine-count
        sx={{
          fontSize: VERTICAL.fontSize,
          lineHeight: VERTICAL.lineHeight,
          color: tk.fg2,
          fontVariantNumeric: 'tabular-nums',
          maxWidth: '100%',
          minWidth: 0,
          ...(vertical ? { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } : {}),
        }}
      >
        {count}
      </Box>
    </Box>
  );
  return link && !editing ? (
    <InternalLink to={link} style={{ color: 'inherit', textDecoration: 'none', minWidth: 0 }}>
      {body}
    </InternalLink>
  ) : (
    body
  );
}

function Legend(props: { model: HoardModel }): JSX.Element {
  const { model } = props;
  const tk = useTokens();
  return (
    <Box
      data-legend
      role="list"
      aria-label="Nodes"
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: '2px 14px',
        alignItems: 'center',
        fontSize: 12.5,
        color: tk.fg2,
        flex: 'none',
        px: 0.5,
      }}
    >
      {model.nodes.map(node => (
        <Box
          key={node}
          role="listitem"
          data-legend-node={node}
          sx={{ display: 'inline-flex', alignItems: 'center', gap: '5px', whiteSpace: 'nowrap' }}
        >
          <StatusMark status={model.nodeStatus[node]} size={10} />
          {node}
        </Box>
      ))}
      <Box
        data-legend-primary
        sx={{ display: 'inline-flex', alignItems: 'center', gap: '5px', ml: 'auto' }}
      >
        <svg width="12" height="12" viewBox="-6 -6 12 12" aria-hidden>
          <circle r="5" fill={tk.mut} />
          <circle r="2.6" fill={tk.mode === 'dark' ? '#101418' : '#ffffff'} />
        </svg>
        Primary
      </Box>
    </Box>
  );
}

export function HoardView(props: {
  model: HoardModel;
  source: PanelSource | undefined;
  sourceId: string;
  editing: boolean;
  /** One column of stacked rings, for a tall narrow box. */
  vertical?: boolean;
}): JSX.Element {
  const { model, source, sourceId, editing, vertical } = props;
  const resolveLink = useResolveLink();
  // The vertical grid fills the free height, so its measured box sizes the rings.
  const { ref: gridRef, size: box } = useElementSize<HTMLDivElement>();
  const ringSize = vertical ? verticalRingSize(box, model.engines.length) : 0;
  const minGridHeight = vertical ? verticalMinHeight(model.engines.length) : 0;
  return (
    <Box
      data-hoard
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 1,
        minWidth: 0,
        height: '100%',
        minHeight: 0,
        overflow: 'hidden',
      }}
    >
      <ScrollArea label="Engines">
        <Box
          ref={gridRef}
          data-hoard-grid
          sx={{
            display: 'grid',
            gridTemplateColumns: vertical ? '1fr' : 'repeat(auto-fill, minmax(68px, 1fr))',
            gap: '4px',
            // A vertical box spreads its tiles over the whole height, in rows of equal height.
            // `minmax(0, 1fr)` lets a row go below the tile's content height, so six engines
            // fit a 1 x 15 kiosk box without a scrollbar. Setting `minHeight` to
            // `verticalMinHeight` lets `ScrollArea` scroll on shorter slots without removing
            // `height: 100%`, so resizing back to a tall slot grows the rings again.
            alignContent: vertical ? 'stretch' : 'start',
            ...(vertical
              ? {
                  gridAutoRows: 'minmax(0, 1fr)',
                  height: '100%',
                  minHeight: minGridHeight > 0 ? `${minGridHeight}px` : undefined,
                }
              : {}),
            minWidth: 0,
          }}
        >
          {model.engines.map(engine => (
            <EngineTile
              key={engine.name}
              engine={engine}
              source={source}
              link={resolveLink(engine.link, { panelId: 'hoarddb', sourceId })}
              editing={editing}
              vertical={vertical}
              ringSize={ringSize}
            />
          ))}
        </Box>
      </ScrollArea>
      {!vertical && model.nodes.length > 0 && <Legend model={model} />}
      <WidgetFooter status={model.status}>
        <span data-hoard-summary title={model.summaryTitle}>
          {vertical ? `${model.healthy} of ${model.engines.length} ok` : model.summary}
        </span>
      </WidgetFooter>
    </Box>
  );
}
