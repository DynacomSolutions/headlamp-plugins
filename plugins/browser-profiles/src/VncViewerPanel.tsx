import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import React from 'react';
import {
  BrowserProfile,
  buildVncIframeUrl,
  formatAttentionKind,
  formatStatusLabel,
  needsHumanAttention,
  Settings,
} from './model';

export interface VncViewerPanelProps {
  profile: BrowserProfile;
  settings: Settings;
  busy: boolean;
  starting: boolean;
  onClearAttention: (name: string) => void;
  onDisconnect: (name: string) => void;
  onStopProfile: (profile: BrowserProfile) => void;
}

export function VncViewerPanel(props: VncViewerPanelProps) {
  const { profile, settings, busy, starting, onClearAttention, onDisconnect, onStopProfile } =
    props;
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const [reloadNonce, setReloadNonce] = React.useState(0);
  const [isFullscreen, setIsFullscreen] = React.useState(false);

  React.useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (containerRef.current?.requestFullscreen) {
        await containerRef.current.requestFullscreen();
      } else {
        setIsFullscreen(prev => !prev);
      }
    } catch {
      setIsFullscreen(prev => !prev);
    }
  };

  const iframeUrl = buildVncIframeUrl(settings, profile);
  const readyForIframe = profile.status === 'running' && Boolean(iframeUrl);
  const hasAttention = needsHumanAttention(profile);

  return (
    <Paper
      ref={containerRef}
      variant="outlined"
      data-testid="vnc-viewer-panel"
      sx={{
        p: 2,
        mb: 2,
        display: 'flex',
        flexDirection: 'column',
        gap: 1.5,
        backgroundColor: 'background.paper',
        ...(isFullscreen
          ? {
              position: 'fixed',
              inset: 0,
              zIndex: 1400,
              borderRadius: 0,
              mb: 0,
            }
          : {}),
      }}
    >
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        flexWrap="wrap"
        gap={1}
      >
        <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap">
          <Typography variant="subtitle1" fontWeight={600}>
            VNC Viewer: {profile.name}
          </Typography>
          <Chip
            size="small"
            label={formatStatusLabel(profile.status)}
            color={profile.status === 'running' ? 'success' : 'warning'}
          />
          {profile.vpnExit && (
            <Chip size="small" variant="outlined" label={`VPN: ${profile.vpnExit}`} />
          )}
          {hasAttention && profile.attention && (
            <Chip
              size="small"
              color="error"
              label={formatAttentionKind(profile.attention.kind)}
            />
          )}
        </Stack>

        <Stack direction="row" spacing={1} flexWrap="wrap">
          <Button size="small" variant="outlined" onClick={toggleFullscreen}>
            {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
          </Button>
          <Button
            size="small"
            variant="outlined"
            disabled={!readyForIframe}
            onClick={() => setReloadNonce(n => n + 1)}
          >
            Reload
          </Button>
          {hasAttention && (
            <Button
              size="small"
              variant="contained"
              color="warning"
              disabled={busy}
              onClick={() => onClearAttention(profile.name)}
            >
              Mark Cleared
            </Button>
          )}
          <Button
            size="small"
            variant="outlined"
            disabled={busy}
            onClick={() => onDisconnect(profile.name)}
          >
            Disconnect
          </Button>
          <Button
            size="small"
            variant="outlined"
            color="error"
            disabled={busy || profile.status === 'idle'}
            onClick={() => onStopProfile(profile)}
          >
            Stop Profile
          </Button>
        </Stack>
      </Stack>

      {hasAttention && profile.attention && (
        <Alert severity="warning">
          <strong>{formatAttentionKind(profile.attention.kind)}:</strong> {profile.attention.reason}
          {profile.attention.url ? ` (${profile.attention.url})` : ''}
        </Alert>
      )}

      {readyForIframe && iframeUrl ? (
        <Box
          sx={{
            position: 'relative',
            width: '100%',
            height: isFullscreen ? 'calc(100vh - 96px)' : 640,
            border: 1,
            borderColor: 'divider',
            borderRadius: 1,
            overflow: 'hidden',
            backgroundColor: '#111',
          }}
        >
          <iframe
            key={`${profile.name}-${reloadNonce}`}
            title={`VNC session for ${profile.name}`}
            src={iframeUrl}
            style={{ width: '100%', height: '100%', border: 0 }}
            allow="clipboard-read; clipboard-write; fullscreen"
          />
        </Box>
      ) : (
        <Box
          display="flex"
          flexDirection="column"
          alignItems="center"
          justifyContent="center"
          gap={1.5}
          minHeight={260}
          sx={{
            border: 1,
            borderColor: 'divider',
            borderRadius: 1,
            backgroundColor: 'action.hover',
            p: 3,
          }}
        >
          {starting || profile.status === 'starting' || profile.status === 'idle' ? (
            <>
              <CircularProgress size={32} />
              <Typography variant="body2" color="text.secondary">
                Starting profile {profile.name} and waiting for the VNC endpoint...
              </Typography>
            </>
          ) : (
            <Typography variant="body2" color="text.secondary">
              VNC endpoint is not available for {profile.name} (status:{' '}
              {formatStatusLabel(profile.status)}).
            </Typography>
          )}
        </Box>
      )}
    </Paper>
  );
}
