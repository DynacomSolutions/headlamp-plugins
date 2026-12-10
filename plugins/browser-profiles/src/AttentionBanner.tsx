import Alert from '@mui/material/Alert';
import AlertTitle from '@mui/material/AlertTitle';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import React from 'react';
import { BrowserProfile, formatAttentionKind, formatRelativeTime } from './model';

export interface AttentionBannerProps {
  profiles: BrowserProfile[];
  nowMs: number;
  busyName: string | null;
  onOpenVnc: (profile: BrowserProfile) => void;
  onMarkCleared: (name: string) => void;
}

export function AttentionBanner(props: AttentionBannerProps) {
  const { profiles, nowMs, busyName, onOpenVnc, onMarkCleared } = props;
  if (profiles.length === 0) return null;

  return (
    <Alert severity="warning" sx={{ mb: 2 }} data-testid="attention-banner">
      <AlertTitle>
        Human attention required ({profiles.length}{' '}
        {profiles.length === 1 ? 'profile' : 'profiles'})
      </AlertTitle>
      <Stack spacing={1.25} mt={0.5}>
        {profiles.map(p => {
          const att = p.attention!;
          const busy = busyName === p.name;
          return (
            <Box
              key={p.name}
              display="flex"
              alignItems="center"
              justifyContent="space-between"
              flexWrap="wrap"
              gap={1}
              sx={{
                pt: 0.75,
                borderTop: 1,
                borderColor: 'divider',
              }}
            >
              <Box>
                <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap">
                  <Typography variant="body2" fontWeight={600}>
                    {p.name}
                  </Typography>
                  <Chip size="small" color="error" label={formatAttentionKind(att.kind)} />
                  <Typography variant="caption" color="text.secondary">
                    reported by {att.reportedBy}
                    {att.since ? ` (${formatRelativeTime(att.since, nowMs)})` : ''}
                  </Typography>
                </Stack>
                <Typography variant="body2" mt={0.25}>
                  {att.reason}
                </Typography>
                {att.url && (
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    fontFamily="monospace"
                    sx={{ wordBreak: 'break-all' }}
                  >
                    {att.url}
                  </Typography>
                )}
              </Box>
              <Stack direction="row" spacing={1}>
                <Button
                  size="small"
                  variant="contained"
                  color="primary"
                  disabled={busy}
                  onClick={() => onOpenVnc(p)}
                >
                  Open VNC
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  color="inherit"
                  disabled={busy}
                  onClick={() => onMarkCleared(p.name)}
                >
                  Mark Cleared
                </Button>
              </Stack>
            </Box>
          );
        })}
      </Stack>
    </Alert>
  );
}
