import { CommonComponents } from '@kinvolk/headlamp-plugin/lib';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import React from 'react';
import { GpuNodeStatus, GpuNodeSummary } from './model';

const { Link: HLink, StatusLabel } = CommonComponents;

function nodeStatusTone(status: GpuNodeStatus): 'success' | 'warning' | 'error' | '' {
  if (status === 'Free') return 'success';
  if (status === 'Queued' || status === 'Yieldable') return 'warning';
  return '';
}

export interface NodeCardsProps {
  nodes: GpuNodeSummary[];
  selectedNode: string | null;
  onSelectNode: (nodeName: string | null) => void;
}

export function NodeCards({ nodes, selectedNode, onSelectNode }: NodeCardsProps) {
  if (nodes.length === 0) {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
        No nodes with allocatable AMD or NVIDIA GPUs were found in this cluster.
      </Typography>
    );
  }

  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
        gap: 2,
      }}
    >
      {nodes.map(node => {
        const isSelected = selectedNode === node.nodeName;
        return (
          <Card
            key={node.id}
            variant="outlined"
            onClick={() => onSelectNode(isSelected ? null : node.nodeName)}
            sx={{
              cursor: 'pointer',
              borderColor: isSelected ? 'primary.main' : 'divider',
              borderWidth: isSelected ? 2 : 1,
            }}
          >
            <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                <Box onClick={e => e.stopPropagation()}>
                  <HLink routeName="node" params={{ name: node.nodeName }}>
                    <Typography variant="subtitle1" component="span" fontWeight={600}>
                      {node.nodeName}
                    </Typography>
                  </HLink>
                </Box>
                <StatusLabel status={nodeStatusTone(node.status)}>{node.status}</StatusLabel>
              </Stack>

              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                {node.gpuResource}
              </Typography>

              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" sx={{ mt: 1.5 }}>
                <Chip
                  size="small"
                  variant="outlined"
                  label={`${node.inUse} / ${node.allocatable} in use`}
                />
                {node.hasYieldable && (
                  <Chip size="small" color="warning" variant="outlined" label="Yieldable" />
                )}
                {node.queuedCount > 0 && (
                  <Chip
                    size="small"
                    color="info"
                    variant="outlined"
                    label={`${node.queuedCount} queued`}
                  />
                )}
                {!node.ready && <Chip size="small" color="error" label="NotReady" />}
              </Stack>
            </CardContent>
          </Card>
        );
      })}
    </Box>
  );
}
