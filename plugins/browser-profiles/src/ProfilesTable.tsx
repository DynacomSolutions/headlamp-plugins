import {
  Box,
  Button,
  Chip,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tooltip,
  Typography,
} from '@mui/material';
import React from 'react';
import {
  BrowserProfile,
  formatAttentionKind,
  formatCountdown,
  formatCpu,
  formatMemory,
  formatRelativeTime,
  formatStatusLabel,
  formatVpnStatusLabel,
  needsHumanAttention,
  ProfileStatus,
} from './model';

function statusTone(
  status: ProfileStatus
): 'success' | 'warning' | 'error' | 'info' | 'default' {
  if (status === 'running') return 'success';
  if (status === 'starting' || status === 'stopping') return 'warning';
  if (status === 'error') return 'error';
  return 'default';
}

function vpnTone(status: string | null | undefined): 'success' | 'warning' | 'error' | 'default' {
  if (status === 'connected') return 'success';
  if (status === 'degraded') return 'warning';
  if (status === 'disconnected') return 'error';
  return 'default';
}

export interface ProfilesTableProps {
  profiles: BrowserProfile[];
  nowMs: number;
  busyName: string | null;
  activeVncName: string | null;
  onStart: (profile: BrowserProfile) => void;
  onStop: (profile: BrowserProfile) => void;
  onOpenVnc: (profile: BrowserProfile) => void;
}

export function ProfilesTable(props: ProfilesTableProps) {
  const { profiles, nowMs, busyName, activeVncName, onStart, onStop, onOpenVnc } = props;

  if (profiles.length === 0) {
    return (
      <Paper variant="outlined" sx={{ p: 3, textAlign: 'center' }}>
        <Typography variant="body2" color="text.secondary">
          No browser profiles match the current filters.
        </Typography>
      </Paper>
    );
  }

  return (
    <TableContainer component={Paper} variant="outlined">
      <Table size="small" aria-label="Browser profiles">
        <TableHead>
          <TableRow>
            <TableCell>Profile</TableCell>
            <TableCell>Network / VPN</TableCell>
            <TableCell>Status</TableCell>
            <TableCell>Active Clients</TableCell>
            <TableCell>Last Used / Idle</TableCell>
            <TableCell>Resources</TableCell>
            <TableCell align="right">Actions</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {profiles.map(p => {
            const busy = busyName === p.name;
            const hasHumanAttention = needsHumanAttention(p);
            const routedDomains = p.vpnRoutedDomains || [];
            const vpnTooltip =
              routedDomains.length > 0
                ? `Routed domains: ${routedDomains.join(', ')}`
                : `Network mode: ${p.networkMode}`;
            const podTooltip = [
              p.podName ? `Pod: ${p.podName}` : null,
              p.nodeName ? `Node: ${p.nodeName}` : null,
              p.podPhase ? `Phase: ${p.podPhase}` : null,
            ]
              .filter(Boolean)
              .join(' | ');

            return (
              <TableRow key={p.name} hover selected={activeVncName === p.name}>
                <TableCell>
                  <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap">
                    <Typography variant="body2" fontWeight={600}>
                      {p.name}
                    </Typography>
                    <Chip size="small" variant="outlined" label={p.profileType} />
                    {!p.managed && <Chip size="small" label="Unmanaged" />}
                  </Stack>
                </TableCell>

                <TableCell>
                  <Tooltip title={vpnTooltip}>
                    <Stack spacing={0.5} alignItems="flex-start">
                      <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap">
                        <Chip
                          size="small"
                          variant="outlined"
                          label={p.vpnExit || p.networkMode}
                        />
                        {p.vpnStatus && (
                          <Chip
                            size="small"
                            label={formatVpnStatusLabel(p.vpnStatus)}
                            color={vpnTone(p.vpnStatus)}
                          />
                        )}
                      </Stack>
                      {(p.vpnCountry || p.vpnPublicIp) && (
                        <Typography variant="caption" color="text.secondary">
                          {[p.vpnCountry, p.vpnPublicIp].filter(Boolean).join(' · ')}
                        </Typography>
                      )}
                    </Stack>
                  </Tooltip>
                </TableCell>

                <TableCell>
                  <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap">
                    <Chip
                      size="small"
                      label={formatStatusLabel(p.status)}
                      color={statusTone(p.status)}
                    />
                    {p.attention && p.attention.solverState !== 'cleared' && (
                      <Tooltip title={p.attention.reason}>
                        <Chip
                          size="small"
                          color={hasHumanAttention ? 'error' : 'info'}
                          label={formatAttentionKind(p.attention.kind)}
                        />
                      </Tooltip>
                    )}
                  </Stack>
                </TableCell>

                <TableCell>
                  {p.activeClients.length === 0 ? (
                    <Typography variant="caption" color="text.secondary">
                      None
                    </Typography>
                  ) : (
                    <Stack spacing={0.5}>
                      {p.activeClients.map(c => (
                        <Box key={`${c.holder}-${c.acquiredAt}`}>
                          <Typography variant="caption" fontWeight={500} display="block">
                            {c.holder}
                            {c.clientType ? ` (${c.clientType})` : ''}
                          </Typography>
                          <Typography variant="caption" color="text.secondary" display="block">
                            TTL {formatCountdown(c.expiresAt, nowMs)}
                          </Typography>
                        </Box>
                      ))}
                    </Stack>
                  )}
                </TableCell>

                <TableCell>
                  <Tooltip title={p.lastUsedAt || 'Never used'}>
                    <Typography variant="body2" display="block">
                      {formatRelativeTime(p.lastUsedAt, nowMs)}
                    </Typography>
                  </Tooltip>
                  {p.idleShutdownAt && (
                    <Typography variant="caption" color="text.secondary" display="block">
                      Idle stop in {formatCountdown(p.idleShutdownAt, nowMs)}
                    </Typography>
                  )}
                </TableCell>

                <TableCell>
                  <Tooltip title={podTooltip || 'No running pod'}>
                    <Box>
                      <Typography variant="body2" display="block">
                        {formatCpu(p.cpuMillicores)}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" display="block">
                        {formatMemory(p.memoryBytes)}
                      </Typography>
                    </Box>
                  </Tooltip>
                </TableCell>

                <TableCell align="right">
                  <Stack direction="row" spacing={0.75} justifyContent="flex-end">
                    <Button
                      size="small"
                      variant="outlined"
                      disabled={busy || p.status === 'running' || p.status === 'starting'}
                      onClick={() => onStart(p)}
                    >
                      Start
                    </Button>
                    <Button
                      size="small"
                      variant="outlined"
                      color="error"
                      disabled={busy || p.status === 'idle' || p.status === 'stopping'}
                      onClick={() => onStop(p)}
                    >
                      Stop
                    </Button>
                    <Button
                      size="small"
                      variant={activeVncName === p.name ? 'contained' : 'outlined'}
                      disabled={busy}
                      onClick={() => onOpenVnc(p)}
                    >
                      VNC
                    </Button>
                  </Stack>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
