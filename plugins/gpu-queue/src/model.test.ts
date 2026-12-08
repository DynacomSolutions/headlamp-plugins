import {
  buildGpuQueueSnapshot,
  DEFAULT_SETTINGS,
  deriveNodeStatus,
  extractGpuHolders,
  extractPodLease,
  extractQueuedSessions,
  formatDuration,
  formatLeaseRemaining,
  isPodYieldable,
  parseGpuQuantity,
  resolveSettings,
} from './model';

const BASE_TIME = Date.parse('2026-05-01T12:00:00Z');

describe('resolveSettings', () => {
  it('layers deployment defaults and stored overrides over built-ins', () => {
    const resolved = resolveSettings(
      { refreshSeconds: 5 },
      { sessionGroup: 'agents.custom.example.com', labelDomain: 'custom.example.com' }
    );
    expect(resolved).toEqual({
      sessionGroup: 'agents.custom.example.com',
      sessionVersion: 'v1alpha1',
      sessionNamespace: 'agents',
      labelDomain: 'custom.example.com',
      refreshSeconds: 5,
    });
  });

  it('clamps refreshSeconds to the allowed range', () => {
    expect(resolveSettings({ refreshSeconds: 1 }).refreshSeconds).toBe(2);
    expect(resolveSettings({ refreshSeconds: 999 }).refreshSeconds).toBe(300);
    expect(resolveSettings({ refreshSeconds: Number.NaN }).refreshSeconds).toBe(
      DEFAULT_SETTINGS.refreshSeconds
    );
  });
});

describe('parseGpuQuantity', () => {
  it('parses valid integer quantities and rejects invalid values', () => {
    expect(parseGpuQuantity('2')).toBe(2);
    expect(parseGpuQuantity(1)).toBe(1);
    expect(parseGpuQuantity('0')).toBe(0);
    expect(parseGpuQuantity('')).toBe(0);
    expect(parseGpuQuantity('100m')).toBe(0);
    expect(parseGpuQuantity(undefined)).toBe(0);
  });
});

describe('formatDuration and formatLeaseRemaining', () => {
  it('formats durations across seconds, minutes, hours and days', () => {
    expect(formatDuration(null)).toBe('-');
    expect(formatDuration(0)).toBe('0s');
    expect(formatDuration(45)).toBe('45s');
    expect(formatDuration(120)).toBe('2m');
    expect(formatDuration(135)).toBe('2m 15s');
    expect(formatDuration(7200)).toBe('2h');
    expect(formatDuration(7500)).toBe('2h 5m');
    expect(formatDuration(90000)).toBe('1d 1h');
  });

  it('formats remaining, expiring and expired leases', () => {
    expect(formatLeaseRemaining(null)).toBe('-');
    expect(
      formatLeaseRemaining({
        maxSeconds: 1800,
        remainingSeconds: 600,
        source: 'detached-max-seconds',
      })
    ).toBe('10m left');
    expect(
      formatLeaseRemaining({
        maxSeconds: 1800,
        remainingSeconds: 0,
        source: 'activeDeadlineSeconds',
      })
    ).toBe('Expiring');
    expect(
      formatLeaseRemaining({
        maxSeconds: 1800,
        remainingSeconds: -90,
        source: 'detached-max-seconds',
      })
    ).toBe('Expired 1m 30s ago');
  });
});

describe('isPodYieldable', () => {
  it('detects configured domain labels and suffix fallback annotations', () => {
    expect(
      isPodYieldable(
        { metadata: { labels: { 'example.com/gpu-yieldable': 'true' } } },
        'example.com'
      )
    ).toBe(true);
    expect(
      isPodYieldable(
        { metadata: { annotations: { 'ops.other.example.com/gpu-yieldable': 'true' } } },
        'example.com'
      )
    ).toBe(true);
    expect(
      isPodYieldable(
        { metadata: { labels: { 'example.com/gpu-yieldable': 'false' } } },
        'example.com'
      )
    ).toBe(false);
  });
});

describe('extractPodLease', () => {
  it('prefers detached-max-seconds over activeDeadlineSeconds', () => {
    const pod = {
      metadata: {
        annotations: { 'agent-runtime.example.com/detached-max-seconds': '1800' },
        creationTimestamp: '2026-05-01T11:50:00Z',
      },
      spec: { activeDeadlineSeconds: 3600 },
      status: { startTime: '2026-05-01T11:50:00Z' },
    };
    const lease = extractPodLease(pod, 'example.com', BASE_TIME);
    expect(lease).toEqual({
      maxSeconds: 1800,
      remainingSeconds: 1200,
      source: 'detached-max-seconds',
    });
  });

  it('falls back to activeDeadlineSeconds when detached-max-seconds is absent', () => {
    const pod = {
      metadata: { creationTimestamp: '2026-05-01T11:30:00Z' },
      spec: { activeDeadlineSeconds: 1200 },
      status: { startTime: '2026-05-01T11:30:00Z' },
    };
    const lease = extractPodLease(pod, 'example.com', BASE_TIME);
    expect(lease).toEqual({
      maxSeconds: 1200,
      remainingSeconds: -600,
      source: 'activeDeadlineSeconds',
    });
  });
});

describe('extractGpuHolders', () => {
  it('extracts active GPU pods and skips terminal pods', () => {
    const pods = [
      {
        metadata: {
          name: 'agent-pod-1',
          namespace: 'agents',
          creationTimestamp: '2026-05-01T11:55:00Z',
          labels: {
            'agent-runtime.example.com/toolset': 'blender',
            'agents.example.com/session': 'sess-alpha',
            'agent-runtime.example.com/owner-thread-id': 'thread-abc-123',
            'example.com/gpu-yieldable': 'false',
          },
          annotations: {
            'agent-runtime.example.com/detached-max-seconds': '900',
          },
        },
        spec: {
          nodeName: 'worker-gpu-1',
          priorityClassName: 'gpu-interactive',
          containers: [
            {
              name: 'agent',
              command: ['blender', '--background'],
              resources: { limits: { 'nvidia.com/gpu': '1' } },
            },
          ],
        },
        status: { phase: 'Running', startTime: '2026-05-01T11:55:00Z' },
      },
      {
        metadata: {
          name: 'llm-serve-0',
          namespace: 'inference',
          creationTimestamp: '2026-05-01T10:00:00Z',
          labels: {
            'app.kubernetes.io/name': 'vllm',
            'example.com/gpu-yieldable': 'true',
          },
        },
        spec: {
          nodeName: 'worker-gpu-2',
          priorityClassName: 'gpu-batch',
          containers: [
            {
              name: 'server',
              args: ['--model', 'qwen-32b'],
              env: [{ name: 'T3CODE_THREAD_ID', value: 'thread-env-99' }],
              resources: { requests: { 'amd.com/gpu': '1' } },
            },
          ],
        },
        status: { phase: 'Running', startTime: '2026-05-01T10:00:00Z' },
      },
      {
        metadata: { name: 'finished-job', namespace: 'agents' },
        spec: {
          nodeName: 'worker-gpu-1',
          containers: [{ name: 'job', resources: { limits: { 'nvidia.com/gpu': '1' } } }],
        },
        status: { phase: 'Succeeded' },
      },
    ];

    const holders = extractGpuHolders(pods, 'example.com', BASE_TIME);
    expect(holders).toHaveLength(2);

    expect(holders[0]).toMatchObject({
      podName: 'agent-pod-1',
      nodeName: 'worker-gpu-1',
      gpuResource: 'nvidia.com/gpu',
      gpuCount: 1,
      toolset: 'blender',
      sessionName: 'sess-alpha',
      priorityClassName: 'gpu-interactive',
      yieldable: false,
      ageSeconds: 300,
      threadId: 'thread-abc-123',
      lease: { maxSeconds: 900, remainingSeconds: 600, source: 'detached-max-seconds' },
    });

    expect(holders[1]).toMatchObject({
      podName: 'llm-serve-0',
      nodeName: 'worker-gpu-2',
      gpuResource: 'amd.com/gpu',
      gpuCount: 1,
      appName: 'vllm',
      model: 'qwen-32b',
      yieldable: true,
      ageSeconds: 7200,
      threadId: 'thread-env-99',
    });
  });
});

describe('extractQueuedSessions', () => {
  it('filters Pending GPUBusy sessions and orders them FIFO by creationTimestamp', () => {
    const sessions = [
      {
        metadata: {
          name: 'sess-second',
          namespace: 'agents',
          creationTimestamp: '2026-05-01T11:58:00Z',
        },
        spec: {
          node: 'worker-gpu-1',
          toolset: 'blender',
          repo: 'my-org/my-repo',
          env: { T3CODE_THREAD_ID: 'thread-2' },
        },
        status: { phase: 'Pending', reason: 'GPUBusy', message: 'waiting for GPU on worker-gpu-1' },
      },
      {
        metadata: {
          name: 'sess-first',
          namespace: 'agents',
          creationTimestamp: '2026-05-01T11:54:00Z',
          labels: { 'agent-runtime.example.com/owner-thread-id': 'thread-1' },
        },
        spec: {
          toolset: 'gen3d',
          command: ['python', 'render.py'],
        },
        status: { phase: 'Pending', reason: 'GPUBusy', message: 'waiting for GPU' },
      },
      {
        metadata: { name: 'sess-running', namespace: 'agents', creationTimestamp: '2026-05-01T11:50:00Z' },
        spec: { node: 'worker-gpu-1' },
        status: { phase: 'Running' },
      },
      {
        metadata: { name: 'sess-other-pending', namespace: 'agents', creationTimestamp: '2026-05-01T11:51:00Z' },
        spec: { node: 'worker-gpu-1' },
        status: { phase: 'Pending', reason: 'NodeBudget' },
      },
    ];

    const queued = extractQueuedSessions(
      sessions,
      { labelDomain: 'example.com', sessionNamespace: 'agents' },
      BASE_TIME
    );

    expect(queued).toHaveLength(2);
    expect(queued[0]).toMatchObject({
      position: 1,
      name: 'sess-first',
      targetNode: 'any',
      toolset: 'gen3d',
      command: 'python render.py',
      threadId: 'thread-1',
      waitSeconds: 360,
    });
    expect(queued[1]).toMatchObject({
      position: 2,
      name: 'sess-second',
      targetNode: 'worker-gpu-1',
      toolset: 'blender',
      repo: 'my-org/my-repo',
      threadId: 'thread-2',
      waitSeconds: 120,
    });
  });
});

describe('buildGpuQueueSnapshot', () => {
  it('groups GPU nodes, computes status badges and aggregates totals', () => {
    const nodes = [
      {
        metadata: { name: 'worker-cpu-only' },
        status: { allocatable: { cpu: '16' }, conditions: [{ type: 'Ready', status: 'True' }] },
      },
      {
        metadata: { name: 'worker-gpu-1' },
        status: {
          allocatable: { 'nvidia.com/gpu': '1' },
          conditions: [{ type: 'Ready', status: 'True' }],
        },
      },
      {
        metadata: { name: 'worker-gpu-2' },
        status: {
          allocatable: { 'amd.com/gpu': '2' },
          conditions: [{ type: 'Ready', status: 'True' }],
        },
      },
      {
        metadata: { name: 'worker-gpu-3' },
        status: {
          allocatable: { 'amd.com/gpu': '1' },
          conditions: [{ type: 'Ready', status: 'True' }],
        },
      },
    ];

    const pods = [
      {
        metadata: { name: 'p1', namespace: 'agents', creationTimestamp: '2026-05-01T11:55:00Z' },
        spec: {
          nodeName: 'worker-gpu-1',
          containers: [{ name: 'c', resources: { limits: { 'nvidia.com/gpu': '1' } } }],
        },
        status: { phase: 'Running', startTime: '2026-05-01T11:55:00Z' },
      },
      {
        metadata: {
          name: 'p2',
          namespace: 'inference',
          creationTimestamp: '2026-05-01T11:40:00Z',
          labels: { 'example.com/gpu-yieldable': 'true' },
        },
        spec: {
          nodeName: 'worker-gpu-2',
          containers: [{ name: 'c', resources: { limits: { 'amd.com/gpu': '1' } } }],
        },
        status: { phase: 'Running', startTime: '2026-05-01T11:40:00Z' },
      },
    ];

    const sessions = [
      {
        metadata: { name: 'q1', namespace: 'agents', creationTimestamp: '2026-05-01T11:59:00Z' },
        spec: { node: 'worker-gpu-1', toolset: 'blender' },
        status: { phase: 'Pending', reason: 'GPUBusy', message: 'waiting for GPU' },
      },
    ];

    const snapshot = buildGpuQueueSnapshot(
      nodes,
      pods,
      sessions,
      { labelDomain: 'example.com', sessionNamespace: 'agents' },
      BASE_TIME
    );

    expect(snapshot.nodes.map(n => [n.nodeName, n.gpuResource, n.inUse, n.allocatable, n.status])).toEqual([
      ['worker-gpu-1', 'nvidia.com/gpu', 1, 1, 'Queued'],
      ['worker-gpu-2', 'amd.com/gpu', 1, 2, 'Yieldable'],
      ['worker-gpu-3', 'amd.com/gpu', 0, 1, 'Free'],
    ]);
    expect(snapshot.totalAllocatable).toBe(4);
    expect(snapshot.totalInUse).toBe(2);
    expect(snapshot.totalYieldable).toBe(1);
    expect(snapshot.totalQueued).toBe(1);
    expect(deriveNodeStatus(1, false, 0)).toBe('Active');
  });
});
