/*
 * The stat tiles of a panel: no box and no divider. A large number sits over a small chip with the
 * status mark and the label. The chip carries the status tint, so the tint stays small and the
 * number stays calm. Only the worst non-zero tile colours its number. A zero value fades out. Status
 * is a shape and a word, never colour alone.
 */
import Box from '@mui/material/Box';
import React from 'react';
import type { PanelStatus, Stat } from './model';
import { StatusMark } from './StatusMark';
import { useTokens } from './tokens';

const RANK: Record<PanelStatus, number> = { crit: 3, warn: 2, unknown: 1, ok: 0 };
const isZero = (s: Stat): boolean => s.value.trim() === '0';

/** The index of the worst tile with a real (non-zero) value, or -1 when every tile is fine or zero. */
export function worstStat(stats: Stat[]): number {
  let best = -1;
  let rank = 0;
  stats.forEach((s, i) => {
    if (!isZero(s) && RANK[s.status] > rank) {
      rank = RANK[s.status];
      best = i;
    }
  });
  return best;
}

/** A tile is narrow when its share of the row is under 100 px. */
const NARROW = 100;
/** The numeral size in px by value length: short, medium, long. */
const SIZE = [34, 26, 20];
const SIZE_NARROW = [28, 22, 17];

const sizeIndex = (v: string): number => (v.length <= 3 ? 0 : v.length <= 5 ? 1 : 2);

/** The numeral size of a tile row. Every tile has the size that the longest value needs. */
export const tileSize = (stats: ReadonlyArray<Stat>, narrow: boolean): number =>
  (narrow ? SIZE_NARROW : SIZE)[Math.max(0, ...stats.map(s => sizeIndex(s.value)))];

/** The height of the tile row in px. */
export const TILES_HEIGHT = 68;
/** The same for a compact tile row: a smaller numeral, a tighter chip. */
export const TILES_HEIGHT_COMPACT = 54;
/** The numeral of a compact row is this share of the normal size. */
export const COMPACT_SCALE = 0.8;

/**
 * `textTiles` are the indexes of tiles whose value is a name, not a number (for example the active
 * member of a pool). A text tile gets twice the width, keeps the numeral size of the number tiles
 * (it does not shrink them) and cuts a name that is too long with an ellipsis. The full name is in
 * its tooltip.
 */
/** Approximate glyph width (em) for tabular numerals when scaling to fit a tile width. */
const STAT_GLYPH = 0.65;
/** Smallest numeral size in px when scaling down to fit a narrow tile. */
const MIN_STAT_SIZE = 12;

export function StatTiles(props: {
  stats: Stat[];
  width: number;
  textTiles?: ReadonlyArray<number>;
  /** Tiles that set the numeral size, when several tile rows must share one size. Default: these tiles. */
  sizeFrom?: ReadonlyArray<Stat>;
  /** The width share of each tile (default 1; a text tile is 2). A longer label gets a larger share. */
  weights?: ReadonlyArray<number>;
  /**
   * A fixed number of tiles in each row, for a narrow widget. The tiles fill a grid, the rows grow
   * with the tiles, and a text tile takes a whole row so that its name is not cut. The numeral size
   * stays the one of a tile with room (never the small size).
   */
  columns?: number;
  /** Smaller numerals and a tighter chip, so the row needs less height. */
  compact?: boolean;
  /** Small inline pairs (number, then label) that wrap, for a box with very little height. */
  inline?: boolean;
}): JSX.Element {
  const { stats, width, textTiles = [], sizeFrom, weights: shares, columns, compact } = props;
  const tk = useTokens();
  if (props.inline) {
    const worstIndex = worstStat(stats);
    return (
      <Box
        data-stats
        data-stats-inline
        sx={{ display: 'flex', flexWrap: 'wrap', gap: '2px 10px', flex: 'none', minWidth: 0 }}
      >
        {stats.map((s, i) => {
          const zero = isZero(s);
          const hot = i === worstIndex && (s.status === 'warn' || s.status === 'crit');
          return (
            <Box
              key={`${s.label}-${i}`}
              data-stat
              data-stat-worst={i === worstIndex ? '' : undefined}
              title={`${s.label}: ${s.value}`}
              sx={{
                display: 'inline-flex',
                alignItems: 'baseline',
                gap: '4px',
                minWidth: 0,
                maxWidth: '100%',
                whiteSpace: 'nowrap',
                fontSize: 12,
                lineHeight: 1.3,
                color: zero ? tk.mut : tk.fg2,
              }}
            >
              <Box
                component="span"
                sx={{
                  fontSize: 15,
                  fontVariantNumeric: 'tabular-nums',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  color: zero ? tk.mut : hot ? tk.status[s.status] : tk.fg,
                }}
              >
                {s.value}
              </Box>
              <span data-stat-chip>{s.label}</span>
            </Box>
          );
        })}
      </Box>
    );
  }
  const weight = (i: number): number => shares?.[i] ?? (textTiles.includes(i) ? 2 : 1);
  const weights = stats.reduce((n, _s, i) => n + weight(i), 0);
  const narrow = columns === undefined && width > 0 && width / Math.max(1, weights) < NARROW;
  const worst = worstStat(stats);
  const sizedStats = sizeFrom ?? stats.filter((_s, i) => !textTiles.includes(i));
  const baseSize = Math.round(tileSize(sizedStats, narrow) * (compact ? COMPACT_SCALE : 1));
  const nonTextIndexes = stats.map((_, i) => i).filter(i => !textTiles.includes(i));
  let size = baseSize;
  if (width > 0 && nonTextIndexes.length > 0 && sizedStats.length > 0) {
    const gapPx = columns === undefined ? (narrow ? 6 : 10) : 10;
    const tileWidthFor = (i: number): number =>
      columns !== undefined
        ? (width - gapPx * Math.max(0, columns - 1)) / Math.max(1, columns)
        : ((width - gapPx * Math.max(0, stats.length - 1)) * weight(i)) / Math.max(1, weights);
    const minTileWidth = Math.min(...nonTextIndexes.map(tileWidthFor));
    const longest = Math.max(1, ...sizedStats.map(s => s.value.length));
    if (minTileWidth > 0) {
      const maxFit = Math.floor(minTileWidth / (longest * STAT_GLYPH));
      size = Math.min(baseSize, Math.max(MIN_STAT_SIZE, maxFit));
    }
  }
  return (
    <Box
      data-stats
      data-stat-columns={columns}
      sx={
        columns === undefined
          ? {
              display: 'flex',
              gap: narrow ? '6px' : '10px',
              height: compact ? TILES_HEIGHT_COMPACT : TILES_HEIGHT,
              flex: 'none',
              alignItems: 'flex-start',
              pt: '4px',
            }
          : {
              display: 'grid',
              gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              gap: '6px 10px',
              flex: 'none',
              alignItems: 'start',
              pt: '4px',
            }
      }
    >
      {stats.map((s, i) => {
        const zero = isZero(s);
        const isWorst = i === worst;
        return (
          <Box
            key={`${s.label}-${i}`}
            data-stat
            data-stat-worst={isWorst ? '' : undefined}
            sx={
              columns === undefined
                ? { flex: `${weight(i)} 1 0`, minWidth: 0 }
                : { minWidth: 0, ...(textTiles.includes(i) ? { gridColumn: '1 / -1' } : {}) }
            }
          >
            <Box
              component="div"
              title={s.value}
              sx={{
                fontSize: size,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                lineHeight: 1.05,
                letterSpacing: '-0.01em',
                whiteSpace: 'nowrap',
                fontVariantNumeric: 'tabular-nums',
                color: zero
                  ? tk.mut
                  : isWorst && (s.status === 'warn' || s.status === 'crit')
                  ? tk.status[s.status]
                  : tk.fg,
              }}
            >
              {s.value}
            </Box>
            <Box
              data-stat-chip
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                maxWidth: '100%',
                mt: compact ? '3px' : '6px',
                px: '7px',
                py: compact ? '1px' : '2px',
                borderRadius: '10px',
                fontSize: narrow ? 11.5 : 12.5,
                lineHeight: 1.3,
                color: zero ? tk.mut : tk.fg,
                bgcolor: zero ? 'transparent' : tk.fill[s.status],
                boxShadow: zero ? `inset 0 0 0 1px ${tk.line}` : 'none',
              }}
            >
              <Box sx={{ display: 'flex', opacity: zero ? 0.4 : 1 }}>
                <StatusMark status={s.status} size={11} />
              </Box>
              <Box
                component="span"
                sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
              >
                {s.label}
              </Box>
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}
