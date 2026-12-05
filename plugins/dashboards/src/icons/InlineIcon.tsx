/*
 * An icon before a name in a list or a table, the same icons as the arcs of a ring. Brand icons sit
 * on a light badge, like `SegmentIcon` in plugins/usage/src/nodes/DetailPanel.tsx. The icon is
 * decoration: the name stays as text next to it, so a screen reader reads the name only.
 */
import { Icon } from '@iconify/react';
import Box from '@mui/material/Box';
import React from 'react';
import { AppIcon, GENERIC, iconForNamespace } from './appIcons';

export function InlineIcon(props: { icon: AppIcon; size?: number }): JSX.Element {
  const { icon, size = 14 } = props;
  const name = `${icon.kind}:${icon.name}`;
  if (icon.kind === 'simple-icons') {
    return (
      <Box
        component="span"
        aria-hidden
        data-inline-icon={name}
        sx={{
          display: 'inline-flex',
          flex: 'none',
          verticalAlign: 'middle',
          mr: '4px',
          bgcolor: '#fff',
          color: '#1f2328',
          borderRadius: '50%',
          p: `${Math.round(size * 0.16)}px`,
          border: '1px solid rgba(0,0,0,0.25)',
        }}
      >
        <Icon icon={name} width={size * 0.68} height={size * 0.68} />
      </Box>
    );
  }
  return (
    <Box
      component="span"
      aria-hidden
      data-inline-icon={name}
      sx={{ display: 'inline-flex', flex: 'none', verticalAlign: 'middle', mr: '4px' }}
    >
      <Icon icon={name} width={size} height={size} />
    </Box>
  );
}

/** The icon of a Kubernetes field value: a namespace by its app, a node as a server. Others have none. */
export function iconForField(field: string, text: string): AppIcon | undefined {
  const value = text.trim();
  if (value === '' || value === '-') return undefined;
  if (field === 'namespace') return iconForNamespace(value);
  if (field === 'node') return GENERIC.node;
  return undefined;
}
