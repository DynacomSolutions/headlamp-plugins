/*
 * The sunburst of the agents panel: swap pool, real identity and provider, with the provider logos and
 * the colours of `agentRings.ts`. The `ais.agents` widget and the render checks both use it.
 */
import { useTheme } from '@mui/material/styles';
import Typography from '@mui/material/Typography';
import React from 'react';
import type { PanelModel } from '../panels/model';
import type { ArcRef } from '../sunburst/NodeRing';
import { SunburstChart } from '../sunburst/SunburstChart';
import { agentPaint } from './agentRings';
import { agentsToSunburst, idleUnassignedCount } from './charts';
import { labelLogo } from './providerIcon';

/** The agents sunburst of a panel and its swap panel. */
export function AgentsSunburst({
  agents,
  swap,
  kiosk,
}: {
  agents: PanelModel | null | undefined;
  swap: PanelModel | null | undefined;
  kiosk: boolean;
}): JSX.Element {
  const data = React.useMemo(() => agentsToSunburst(agents, swap), [agents, swap]);
  const idleCount = React.useMemo(() => idleUnassignedCount(agents), [agents]);
  const total = data.nodes?.reduce((s, n) => s + n.used, 0) ?? 0;
  // Only a provider has a logo. A pool is named by its name, whatever that name is, and so is an
  // identity. On an arc the logo follows the contrast rule for its fill (see `logoTone.ts`).
  const labelIcon = React.useCallback(
    (
      label: string,
      size: number,
      at?: { x: number; y: number },
      kind?: ArcRef['kind'],
      onFill?: string
    ) => (kind === 'child' ? labelLogo(label, size, at, kind, onFill) : null),
    []
  );
  const mode = useTheme().palette.mode === 'dark' ? 'dark' : 'light';
  const paint = React.useMemo(() => agentPaint(data.nodes ?? [], mode), [data.nodes, mode]);
  return total > 0 ? (
    <SunburstChart
      data={data}
      title="Agents"
      unit="agents"
      format={v => String(Math.round(v))}
      kiosk={kiosk}
      labelIcon={labelIcon}
      paint={paint}
      pathSeparator=" > "
      ringLabels
      legendChildren
      tooltip
    />
  ) : (
    <Typography variant="body2" color="text.secondary">
      {idleCount > 0 ? `No active agents (${idleCount} idle).` : 'No agents are running.'}
    </Typography>
  );
}
