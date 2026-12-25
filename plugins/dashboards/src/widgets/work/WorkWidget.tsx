/*
 * The work in flight widget (`work.inflight`): agent threads of all nodes as a tree of projects,
 * threads and delegated children. It reads one panel (`work-in-flight`) of an agent source and
 * draws plain text; the project icons load through the same source (see `RowIcon.tsx`).
 * The panel is fetched like the other panel widgets do, never sooner than its `refreshSeconds`.
 */
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import CircularProgress from '@mui/material/CircularProgress';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import React from 'react';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../contract';
import { useReportStale } from '../../resilience/stale';
import { usePanel, usePanelList } from '../panels/data';
import { sourceOf } from '../panels/PanelPicker';
import { AGENT_SOURCE_ID } from '../panels/sources';
import { useSourceLookup, useSources } from '../panels/sourcesConfig';
import { joinWork } from './join';
import { WorkView } from './WorkView';

export interface WorkConfig {
  /** The id of the panel source that serves the `work-in-flight` panel. */
  source: string;
}

/** The panel id that the source serves. */
export const WORK_PANEL = 'work-in-flight';

export function WorkWidget({
  config,
  refreshSignal,
  reportRefreshed,
  kiosk,
  focused,
}: WidgetProps<WorkConfig>): JSX.Element {
  const sourceId = sourceOf(config);
  const { source, pending } = useSourceLookup(sourceId);
  const list = usePanelList(source, sourceId);
  const min = list.panels.find(p => p.id === WORK_PANEL)?.refreshSeconds ?? 0;
  const state = usePanel(source, WORK_PANEL, refreshSignal, min, reportRefreshed, sourceId);
  useReportStale(state.staleSince);
  const model = React.useMemo(() => joinWork(state.panel), [state.panel]);
  if (state.loading || pending) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', p: 2 }}>
        <CircularProgress size={24} aria-label="Loading the work in flight" />
      </Box>
    );
  }
  const none = !state.panel;
  return (
    <Box sx={{ height: '100%', minWidth: 0, display: 'flex', flexDirection: 'column' }}>
      {state.error && !(kiosk && !none) && (
        <Alert severity={none ? 'error' : 'warning'} sx={{ mb: 1, flex: 'none' }}>
          {none
            ? `Could not load the work in flight: ${state.error}`
            : `Refresh failed, showing the last data: ${state.error}`}
        </Alert>
      )}
      {!none && (
        <Box
          sx={{
            flex: '1 1 0',
            minHeight: 0,
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          <WorkView model={model} compact={!!kiosk || !!focused} source={source} />
        </Box>
      )}
    </Box>
  );
}

function WorkSettings(props: WidgetSettingsProps<WorkConfig>): JSX.Element {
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
        helperText="The panel source that serves the work-in-flight panel."
        onChange={e => onChange({ source: e.target.value })}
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

export const workWidget: WidgetDefinition<WorkConfig> = {
  type: 'work.inflight',
  title: 'Work in flight',
  description:
    'Agent threads of all nodes as a tree: projects with their icons, their threads (failed first, then waiting, then running) and delegated children under their parent.',
  icon: 'mdi:progress-clock',
  category: 'Monitoring',
  defaultSize: { w: 3, h: 15 },
  minSize: { w: 3, h: 8 },
  defaultConfig: { source: AGENT_SOURCE_ID },
  SettingsComponent: WorkSettings,
  selfScroll: false,
  Component: WorkWidget,
};
