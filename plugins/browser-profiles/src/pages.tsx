import { SectionBox } from '@kinvolk/headlamp-plugin/lib/CommonComponents';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import React from 'react';
import { AttentionBanner } from './AttentionBanner';
import {
  clearAttention,
  describeError,
  releaseLease,
  startProfile,
  stopProfile,
  useProfiles,
  useSettings,
} from './data';
import {
  BrowserProfile,
  filterProfiles,
  needsHumanAttention,
  ProfilesResponse,
  Settings,
  StatusFilter,
} from './model';
import { ProfilesTable } from './ProfilesTable';
import { StopConfirmDialog } from './StopConfirmDialog';
import { SummaryCards } from './SummaryCards';
import { VncViewerPanel } from './VncViewerPanel';
import { VpnExitsStrip } from './VpnExitsStrip';

const VNC_CLIENT_ID = 'headlamp-vnc';

export interface BrowserProfilesViewProps {
  settings: Settings;
  data: ProfilesResponse | null;
  loading: boolean;
  error: string | null;
  lastUpdatedAt: number | null;
  nowMs?: number;
  onRefresh: () => void;
  onStartProfile?: (name: string, opts?: Parameters<typeof startProfile>[2]) => Promise<unknown>;
  onStopProfile?: (name: string, opts?: Parameters<typeof stopProfile>[2]) => Promise<unknown>;
  onReleaseLease?: (name: string, holder: string) => Promise<unknown>;
  onClearAttention?: (name: string) => Promise<unknown>;
}

const FILTER_OPTIONS: { id: StatusFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'running', label: 'Running' },
  { id: 'idle', label: 'Idle' },
  { id: 'needs_attention', label: 'Needs Attention' },
];

function formatUpdatedAgo(lastUpdatedAt: number | null, nowMs: number): string {
  if (!lastUpdatedAt) return 'Not updated yet';
  const secs = Math.max(0, Math.floor((nowMs - lastUpdatedAt) / 1000));
  return `Updated ${secs}s ago`;
}

export function BrowserProfilesView(props: BrowserProfilesViewProps) {
  const { settings, data, loading, error, lastUpdatedAt, onRefresh } = props;
  const [filter, setFilter] = React.useState<StatusFilter>('all');
  const [search, setSearch] = React.useState('');
  const [busyName, setBusyName] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [confirmStopProfile, setConfirmStopProfile] = React.useState<BrowserProfile | null>(null);
  const [vncProfileName, setVncProfileName] = React.useState<string | null>(null);
  const [vncStarting, setVncStarting] = React.useState(false);
  const [clockMs, setClockMs] = React.useState(() => props.nowMs ?? Date.now());

  React.useEffect(() => {
    if (props.nowMs !== undefined) {
      setClockMs(props.nowMs);
      return undefined;
    }
    const timer = setInterval(() => setClockMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [props.nowMs]);

  const nowMs = props.nowMs ?? clockMs;
  const profiles = React.useMemo(() => data?.profiles ?? [], [data]);
  const vpnExits = data?.vpnExits ?? [];

  const activeVncProfile = React.useMemo(
    () => (vncProfileName ? profiles.find(p => p.name === vncProfileName) ?? null : null),
    [profiles, vncProfileName]
  );

  React.useEffect(() => {
    if (!vncProfileName || !vncStarting) return undefined;
    if (activeVncProfile?.status === 'running') {
      setVncStarting(false);
      return undefined;
    }
    const poll = setInterval(() => onRefresh(), 2000);
    return () => clearInterval(poll);
  }, [vncProfileName, vncStarting, activeVncProfile?.status, onRefresh]);

  const doStart = props.onStartProfile ?? ((n, o) => startProfile(settings, n, o));
  const doStop = props.onStopProfile ?? ((n, o) => stopProfile(settings, n, o));
  const doRelease = props.onReleaseLease ?? ((n, h) => releaseLease(settings, n, h));
  const doClear = props.onClearAttention ?? (n => clearAttention(settings, n));

  const runAction = async (name: string, fn: () => Promise<unknown>) => {
    setBusyName(name);
    setActionError(null);
    try {
      await fn();
      onRefresh();
    } catch (e: unknown) {
      setActionError(describeError(e));
    } finally {
      setBusyName(null);
    }
  };

  const handleStart = (profile: BrowserProfile) =>
    runAction(profile.name, () =>
      doStart(profile.name, {
        client: 'headlamp-ui',
        clientType: 'operator',
        reason: 'Started from Headlamp UI',
        ttlSeconds: 1800,
      })
    );

  const handleStopRequest = (profile: BrowserProfile) => {
    if (profile.activeClients.length > 0) {
      setConfirmStopProfile(profile);
      return;
    }
    runAction(profile.name, () =>
      doStop(profile.name, { force: false, reason: 'Stopped from Headlamp UI' })
    );
  };

  const handleForceStop = async (profile: BrowserProfile) => {
    await runAction(profile.name, () =>
      doStop(profile.name, { force: true, reason: 'Force stopped from Headlamp UI' })
    );
    setConfirmStopProfile(null);
    if (vncProfileName === profile.name) {
      setVncProfileName(null);
      setVncStarting(false);
    }
  };

  const handleOpenVnc = async (profile: BrowserProfile) => {
    setVncProfileName(profile.name);
    setActionError(null);
    if (profile.status === 'idle' || profile.status === 'stopping') {
      setVncStarting(true);
      await runAction(profile.name, () =>
        doStart(profile.name, {
          client: VNC_CLIENT_ID,
          clientType: 'vnc-viewer',
          reason: 'Opened VNC viewer in Headlamp',
          ttlSeconds: 1800,
        })
      );
    } else if (profile.status === 'starting') {
      setVncStarting(true);
    } else {
      setVncStarting(false);
    }
  };

  const handleDisconnectVnc = async (name: string) => {
    await runAction(name, () => doRelease(name, VNC_CLIENT_ID));
    setVncProfileName(null);
    setVncStarting(false);
  };

  const handleClearAttention = (name: string) => runAction(name, () => doClear(name));

  const attentionProfiles = React.useMemo(
    () => profiles.filter(needsHumanAttention),
    [profiles]
  );

  const filteredProfiles = React.useMemo(
    () => filterProfiles(profiles, filter, search),
    [profiles, filter, search]
  );

  const counts: Record<StatusFilter, number> = {
    all: profiles.length,
    running: profiles.filter(p => p.status === 'running').length,
    idle: profiles.filter(p => p.status === 'idle').length,
    needs_attention: attentionProfiles.length,
  };

  return (
    <SectionBox title="Browser Profiles">
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        flexWrap="wrap"
        gap={1}
        mb={2}
      >
        <Stack direction="row" alignItems="center" spacing={1}>
          {data?.launcherVersion && (
            <Chip size="small" variant="outlined" label={`Launcher ${data.launcherVersion}`} />
          )}
          <Typography variant="caption" color="text.secondary" data-testid="updated-ago">
            {formatUpdatedAgo(lastUpdatedAt, nowMs)}
          </Typography>
        </Stack>
        <Button size="small" variant="outlined" onClick={onRefresh} disabled={loading}>
          Refresh
        </Button>
      </Stack>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}
      {actionError && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setActionError(null)}>
          {actionError}
        </Alert>
      )}

      {loading && !data ? (
        <Box display="flex" justifyContent="center" py={6}>
          <CircularProgress />
        </Box>
      ) : (
        <>
          {data && <SummaryCards summary={data.summary} />}

          <AttentionBanner
            profiles={attentionProfiles}
            nowMs={nowMs}
            busyName={busyName}
            onOpenVnc={handleOpenVnc}
            onMarkCleared={handleClearAttention}
          />

          <VpnExitsStrip exits={vpnExits} />

          {activeVncProfile && (
            <VncViewerPanel
              profile={activeVncProfile}
              settings={settings}
              busy={busyName === activeVncProfile.name}
              starting={vncStarting}
              onClearAttention={handleClearAttention}
              onDisconnect={handleDisconnectVnc}
              onStopProfile={handleStopRequest}
            />
          )}

          <Stack
            direction="row"
            alignItems="center"
            justifyContent="space-between"
            flexWrap="wrap"
            gap={1.5}
            mb={2}
          >
            <Stack direction="row" spacing={1} flexWrap="wrap" role="group" aria-label="Status filter">
              {FILTER_OPTIONS.map(opt => (
                <Chip
                  key={opt.id}
                  label={`${opt.label} (${counts[opt.id]})`}
                  color={filter === opt.id ? 'primary' : 'default'}
                  variant={filter === opt.id ? 'filled' : 'outlined'}
                  onClick={() => setFilter(opt.id)}
                />
              ))}
            </Stack>
            <TextField
              size="small"
              type="search"
              placeholder="Search profiles, clients, VPN exits or domains..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              inputProps={{ 'aria-label': 'Search profiles' }}
              sx={{ minWidth: 280 }}
            />
          </Stack>

          <ProfilesTable
            profiles={filteredProfiles}
            nowMs={nowMs}
            busyName={busyName}
            activeVncName={vncProfileName}
            onStart={handleStart}
            onStop={handleStopRequest}
            onOpenVnc={handleOpenVnc}
          />
        </>
      )}

      <StopConfirmDialog
        profile={confirmStopProfile}
        nowMs={nowMs}
        busy={busyName !== null}
        onCancel={() => setConfirmStopProfile(null)}
        onConfirm={handleForceStop}
      />
    </SectionBox>
  );
}

export function BrowserProfilesPage() {
  const settings = useSettings();
  const state = useProfiles(settings);
  return (
    <BrowserProfilesView
      settings={settings}
      data={state.data}
      loading={state.loading}
      error={state.error}
      lastUpdatedAt={state.lastUpdatedAt}
      onRefresh={state.refresh}
    />
  );
}
