/*
 * Draws the work in flight model (see `join.ts`): three stat tiles (running, waiting, failed), then
 * one list of agent threads: title, node, reason and age. Plain text only: no row is a link, so the
 * widget never leaves the dashboard. In the kiosk the rows that fit show, then "+N more", and
 * nothing scrolls (see `visibleRows`). In the focus view and in a normal card all rows show and the
 * list scrolls.
 */
import Box from '@mui/material/Box';
import React from 'react';
import { ScrollArea } from '../../components/ScrollArea';
import { WidgetFooter } from '../footer';
import { StatTiles } from '../panels/StatTiles';
import { StatusMark } from '../panels/StatusMark';
import { useTokens } from '../panels/tokens';
import { useElementSize } from '../promql/useElementSize';
import { ITEM_HEIGHT, MORE_HEIGHT, visibleRows, type WorkItem, type WorkModel } from './join';

const line = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
} as const;

function ItemRow(props: { item: WorkItem }): JSX.Element {
  const { item } = props;
  const tk = useTokens();
  const sub = [item.node, item.reason].filter(Boolean).join(' · ');
  return (
    <Box
      data-work-item
      data-work-status={item.status}
      role="group"
      aria-label={`${item.title}. ${sub}${item.age ? `. ${item.age}` : ''}`}
      sx={{
        display: 'grid',
        gridTemplateColumns: '14px minmax(0, 1fr) auto',
        columnGap: '10px',
        alignItems: 'center',
        height: ITEM_HEIGHT,
        boxSizing: 'border-box',
        minWidth: 0,
        px: 1.5,
        boxShadow: `inset 0 -1px 0 ${tk.line}`,
      }}
    >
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
  /** Kiosk: show the rows that fit and no scrollbar. */
  fit: boolean;
  focused?: boolean;
}): JSX.Element {
  const { model, fit, focused = false } = props;
  const tk = useTokens();
  const root = useElementSize<HTMLDivElement>();
  const list = useElementSize<HTMLDivElement>();
  const shown = fit ? visibleRows(model.items.length, list.size.height) : model.items.length;
  const more = model.items.length - shown;
  const rows = (
    <>
      {model.items.slice(0, shown).map(item => (
        <ItemRow key={item.key} item={item} />
      ))}
      {more > 0 && (
        <Box
          data-work-more
          sx={{ height: MORE_HEIGHT, boxSizing: 'border-box', px: 1.5, pt: '4px', fontSize: 12, color: tk.fg2 }}
        >
          +{more} more
        </Box>
      )}
    </>
  );
  return (
    <Box
      ref={root.ref}
      data-work
      sx={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0, height: '100%', minHeight: 0, overflow: 'hidden' }}
    >
      <Box data-work-tiles sx={{ flex: 'none' }}>
        <StatTiles stats={model.stats} width={root.size.width} compact={focused || fit} />
      </Box>
      {fit ? (
        <Box ref={list.ref} sx={{ flex: '1 1 0', minHeight: 0, minWidth: 0, overflow: 'hidden' }}>
          {rows}
        </Box>
      ) : (
        <ScrollArea label="Work in flight">{rows}</ScrollArea>
      )}
      <WidgetFooter status={model.status}>
        <span data-work-summary>{model.summary}</span>
      </WidgetFooter>
    </Box>
  );
}
