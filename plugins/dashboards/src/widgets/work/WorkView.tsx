/*
 * Draws the work in flight model (see `join.ts`): four stat tiles, then three sections (agent
 * threads, pull requests, board rows blocked on the owner), each with a header that carries its
 * counts and its rows, oldest first. Plain text only: no row is a link, so the widget never leaves
 * the dashboard. In the kiosk and in the focus view the rows that fit show and nothing scrolls (see
 * `rowBudget`); the header counts still tell the whole story. In a normal card all rows scroll.
 */
import Box from '@mui/material/Box';
import React from 'react';
import { ScrollArea } from '../../components/ScrollArea';
import { WidgetFooter } from '../footer';
import { StatTiles } from '../panels/StatTiles';
import { StatusMark } from '../panels/StatusMark';
import { useTokens } from '../panels/tokens';
import { useElementSize } from '../promql/useElementSize';
import { HEAD_HEIGHT, ITEM_HEIGHT, rowBudget, type WorkItem, type WorkModel, type WorkSection } from './join';

function ItemRow(props: { item: WorkItem; section: WorkSection }): JSX.Element {
  const { item, section } = props;
  const tk = useTokens();
  return (
    <Box
      data-work-item={section.id}
      data-work-status={item.status}
      role="group"
      aria-label={`${item.label}. ${item.detail}${item.right ? `. ${item.right}` : ''}`}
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
      {section.id === 'boards' ? (
        <Box
          sx={{ width: 9, height: 9, borderRadius: '2px', bgcolor: tk.info, justifySelf: 'center' }}
          aria-hidden
        />
      ) : (
        <StatusMark status={item.status} size={13} />
      )}
      <Box sx={{ minWidth: 0 }}>
        <Box
          data-work-label
          title={item.label}
          sx={{
            fontSize: 14,
            lineHeight: 1.25,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {item.label}
        </Box>
        <Box
          data-work-detail
          title={item.detail}
          sx={{
            fontSize: 11.5,
            lineHeight: 1.3,
            color: tk.fg2,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {item.detail}
        </Box>
      </Box>
      <Box
        data-work-right
        sx={{
          fontSize: 13,
          color: tk.fg2,
          fontVariantNumeric: 'tabular-nums',
          whiteSpace: 'nowrap',
          textAlign: 'right',
        }}
      >
        {item.right}
      </Box>
    </Box>
  );
}

function SectionHead(props: { section: WorkSection }): JSX.Element {
  const { section } = props;
  const tk = useTokens();
  return (
    <Box
      data-work-section={section.id}
      data-work-state={section.ok ? 'ok' : 'nodata'}
      sx={{
        display: 'flex',
        alignItems: 'baseline',
        justifyContent: 'space-between',
        gap: 1,
        height: HEAD_HEIGHT,
        boxSizing: 'border-box',
        px: 1.5,
        pt: '8px',
        minWidth: 0,
        boxShadow: `inset 0 -1px 0 ${tk.line2}`,
      }}
    >
      <Box
        component="span"
        sx={{ fontSize: 11.5, letterSpacing: '0.06em', textTransform: 'uppercase', color: tk.fg2, whiteSpace: 'nowrap' }}
      >
        {section.title}
      </Box>
      <Box
        component="span"
        data-work-counts
        sx={{
          fontSize: 12.5,
          fontWeight: 600,
          color: section.ok ? tk.fg : tk.fg2,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {section.counts}
      </Box>
    </Box>
  );
}

export function WorkView(props: {
  model: WorkModel;
  /** Kiosk or focus view: show the rows that fit and no scrollbar. */
  fit: boolean;
  focused?: boolean;
}): JSX.Element {
  const { model, fit, focused = false } = props;
  const root = useElementSize<HTMLDivElement>();
  const list = useElementSize<HTMLDivElement>();
  const budget = fit
    ? rowBudget(
        model.sections.map(s => s.items.length),
        list.size.height
      )
    : model.sections.map(s => s.items.length);
  const sections = model.sections.map((s, i) => (
    <React.Fragment key={s.id}>
      <SectionHead section={s} />
      {s.items.slice(0, budget[i]).map(item => (
        <ItemRow key={item.key} item={item} section={s} />
      ))}
    </React.Fragment>
  ));
  return (
    <Box
      ref={root.ref}
      data-work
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
      <Box data-work-tiles sx={{ flex: 'none' }}>
        <StatTiles stats={model.stats} width={root.size.width} compact={focused || fit} />
      </Box>
      {fit ? (
        <Box ref={list.ref} sx={{ flex: '1 1 0', minHeight: 0, minWidth: 0, overflow: 'hidden' }}>
          {sections}
        </Box>
      ) : (
        <ScrollArea label="Work in flight">{sections}</ScrollArea>
      )}
      <WidgetFooter status={model.status}>
        <span data-work-summary>{model.summary}</span>
      </WidgetFooter>
    </Box>
  );
}
