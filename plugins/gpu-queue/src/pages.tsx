import { CommonComponents } from '@kinvolk/headlamp-plugin/lib';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import React from 'react';
import { ActionDialog, PendingOperatorAction } from './ActionDialog';
import {
  cancelAgentSession,
  describeApiError,
  useGpuQueueData,
  useSettings,
  yieldPod,
} from './data';
import {
  formatDuration,
  formatLeaseRemaining,
  GpuHolder,
  QueuedSession,
} from './model';
import { NodeCards } from './NodeCards';

const { Link: HLink, SectionBox, StatusLabel, Table } = CommonComponents;

function formatThreadCell(threadId: string) {
  if (!threadId) return <Typography variant="body2" color="text.secondary">-</Typography>;
  const short = threadId.length > 14 ? `${threadId.slice(0, 12)}...` : threadId;
  return (
    <Tooltip title={threadId}>
      <Typography variant="body2" component="span" sx={{ fontFamily: 'monospace' }}>
        {short}
      </Typography>
    </Tooltip>
  );
}

export function GpuQueuePage() {
  const settings = useSettings();
  const {
    snapshot,
    loading,
    error,
    sessionsAbsent,
    sessionsError,
    lastUpdatedMs,
    refresh,
  } = useGpuQueueData(settings);

  const [selectedNode, setSelectedNode] = React.useState<string | null>(null);
  const [pendingAction, setPendingAction] = React.useState<PendingOperatorAction | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);

  const visibleHolders = React.useMemo(
    () =>
      selectedNode
        ? snapshot.holders.filter(h => h.nodeName === selectedNode)
        : snapshot.holders,
    [snapshot.holders, selectedNode]
  );

  const visibleQueued = React.useMemo(
    () =>
      selectedNode
        ? snapshot.queued.filter(q => q.targetNode === selectedNode || q.targetNode === 'any')
        : snapshot.queued,
    [snapshot.queued, selectedNode]
  );

  const openAction = React.useCallback((action: PendingOperatorAction) => {
    setActionError(null);
    setPendingAction(action);
  }, []);

  const closeAction = React.useCallback(() => {
    setActionError(null);
    setPendingAction(null);
  }, []);

  const confirmAction = React.useCallback(async () => {
    if (!pendingAction) return;
    setSubmitting(true);
    setActionError(null);
    try {
      if (pendingAction.kind === 'cancel-session') {
        await cancelAgentSession(settings, pendingAction.sessionName, pendingAction.namespace);
      } else {
        await yieldPod(pendingAction.namespace, pendingAction.podName);
      }
      setPendingAction(null);
      refresh();
    } catch (e) {
      setActionError(describeApiError(e));
    } finally {
      setSubmitting(false);
    }
  }, [pendingAction, settings, refresh]);

  const holderColumns = React.useMemo(
    () => [
      {
        header: 'Pod',
        accessorFn: (h: GpuHolder) => `${h.namespace}/${h.podName}`,
        Cell: ({ row }: any) => {
          const h: GpuHolder = row.original;
          return (
            <Box>
              <HLink routeName="pod" params={{ namespace: h.namespace, name: h.podName }}>
                {h.podName}
              </HLink>
              <Typography variant="caption" color="text.secondary" display="block">
                {h.namespace}
              </Typography>
            </Box>
          );
        },
      },
      {
        header: 'Node / GPU',
        accessorFn: (h: GpuHolder) => `${h.nodeName} ${h.gpuResource}`,
        Cell: ({ row }: any) => {
          const h: GpuHolder = row.original;
          return (
            <Box>
              {h.nodeName ? (
                <HLink routeName="node" params={{ name: h.nodeName }}>
                  {h.nodeName}
                </HLink>
              ) : (
                <Typography variant="body2" color="text.secondary">
                  Unscheduled
                </Typography>
              )}
              <Typography variant="caption" color="text.secondary" display="block">
                {h.gpuCount} x {h.gpuResource}
              </Typography>
            </Box>
          );
        },
      },
      {
        header: 'Workload',
        accessorFn: (h: GpuHolder) => h.workloadLabel,
        Cell: ({ row }: any) => {
          const h: GpuHolder = row.original;
          const details = [
            h.toolset ? `toolset: ${h.toolset}` : '',
            h.model ? `model: ${h.model}` : '',
            h.repo ? `repo: ${h.repo}` : '',
            h.sessionName ? `session: ${h.sessionName}` : '',
            h.command ? `cmd: ${h.command}` : '',
          ]
            .filter(Boolean)
            .join('\n');
          return (
            <Tooltip title={details || h.workloadLabel}>
              <Box>
                <Typography variant="body2">{h.workloadLabel}</Typography>
                {h.command && h.command !== h.workloadLabel && (
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    display="block"
                    sx={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  >
                    {h.command}
                  </Typography>
                )}
              </Box>
            </Tooltip>
          );
        },
      },
      {
        header: 'Priority',
        accessorFn: (h: GpuHolder) => h.priorityClassName || '-',
        Cell: ({ row }: any) => {
          const h: GpuHolder = row.original;
          return (
            <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap">
              <Typography variant="body2">{h.priorityClassName || '-'}</Typography>
              {h.yieldable && (
                <Chip size="small" color="warning" variant="outlined" label="Yieldable" />
              )}
            </Stack>
          );
        },
      },
      {
        header: 'Running',
        accessorFn: (h: GpuHolder) => h.ageSeconds ?? -1,
        Cell: ({ row }: any) => formatDuration(row.original.ageSeconds),
      },
      {
        header: 'Lease / TTL',
        accessorFn: (h: GpuHolder) => h.lease?.remainingSeconds ?? Number.MAX_SAFE_INTEGER,
        Cell: ({ row }: any) => {
          const h: GpuHolder = row.original;
          if (!h.lease) return <Typography variant="body2" color="text.secondary">-</Typography>;
          const label = formatLeaseRemaining(h.lease);
          const expired = h.lease.remainingSeconds <= 0;
          return (
            <Tooltip title={`Limit: ${formatDuration(h.lease.maxSeconds)} (${h.lease.source})`}>
              <StatusLabel status={expired ? 'error' : ''}>{label}</StatusLabel>
            </Tooltip>
          );
        },
      },
      {
        header: 'T3 Thread',
        accessorFn: (h: GpuHolder) => h.threadId || '-',
        Cell: ({ row }: any) => formatThreadCell(row.original.threadId),
      },
      {
        header: 'Actions',
        id: 'actions',
        enableSorting: false,
        Cell: ({ row }: any) => {
          const h: GpuHolder = row.original;
          return (
            <Stack direction="row" spacing={1}>
              {h.yieldable && (
                <Button
                  size="small"
                  variant="outlined"
                  color="warning"
                  onClick={() =>
                    openAction({
                      kind: 'yield-pod',
                      podName: h.podName,
                      namespace: h.namespace,
                      nodeName: h.nodeName,
                    })
                  }
                >
                  Yield
                </Button>
              )}
              {h.sessionName && (
                <Button
                  size="small"
                  variant="outlined"
                  color="error"
                  onClick={() =>
                    openAction({
                      kind: 'cancel-session',
                      sessionName: h.sessionName,
                      namespace: h.namespace,
                      runningPodName: h.podName,
                    })
                  }
                >
                  Cancel
                </Button>
              )}
            </Stack>
          );
        },
      },
    ],
    [openAction]
  );

  const queuedColumns = React.useMemo(
    () => [
      {
        header: 'Pos',
        accessorFn: (q: QueuedSession) => q.position,
        Cell: ({ row }: any) => `#${row.original.position}`,
      },
      {
        header: 'Session',
        accessorFn: (q: QueuedSession) => q.name,
      },
      {
        header: 'Target node',
        accessorFn: (q: QueuedSession) => q.targetNode,
        Cell: ({ row }: any) => {
          const node = row.original.targetNode;
          if (!node || node === 'any') {
            return <Chip size="small" variant="outlined" label="any" />;
          }
          return (
            <HLink routeName="node" params={{ name: node }}>
              {node}
            </HLink>
          );
        },
      },
      {
        header: 'Workload',
        accessorFn: (q: QueuedSession) => q.workloadLabel,
        Cell: ({ row }: any) => {
          const q: QueuedSession = row.original;
          return (
            <Box>
              <Typography variant="body2">{q.workloadLabel}</Typography>
              {q.command && q.command !== q.workloadLabel && (
                <Typography
                  variant="caption"
                  color="text.secondary"
                  display="block"
                  sx={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                  {q.command}
                </Typography>
              )}
            </Box>
          );
        },
      },
      {
        header: 'T3 Thread',
        accessorFn: (q: QueuedSession) => q.threadId || '-',
        Cell: ({ row }: any) => formatThreadCell(row.original.threadId),
      },
      {
        header: 'Waiting',
        accessorFn: (q: QueuedSession) => q.waitSeconds ?? -1,
        Cell: ({ row }: any) => formatDuration(row.original.waitSeconds),
      },
      {
        header: 'Status',
        accessorFn: (q: QueuedSession) => q.message,
      },
      {
        header: 'Actions',
        id: 'actions',
        enableSorting: false,
        Cell: ({ row }: any) => {
          const q: QueuedSession = row.original;
          return (
            <Button
              size="small"
              variant="outlined"
              color="error"
              onClick={() =>
                openAction({
                  kind: 'cancel-session',
                  sessionName: q.name,
                  namespace: q.namespace,
                })
              }
            >
              Cancel
            </Button>
          );
        },
      },
    ],
    [openAction]
  );

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <SectionBox
        title="GPU Queue"
        headerProps={{
          actions: [
            <Stack key="controls" direction="row" spacing={1} alignItems="center">
              {selectedNode && (
                <Chip
                  size="small"
                  color="primary"
                  label={`Node: ${selectedNode}`}
                  onDelete={() => setSelectedNode(null)}
                />
              )}
              <Chip
                size="small"
                variant="outlined"
                label={`${snapshot.totalInUse} / ${snapshot.totalAllocatable} GPUs in use`}
              />
              {snapshot.totalYieldable > 0 && (
                <Chip
                  size="small"
                  color="warning"
                  variant="outlined"
                  label={`${snapshot.totalYieldable} yieldable`}
                />
              )}
              <Chip
                size="small"
                color={snapshot.totalQueued > 0 ? 'info' : 'default'}
                variant="outlined"
                label={`${snapshot.totalQueued} queued`}
              />
              {lastUpdatedMs && (
                <Typography variant="caption" color="text.secondary">
                  Updated {new Date(lastUpdatedMs).toLocaleTimeString()}
                </Typography>
              )}
              <Button size="small" variant="outlined" onClick={refresh} disabled={loading}>
                Refresh
              </Button>
            </Stack>,
          ],
        }}
      >
        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}
        {loading && snapshot.nodes.length === 0 ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
            <CircularProgress />
          </Box>
        ) : (
          <NodeCards
            nodes={snapshot.nodes}
            selectedNode={selectedNode}
            onSelectNode={setSelectedNode}
          />
        )}
      </SectionBox>

      <SectionBox title={`Active GPU holders (${visibleHolders.length})`}>
        {visibleHolders.length === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
            No active pods currently hold a GPU{selectedNode ? ` on ${selectedNode}` : ''}.
          </Typography>
        ) : (
          <Table data={visibleHolders} columns={holderColumns as any} />
        )}
      </SectionBox>

      <SectionBox title={`Queued GPU jobs (${visibleQueued.length})`}>
        {sessionsAbsent ? (
          <Alert severity="info">
            AgentSession resources ({settings.sessionGroup}/{settings.sessionVersion} in namespace{' '}
            {settings.sessionNamespace}) were not found in this cluster. Configure the API group and
            namespace in plugin settings or defaults.json.
          </Alert>
        ) : sessionsError ? (
          <Alert severity="warning">Could not list AgentSessions: {sessionsError}</Alert>
        ) : visibleQueued.length === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
            No AgentSessions are currently queued waiting for a GPU
            {selectedNode ? ` on ${selectedNode}` : ''}.
          </Typography>
        ) : (
          <Table data={visibleQueued} columns={queuedColumns as any} />
        )}
      </SectionBox>

      <ActionDialog
        action={pendingAction}
        submitting={submitting}
        error={actionError}
        onClose={closeAction}
        onConfirm={confirmAction}
      />
    </Box>
  );
}
