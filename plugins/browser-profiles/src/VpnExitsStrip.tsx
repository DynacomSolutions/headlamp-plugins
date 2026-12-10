import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import React from 'react';
import { formatVpnStatusLabel, VpnExit, VpnExitStatus } from './model';

function vpnChipColor(status: VpnExitStatus): 'success' | 'warning' | 'error' | 'default' {
  switch (status) {
    case 'connected':
      return 'success';
    case 'degraded':
      return 'warning';
    case 'disconnected':
      return 'error';
    default:
      return 'default';
  }
}

export interface VpnExitsStripProps {
  exits: VpnExit[];
}

export function VpnExitsStrip({ exits }: VpnExitsStripProps) {
  if (exits.length === 0) return null;

  return (
    <Box mb={2} aria-label="VPN Exits">
      <Typography variant="subtitle2" color="text.secondary" mb={1}>
        VPN Exits ({exits.length})
      </Typography>
      <Box display="flex" flexWrap="wrap" gap={1.5}>
        {exits.map(exit => {
          const location = [exit.city, exit.country].filter(Boolean).join(', ');
          const domainCount = exit.routedDomains.length;
          const domainTooltip =
            domainCount > 0 ? exit.routedDomains.join(', ') : 'No routed domains configured';
          return (
            <Paper
              key={exit.id}
              variant="outlined"
              sx={{ px: 1.5, py: 1, minWidth: 220, maxWidth: 320 }}
            >
              <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
                <Typography variant="body2" fontWeight={600} noWrap>
                  {exit.label}
                </Typography>
                <Chip
                  size="small"
                  label={formatVpnStatusLabel(exit.status)}
                  color={vpnChipColor(exit.status)}
                />
              </Stack>
              <Stack direction="row" alignItems="center" spacing={0.75} flexWrap="wrap" mt={0.75}>
                {exit.dedicated !== undefined && (
                  <Chip
                    size="small"
                    variant="outlined"
                    label={exit.dedicated ? 'Dedicated' : 'Shared'}
                  />
                )}
                {location && (
                  <Typography variant="caption" color="text.secondary">
                    {location}
                  </Typography>
                )}
                {exit.publicIp && (
                  <Typography variant="caption" fontFamily="monospace" color="text.secondary">
                    {exit.publicIp}
                  </Typography>
                )}
              </Stack>
              <Box mt={0.5}>
                <Tooltip title={domainTooltip}>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ cursor: 'help', display: 'inline-block' }}
                  >
                    {domainCount === 1
                      ? `1 routed domain (${exit.routedDomains[0]})`
                      : `${domainCount} routed domains`}
                  </Typography>
                </Tooltip>
              </Box>
            </Paper>
          );
        })}
      </Box>
    </Box>
  );
}
