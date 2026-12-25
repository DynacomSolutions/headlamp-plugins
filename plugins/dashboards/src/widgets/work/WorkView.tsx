/*
 * Draws the work in flight model (see `join.ts`): three stat tiles (running, waiting, failed), then
 * a tree: level 1 is a project (icon, name and counts), level 2 its agent threads (failed first,
 * then waiting, then running), and a delegated child sits under its parent thread. A project or a
 * thread with children folds with a toggle, as the AIS limits tree does. Each thread row shows its
 * node as small text. Plain text only: no row is a link, so the widget never leaves the dashboard.
 * All lines render inside a bounded `ScrollArea` so long lists scroll vertically in every view
 * (normal, kiosk and focus) without stretching the dashboard or clipping with "+N more".
 */
import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import React from 'react';
import { ScrollArea } from '../../components/ScrollArea';
import { WidgetFooter } from '../footer';
import type { PanelRowIcon } from '../panels/model';
import { useRowIconUrl } from '../panels/RowIcon';
import type { PanelSource } from '../panels/sources';
import { StatTiles } from '../panels/StatTiles';
import { StatusMark } from '../panels/StatusMark';
import { useTokens } from '../panels/tokens';
import { useElementSize } from '../promql/useElementSize';
import { flattenTree, ITEM_HEIGHT, type WorkItem, type WorkLine, type WorkModel, type WorkProject } from './join';

const line = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
} as const;

/** The step of one tree level, in px. The same step as the runner pools tree. */
const INDENT = 14;
const TOGGLE = 16;
const ICON = 20;

function Toggle(props: { open: boolean; label: string; onClick: () => void }): JSX.Element {
  const tk = useTokens();
  return (
    <ButtonBase
      data-work-toggle
      aria-expanded={props.open}
      aria-label={`${props.open ? 'Fold' : 'Expand'} ${props.label}`}
      onClick={props.onClick}
      sx={{ flex: 'none', fontSize: 12, width: TOGGLE, height: TOGGLE, color: tk.fg2 }}
    >
      {props.open ? '▾' : '▸'}
    </ButtonBase>
  );
}

/** The project icon from the source, or a letter tile while it loads or when the project has none. */
function ProjectMark(props: { source: PanelSource | undefined; icon: PanelRowIcon | undefined; title: string }): JSX.Element {
  const tk = useTokens();
  const url = useRowIconUrl(props.source, props.icon);
  return (
    <Box
      data-work-project-icon
      sx={{
        width: ICON,
        height: ICON,
        flex: 'none',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: '5px',
        bgcolor: tk.hover,
        boxShadow: `inset 0 0 0 1px ${tk.line}`,
        fontSize: 11,
        color: tk.fg2,
        overflow: 'hidden',
      }}
    >
      {url !== null ? (
        <Box component="img" src={url} alt="" sx={{ width: ICON - 4, height: ICON - 4, objectFit: 'contain', display: 'block' }} />
      ) : (
        (props.title.trim().charAt(0) || '?').toUpperCase()
      )}
    </Box>
  );
}

const counts = (p: WorkProject): string =>
  [
    p.failed > 0 ? `${p.failed} failed` : '',
    p.waiting > 0 ? `${p.waiting} waiting` : '',
    p.running > 0 ? `${p.running} running` : '',
  ]
    .filter(Boolean)
    .join(' · ');

function ProjectRow(props: { project: WorkProject; open: boolean; onToggle: () => void; source: PanelSource | undefined }): JSX.Element {
  const { project, open } = props;
  const tk = useTokens();
  const summary = counts(project);
  return (
    <Box
      data-work-project
      role="group"
      aria-label={`${project.title}. ${summary}`}
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: '4px',
        height: ITEM_HEIGHT,
        boxSizing: 'border-box',
        minWidth: 0,
        overflow: 'hidden',
        pl: 0,
        pr: 1.5,
        boxShadow: `inset 0 -1px 0 ${tk.line2}`,
      }}
    >
      <Toggle open={open} label={project.title} onClick={props.onToggle} />
      <ProjectMark source={props.source} icon={project.icon} title={project.title} />
      <Box data-work-project-name title={project.title} sx={{ flex: '1 1 0', minWidth: 0, fontSize: 14, fontWeight: 600, ...line }}>
        {project.title}
      </Box>
      <Box data-work-project-counts title={summary} sx={{ flex: '0 1 auto', minWidth: 0, fontSize: 12, color: tk.fg2, ...line }}>
        {summary}
      </Box>
    </Box>
  );
}

function ItemRow(props: { item: WorkItem; depth: number; open: boolean; hasChildren: boolean; onToggle: () => void }): JSX.Element {
  const { item, depth } = props;
  const tk = useTokens();
  const sub = [item.node, item.reason].filter(Boolean).join(' · ');
  return (
    <Box
      data-work-item
      data-work-status={item.status}
      data-work-depth={depth}
      role="group"
      aria-label={`${item.title}. ${sub}${item.age ? `. ${item.age}` : ''}`}
      sx={{
        display: 'grid',
        gridTemplateColumns: `${TOGGLE}px 14px minmax(0, 1fr) auto`,
        columnGap: '4px',
        alignItems: 'center',
        height: ITEM_HEIGHT,
        boxSizing: 'border-box',
        minWidth: 0,
        overflow: 'hidden',
        // A thread is tree level 1 under its project, as a repo is under its org in the runner pools tree.
        pl: `${(depth + 1) * INDENT}px`,
        pr: 1.5,
        boxShadow: `inset 0 -1px 0 ${tk.line}`,
      }}
    >
      {props.hasChildren ? <Toggle open={props.open} label={item.title} onClick={props.onToggle} /> : <span />}
      <StatusMark status={item.status} size={13} />
      <Box sx={{ minWidth: 0 }}>
        <Box data-work-label title={item.title} sx={{ fontSize: 14, lineHeight: 1.25, ...line }}>
          {item.title}
        </Box>
        <Box data-work-detail title={sub} sx={{ fontSize: 11.5, lineHeight: 1.3, color: tk.fg2, ...line }}>
          {sub}
        </Box>
      </Box>
      <Box
        data-work-right
        sx={{ fontSize: 13, color: tk.fg2, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', textAlign: 'right' }}
      >
        {item.age}
      </Box>
    </Box>
  );
}

export function WorkView(props: {
  model: WorkModel;
  /** Compact stat tiles for kiosk and focus views. */
  compact?: boolean;
  /** The panel source, to load the project icons through it. Absent: letter tiles only. */
  source?: PanelSource;
}): JSX.Element {
  const { model, compact = false, source } = props;
  const root = useElementSize<HTMLDivElement>();
  // Everything starts open until the user folds it. The state belongs to the widget, not to the data.
  const [folded, setFolded] = React.useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string): void =>
    setFolded(prev => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const lines = React.useMemo(() => flattenTree(model.projects, folded), [model.projects, folded]);
  const draw = (l: WorkLine): JSX.Element =>
    l.kind === 'project' ? (
      <ProjectRow key={l.key} project={l.project} open={!folded.has(l.key)} onToggle={() => toggle(l.key)} source={source} />
    ) : (
      <ItemRow key={l.key} item={l.item} depth={l.depth} hasChildren={l.hasChildren} open={!folded.has(l.key)} onToggle={() => toggle(l.key)} />
    );
  return (
    <Box
      ref={root.ref}
      data-work
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 1,
        flex: '1 1 0',
        minWidth: 0,
        height: '100%',
        minHeight: 0,
        overflow: 'hidden',
      }}
    >
      <Box data-work-tiles sx={{ flex: 'none', minWidth: 0 }}>
        <StatTiles stats={model.stats} width={root.size.width} compact={compact} />
      </Box>
      <ScrollArea label="Work in flight">
        <Box data-work-list sx={{ minWidth: 0, overflowX: 'hidden' }}>
          {lines.map(draw)}
        </Box>
      </ScrollArea>
      <WidgetFooter status={model.status}>
        <span data-work-summary>{model.summary}</span>
      </WidgetFooter>
    </Box>
  );
}
