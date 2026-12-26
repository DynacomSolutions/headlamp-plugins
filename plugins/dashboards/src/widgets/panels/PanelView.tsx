/*
 * Draws a PanelModel: the status and summary, stats as tiles, rows as a table with fraction bars
 * and links, series as sparklines and rings as sunbursts. Pure rendering, so it is easy to test.
 * Status is never colour alone: each status has its own shape and its own word.
 *
 * The stat tiles, the series plot, the legend and the summary line stay fixed. Only the rows (and
 * the rings and tables that belong with them) scroll, inside one scroll area. No row is folded
 * into a "+N more" line.
 */
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import React from 'react';
import type { FocusRingName } from '../../components/RingFocusButton';
import { RingFocusButton } from '../../components/RingFocusButton';
import { ScrollArea } from '../../components/ScrollArea';
import { iconForArc } from '../../icons/arcIcons';
import { useResolveLink } from '../../links';
import { isAisSource, labelLogo, ProviderIcon, providerLogoIn } from '../ais/providerIcon';
import { WidgetFooter } from '../footer';
import { useElementSize } from '../promql/useElementSize';
import { iconForLabel, useIconMap } from '../runners/icons';
import { SunburstChart } from '../sunburst/SunburstChart';
import { isEmptyPanel, PanelModel, PanelRing, PanelRow, ringToSunburst } from './model';
import { PanelBars } from './PanelBars';
import { PanelLanes } from './PanelLanes';
import { PanelTables } from './PanelTables';
import { RowList } from './RowList';
import { SeriesPlot, useSeriesColours } from './SeriesPlot';
import type { PanelSource } from './sources';
import { Sparkline } from './Sparkline';
import { StatTiles } from './StatTiles';
import { STATUS_WORD, StatusMark, useStatusColours } from './StatusMark';

export { STATUS_WORD, StatusMark, useStatusColours };

/** A compact tile row under this width in px draws its tiles in two columns. */
export const NARROW_STRIP = 330;

export const ringFormat =
  (ring: PanelRing) =>
  (v: number): string => {
    if (ring.unit === 'cores') return `${v >= 100 ? v.toFixed(0) : v.toFixed(2)} cores`;
    if (ring.unit === 'bytes') {
      const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
      let n = v;
      let i = 0;
      while (n >= 1024 && i < units.length - 1) {
        n /= 1024;
        i++;
      }
      return `${n.toFixed(i === 0 || n >= 100 ? 0 : n >= 10 ? 1 : 2)} ${units[i]}`;
    }
    return `${v}`;
  };

/**
 * How the rows draw: a table (`list`), one bar per label with a segment per row (`grouped-bars`),
 * or one bar per label split into a lane per limit (`stacked-lanes`).
 */
export type RowLayout = 'list' | 'grouped-bars' | 'stacked-lanes';
export const ROW_LAYOUTS: ReadonlyArray<RowLayout> = ['list', 'grouped-bars', 'stacked-lanes'];

export interface PanelDisplay {
  /** The status line with the summary. Default on. */
  showSummary: boolean;
  /** The stat tiles. Default on. */
  showStats: boolean;
  rowLayout: RowLayout;
  /** A limit line for the series plot, when the series has none of its own. 0 or missing: none. */
  seriesLimit?: number;
  /** The unit that the plot shows after its numbers, for example `s`. */
  seriesUnit?: string;
  /** One line for each row, with less padding. Default off. */
  compact?: boolean;
  /** The rows of the panel. Default on. Off keeps the stat tiles, the plot and the summary only. */
  showRows?: boolean;
  /** An icon in front of each row whose label is `org/repo`: the repo icon, else the org avatar. Default off. */
  orgIcons?: boolean;
}

export const DEFAULT_DISPLAY: PanelDisplay = {
  showSummary: true,
  showStats: true,
  rowLayout: 'list',
};

/** Reads the display options of a saved widget config. A missing or wrong value gets its default. */
export function displayOf(config: {
  showSummary?: unknown;
  showStats?: unknown;
  rowLayout?: unknown;
  seriesLimit?: unknown;
  seriesUnit?: unknown;
  compact?: unknown;
  showRows?: unknown;
  orgIcons?: unknown;
}): PanelDisplay {
  const limit =
    typeof config.seriesLimit === 'number' && config.seriesLimit > 0
      ? config.seriesLimit
      : undefined;
  const unit = typeof config.seriesUnit === 'string' ? config.seriesUnit.trim().slice(0, 8) : '';
  return {
    ...(limit !== undefined ? { seriesLimit: limit } : {}),
    ...(unit !== '' ? { seriesUnit: unit } : {}),
    showSummary: config.showSummary !== false,
    showStats: config.showStats !== false,
    ...(config.compact === true ? { compact: true } : {}),
    ...(config.showRows === false ? { showRows: false } : {}),
    ...(config.orgIcons === true ? { orgIcons: true } : {}),
    rowLayout:
      config.rowLayout === 'grouped-bars' || config.rowLayout === 'stacked-lanes'
        ? config.rowLayout
        : 'list',
  };
}

export interface PanelViewProps {
  panel: PanelModel;
  kiosk: boolean;
  editing: boolean;
  display?: PanelDisplay;
  /** The source of the panel. Row icons are fetched through it. Without it no icon shows. */
  source?: PanelSource;
  /** The focus view: the rings fill the box, side by side when it is wide, stacked when it is tall. */
  focused?: boolean;
  /** With `focused`: the one ring to show, by ring id or label. No match shows every ring. */
  focusRing?: string;
  /** Opens the focus view of one ring. Set in view mode only. */
  openFocus?: (ring: FocusRingName) => void;
}

export function PanelView({
  panel,
  kiosk,
  editing,
  display = DEFAULT_DISPLAY,
  source,
  focused = false,
  focusRing,
  openFocus,
}: PanelViewProps): JSX.Element {
  const seriesColour = useSeriesColours();
  const onlyRing =
    focused && focusRing
      ? panel.rings.filter(r => r.id === focusRing || r.label.toLowerCase() === focusRing)
      : [];
  const shownRings = onlyRing.length > 0 ? onlyRing : panel.rings;
  // Every row link goes to a Headlamp route or is dropped. This is the one place that decides it.
  const resolveLink = useResolveLink();
  const sourceId = source?.id;
  const panelId = panel.id;
  const rows = React.useMemo(
    () => panel.rows.map(r => ({ ...r, link: resolveLink(r.link, { panelId, sourceId }) })),
    [panel.rows, resolveLink, panelId, sourceId]
  );
  const root = useElementSize<HTMLDivElement>();
  const rowsBox = useElementSize<HTMLDivElement>();
  // The icon map is read once for a minute and shared, so a widget without `orgIcons` asks for nothing new.
  const iconMap = useIconMap(display.orgIcons === true);
  const nameIcon = React.useMemo(
    () => (display.orgIcons ? (r: { label: string }) => iconForLabel(r.label, iconMap) : undefined),
    [display.orgIcons, iconMap]
  );
  // The rows and rings of the AIS source show the logo of the AI provider that a label names.
  const aisSource = isAisSource(sourceId);
  const providerIcon = React.useMemo(
    () =>
      aisSource
        ? (r: PanelRow): JSX.Element | null => {
            const key = providerLogoIn(r.label) ?? providerLogoIn(r.detail?.split(',')[0]);
            return key ? <ProviderIcon name={key} /> : null;
          }
        : undefined,
    [aisSource]
  );
  // The bars and lanes views keep their own legend fixed and scroll only their rows.
  const showRows = display.showRows !== false;
  const ownScroll = showRows && display.rowLayout !== 'list' && panel.rows.length > 0;
  const hasSeries = panel.series.length > 0;
  const plotWidth = root.size.width;
  const plotHeight = Math.max(90, Math.min(220, Math.round(root.size.height * 0.42)));
  const sharedPlot = hasSeries && plotWidth > 0 && root.size.height > 0;
  if (isEmptyPanel(panel)) {
    return (
      <Box data-panel-empty sx={{ p: 1 }}>
        <Typography variant="body2" color="text.secondary">
          This panel has nothing to show right now.
        </Typography>
      </Box>
    );
  }
  // One colour for each series, matched to its row by the label.
  const swatch = sharedPlot
    ? (r: { label: string }) => {
        const i = panel.series.findIndex(s => s.label === r.label);
        return i >= 0 ? seriesColour(i) : undefined;
      }
    : undefined;
  return (
    <Box
      ref={root.ref}
      data-panel={panel.id}
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 1.25,
        minWidth: 0,
        height: '100%',
        minHeight: 0,
        overflow: 'hidden',
      }}
    >
      {display.showStats && panel.stats.length > 0 && (
        <StatTiles
          stats={panel.stats}
          width={root.size.width}
          compact={display.compact}
          // A narrow compact tile row draws its tiles two by two, so no label is cut.
          columns={
            display.compact && root.size.width > 0 && root.size.width < NARROW_STRIP ? 2 : undefined
          }
        />
      )}
      {hasSeries &&
        (sharedPlot ? (
          <SeriesPlot
            series={panel.series.map(s => ({
              ...s,
              limit: s.limit ?? display.seriesLimit,
              unit: s.unit ?? display.seriesUnit,
            }))}
            width={plotWidth}
            height={plotHeight}
          />
        ) : (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
            {panel.series.map((s, i) => (
              <Box
                key={`${s.label}-${i}`}
                data-series
                sx={{
                  display: 'grid',
                  gridTemplateColumns: 'minmax(60px, 30%) 1fr',
                  alignItems: 'center',
                  gap: 1,
                }}
              >
                <Typography variant="caption" color="text.secondary" noWrap>
                  {s.label}
                </Typography>
                <Sparkline label={s.label} points={s.points} />
              </Box>
            ))}
          </Box>
        ))}
      {(panel.rings.length > 0 ||
        panel.tables.length > 0 ||
        (showRows && !ownScroll && rows.length > 0)) && (
        <ScrollArea
          label="Rows"
          sx={ownScroll ? { flex: '0 1 auto', maxHeight: '45%' } : undefined}
        >
          <Box
            ref={rowsBox.ref}
            sx={{
              display: 'flex',
              flexDirection: 'column',
              gap: 1.25,
              minWidth: 0,
              ...(focused ? { height: '100%' } : {}),
            }}
          >
            {panel.rings.length > 0 && (
              <Box
                sx={
                  focused
                    ? {
                        display: 'flex',
                        flexDirection: root.size.width >= root.size.height ? 'row' : 'column',
                        gap: 1,
                        flex: '1 1 0',
                        minHeight: 0,
                      }
                    : { display: 'flex', flexWrap: 'wrap', gap: 2, justifyContent: 'center' }
                }
              >
                {shownRings.map(ring => (
                  <Box
                    key={ring.id}
                    data-ring={ring.id}
                    sx={
                      focused
                        ? { flex: '1 1 0', minWidth: 0, minHeight: 0 }
                        : { width: 'min(320px, 100%)', height: 300, position: 'relative' }
                    }
                  >
                    {panel.rings.length > 1 && !focused && (
                      <Box sx={{ position: 'absolute', top: 0, right: 0, zIndex: 1 }}>
                        <RingFocusButton ring={ring.id} openFocus={openFocus} />
                      </Box>
                    )}
                    <SunburstChart
                      data={ringToSunburst(ring)}
                      title={ring.label}
                      format={ringFormat(ring)}
                      kiosk={kiosk}
                      focused={focused}
                      labelIcon={aisSource ? labelLogo : undefined}
                      arcIcon={aisSource ? undefined : iconForArc}
                    />
                  </Box>
                ))}
              </Box>
            )}
            {showRows && !ownScroll && rows.length > 0 && (
              <RowList
                compact={display.compact}
                rows={rows}
                width={rowsBox.size.width}
                editing={editing}
                source={source}
                swatch={swatch}
                nameIcon={nameIcon}
                liveRepoIcons={display.orgIcons === true}
                providerIcon={providerIcon}
              />
            )}
            {panel.tables.length > 0 && <PanelTables tables={panel.tables} />}
          </Box>
        </ScrollArea>
      )}
      {ownScroll && (
        <Box sx={{ flex: '1 1 0', minHeight: 0, minWidth: 0 }}>
          {display.rowLayout === 'grouped-bars' ? (
            <PanelBars rows={rows} kiosk={kiosk} editing={editing} source={source} />
          ) : (
            <PanelLanes rows={rows} kiosk={kiosk} editing={editing} source={source} />
          )}
        </Box>
      )}
      {display.showSummary && (panel.summary || panel.status !== 'unknown') && (
        // The summary sits in the footer line of the widget frame, in one size and one weight.
        <WidgetFooter status={panel.status}>
          <span data-panel-summary>{panel.summary || STATUS_WORD[panel.status]}</span>
        </WidgetFooter>
      )}
    </Box>
  );
}
