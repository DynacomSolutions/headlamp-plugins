/*
 * The two charts of the AIS tab. `ais.agents` is the agents sunburst: swap pool (or "Direct Identity"),
 * then the real identity, then the provider of the agent. `ais.gateway` is the gateway usage sunburst: the apps inside, the keys of each app outside. Both fetch their panels like the AIS widget does, never sooner than the panel's
 * own `refreshSeconds`. See `charts.ts` for the data mapping.
 */
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import CircularProgress from '@mui/material/CircularProgress';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import React from 'react';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../contract';
import { useReportStale } from '../../resilience/stale';
import { usePanel, usePanelList } from '../panels/data';
import { sourceOf } from '../panels/PanelPicker';
import { useSourceLookup, useSources } from '../panels/sourcesConfig';
import { SunburstChart } from '../sunburst/SunburstChart';
import { AgentsSunburst } from './AgentsSunburst';
import { AIS_PANELS, AisConfig } from './AisWidget';
import { gatewayApps, gatewaySunburst } from './charts';
import { labelLogo } from './providerIcon';

const GATEWAY_PANEL = 'gateway-usage';

/** A token count as short text, for example 3.2B or 431K. */
function formatTokens(v: number): string {
  const units: Array<[number, string]> = [
    [1e12, 'T'],
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K'],
  ];
  for (const [size, unit] of units) {
    if (v >= size)
      return `${(v / size).toFixed(v / size >= 100 ? 0 : 1).replace(/\.0$/, '')}${unit}`;
  }
  return String(Math.round(v));
}

function Frame(props: {
  loading: boolean;
  error: string | null;
  hasData: boolean;
  kiosk: boolean;
  what: string;
  children: React.ReactNode;
}): JSX.Element {
  if (props.loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', p: 2 }}>
        <CircularProgress size={24} aria-label={`Loading ${props.what}`} />
      </Box>
    );
  }
  return (
    <Box sx={{ height: '100%', minWidth: 0, display: 'flex', flexDirection: 'column' }}>
      {props.error && !(props.kiosk && props.hasData) && (
        <Alert severity={props.hasData ? 'warning' : 'error'} sx={{ mb: 1, flex: 'none' }}>
          {props.hasData
            ? `Refresh failed, showing the last data: ${props.error}`
            : `Could not load ${props.what}: ${props.error}`}
        </Alert>
      )}
      {props.hasData && (
        <Box sx={{ flex: '1 1 0', minHeight: 0, minWidth: 0 }}>{props.children}</Box>
      )}
    </Box>
  );
}

function AgentsWidget({
  config,
  refreshSignal,
  reportRefreshed,
  kiosk,
  focused,
  focusRound,
}: WidgetProps<AisConfig>): JSX.Element {
  const sourceId = sourceOf(config);
  const { source, pending } = useSourceLookup(sourceId);
  const list = usePanelList(source, sourceId);
  const min = (id: string): number => list.panels.find(p => p.id === id)?.refreshSeconds ?? 0;
  const agents = usePanel(
    source,
    AIS_PANELS.agents,
    refreshSignal,
    min(AIS_PANELS.agents),
    reportRefreshed,
    sourceId
  );
  const swap = usePanel(
    source,
    AIS_PANELS.swap,
    refreshSignal,
    min(AIS_PANELS.swap),
    reportRefreshed,
    sourceId
  );
  useReportStale(agents.staleSince);
  return (
    <Frame
      loading={agents.loading || swap.loading || pending}
      error={agents.error}
      hasData={!!agents.panel}
      kiosk={kiosk}
      what="the agents"
    >
      <AgentsSunburst
        agents={agents.panel}
        swap={swap.panel}
        kiosk={kiosk}
        fillRound={focusRound}
        focused={focused}
      />
    </Frame>
  );
}

function GatewayWidget({
  config,
  refreshSignal,
  reportRefreshed,
  kiosk,
  focused,
  focusRound,
}: WidgetProps<AisConfig>): JSX.Element {
  const sourceId = sourceOf(config);
  const { source, pending } = useSourceLookup(sourceId);
  const list = usePanelList(source, sourceId);
  const state = usePanel(
    source,
    GATEWAY_PANEL,
    refreshSignal,
    list.panels.find(p => p.id === GATEWAY_PANEL)?.refreshSeconds ?? 0,
    reportRefreshed,
    sourceId
  );
  useReportStale(state.staleSince);
  const apps = React.useMemo(() => gatewayApps(state.panel), [state.panel]);
  const data = React.useMemo(() => gatewaySunburst(apps), [apps]);
  return (
    <Frame
      loading={state.loading || pending}
      error={state.error}
      hasData={!!state.panel}
      kiosk={kiosk}
      what="the gateway usage"
    >
      {apps.length > 0 ? (
        <SunburstChart
          data={data}
          // The round focus view has no room for a sentence in the centre: one word, like "Agents".
          title={focusRound ? 'Tokens' : 'Gateway tokens in 7 days, by app and key'}
          format={formatTokens}
          kiosk={kiosk}
          labelIcon={labelLogo}
          fillRound={focusRound}
          focused={focused}
        />
      ) : (
        <Typography variant="body2" color="text.secondary">
          The gateway has no usage.
        </Typography>
      )}
    </Frame>
  );
}

function SourceSettings(props: WidgetSettingsProps<AisConfig>): JSX.Element {
  const { config, onChange } = props;
  const sources = useSources();
  const sourceId = sourceOf(config);
  const { source, pending } = useSourceLookup(sourceId);
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
      <TextField
        select
        size="small"
        label="Source"
        value={sourceId}
        onChange={e => onChange({ ...config, source: e.target.value })}
      >
        {!source && (
          <MenuItem value={sourceId}>
            {sourceId} ({pending ? 'loading' : 'not configured'})
          </MenuItem>
        )}
        {sources.map(s => (
          <MenuItem key={s.id} value={s.id}>
            {s.title}
          </MenuItem>
        ))}
      </TextField>
    </Box>
  );
}

export const aisAgentsWidget: WidgetDefinition<AisConfig> = {
  type: 'ais.agents',
  title: 'AIS agents by pool and identity',
  description:
    'A sunburst of the running agents: swap pool or direct identity, then the logged-in identity, then the provider.',
  icon: 'mdi:chart-donut',
  category: 'Charts',
  defaultSize: { w: 6, h: 10 },
  minSize: { w: 3, h: 6 },
  defaultConfig: { source: 'ais-console' },
  SettingsComponent: SourceSettings,
  selfScroll: false,
  roundChart: true,
  Component: AgentsWidget,
};

export const aisGatewayWidget: WidgetDefinition<AisConfig> = {
  type: 'ais.gateway',
  title: 'AIS gateway usage by app and key',
  description:
    'A sunburst of the gateway tokens of the last 7 days: the apps inside, the keys of each app outside.',
  icon: 'mdi:chart-pie',
  category: 'Charts',
  defaultSize: { w: 6, h: 10 },
  minSize: { w: 3, h: 6 },
  defaultConfig: { source: 'ais-console' },
  SettingsComponent: SourceSettings,
  selfScroll: false,
  roundChart: true,
  Component: GatewayWidget,
};
