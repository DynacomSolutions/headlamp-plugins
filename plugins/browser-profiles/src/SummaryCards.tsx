import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import React from 'react';
import { formatCpu, formatMemory, ProfilesSummary } from './model';

export interface SummaryCardsProps {
  summary: ProfilesSummary;
}

export function SummaryCards({ summary }: SummaryCardsProps) {
  const cards = [
    {
      label: 'Running / Idle',
      value: `${summary.running} / ${summary.idle}`,
      detail: `${summary.total} total${summary.starting > 0 ? `, ${summary.starting} starting` : ''}`,
      highlight: false,
    },
    {
      label: 'Active Clients',
      value: String(summary.totalActiveLeases),
      detail: summary.totalActiveLeases === 1 ? '1 active lease' : `${summary.totalActiveLeases} active leases`,
      highlight: false,
    },
    {
      label: 'Needs Attention',
      value: String(summary.needsHuman),
      detail: summary.needsHuman > 0 ? 'Human action required' : 'All clear',
      highlight: summary.needsHuman > 0,
    },
    {
      label: 'Live Resources',
      value: `${formatCpu(summary.totalCpuMillicores)} / ${formatMemory(summary.totalMemoryBytes)}`,
      detail: 'Combined CPU and memory',
      highlight: false,
    },
  ];

  return (
    <Box
      role="group"
      aria-label="Browser profiles summary"
      display="grid"
      gridTemplateColumns="repeat(auto-fit, minmax(200px, 1fr))"
      gap={1.5}
      mb={2}
    >
      {cards.map(card => (
        <Paper
          key={card.label}
          variant="outlined"
          sx={{
            p: 1.5,
            borderColor: card.highlight ? 'warning.main' : 'divider',
          }}
        >
          <Typography variant="caption" color="text.secondary">
            {card.label}
          </Typography>
          <Typography
            variant="h6"
            fontWeight={600}
            color={card.highlight ? 'warning.main' : 'text.primary'}
            mt={0.25}
          >
            {card.value}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {card.detail}
          </Typography>
        </Paper>
      ))}
    </Box>
  );
}
