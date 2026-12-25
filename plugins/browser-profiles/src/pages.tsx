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
/** The wait between an answer and the next refresh while the profile of the VNC panel starts. */
const VNC_START_REFRESH_MS = 2000;
/** Stop showing the VNC start spinner if the profile stays idle or never leaves starting within this bound. */
const VNC_START_TIMEOUT_MS = 60_000;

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
  /** The profile that the VNC button starts, until the start fails, times out, or the list shows it. */
  const [vncStarting, setVncStarting] = React.useState<{ name: string; startedAt: number } | null>(
    null
  );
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

  const vncStatus = activeVncProfile?.status;
  const startNotInList = activeVncProfile !== null && activeVncProfile.name === vncStarting?.name;
  // The list shows the start now. From here the status alone tells how it goes, so a profile that fails or
  // stops ends the wait too.
  if (startNotInList && vncStatus !== 'idle' && vncStatus !== 'stopping') setVncStarting(null);

  // If the launcher falls back to idle between polls, clear the pending start once the timeout expires.
  React.useEffect(() => {
    if (!vncStarting) return undefined;
    const elapsed = Math.max(0, Date.now() - vncStarting.startedAt);
    const remaining = VNC_START_TIMEOUT_MS - elapsed;
    if (remaining <= 0) {
      setVncStarting(cur => (cur?.name === vncStarting.name ? null : cur));
      return undefined;
    }
    const timer = setTimeout(() => {
      setVncStarting(cur => (cur?.name === vncStarting.name ? null : cur));
    }, remaining);
    return () => clearTimeout(timer);
  }, [vncStarting]);

  // While the profile starts, refresh faster than the normal poll. The timer starts with each answer
  // (lastUpdatedAt), because a refresh drops the answer of a request that still runs.
  const refreshFaster =
    vncStatus === 'starting' && settings.refreshSeconds * 1000 > VNC_START_REFRESH_MS;
  React.useEffect(() => {
    if (!refreshFaster) return undefined;
    const timer = setTimeout(onRefresh, VNC_START_REFRESH_MS);
    return () => clearTimeout(timer);
  }, [refreshFaster, lastUpdatedAt, onRefresh]);

  const doStart = props.onStartProfile ?? ((n, o) => startProfile(settings, n, o));
  const doStop = props.onStopProfile ?? ((n, o) => stopProfile(settings, n, o));
  const doRelease = props.onReleaseLease ?? ((n, h) => releaseLease(settings, n, h));
  const doClear = props.onClearAttention ?? (n => clearAttention(settings, n));

  /** Gives false when the action failed. */
  const runAction = async (name: string, fn: () => Promise<unknown>): Promise<boolean> => {
    setBusyName(name);
    setActionError(null);
    try {
      await fn();
      onRefresh();
      return true;
    } catch (e: unknown) {
      setActionError(describeError(e));
      return false;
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
    if (vncProfileName === profile.name) setVncProfileName(null);
  };

  const handleOpenVnc = async (profile: BrowserProfile) => {
    setVncProfileName(profile.name);
    setActionError(null);
    if (profile.status === 'idle' || profile.status === 'stopping') {
      setVncStarting({ name: profile.name, startedAt: Date.now() });
      const started = await runAction(profile.name, () =>
        doStart(profile.name, {
          client: VNC_CLIENT_ID,
          clientType: 'vnc-viewer',
          reason: 'Opened VNC viewer in Headlamp',
          ttlSeconds: 1800,
        })
      );
      // The user can start another profile in the meantime. That wait goes on.
      if (!started) setVncStarting(cur => (cur?.name === profile.name ? null : cur));
    }
  };

  const handleDisconnectVnc = async (name: string) => {
    await runAction(name, () => doRelease(name, VNC_CLIENT_ID));
    setVncProfileName(null);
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
              starting={startNotInList || vncStatus === 'starting'}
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
