import { describe, expect, it, vi } from 'vitest';

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: vi.fn(), clusterRequest: vi.fn() },
  K8s: { useClustersConf: () => ({ main: {} }), useCluster: () => null },
  ConfigStore: class {
    useConfig() {
      return () => undefined;
    }
    get() {
      return undefined;
    }
  },
}));

import { BAND_QUERIES, samplesOf } from './data';
import { gpuModel, gpuQuantity, gpuQueueTrack, podGpus } from './gpu';
import { bandOrder, nodeLines } from './lines';
import { ipv4Capacity, nodeIpCapacity, podQuantity, podsModel } from './pods';
import {
  apfsContainer,
  distinctFilesystems,
  formatRate,
  isCountedIoDevice,
  mergeFilesystems,
  Sample,
  storageModel,
  storageSunburst,
  sumByNode,
  sumRates,
} from './storage';

const s = (metric: Record<string, string>, value: number): Sample => ({ metric, value });
const fsOf = (
  node: string,
  device: string,
  mountpoint: string,
  size: number,
  avail: number,
  fstype = 'ext4',
  ro = 0
) => ({
  size: s({ node, device, mountpoint, fstype }, size),
  avail: s({ node, device, mountpoint, fstype }, avail),
  ro: s({ node, device, mountpoint, fstype }, ro),
});
const merge = (rows: ReturnType<typeof fsOf>[]) =>
  mergeFilesystems(
    rows.map(r => r.size),
    rows.map(r => r.avail),
    rows.map(r => r.ro)
  );

describe('distinct filesystems', () => {
  it('counts a bind-mounted device once, for each node', () => {
    const rows = [
      fsOf('worker-1', '/dev/sda1', '/var/lib/kubelet', 1000, 400),
      fsOf('worker-1', '/dev/sda1', '/var/lib/rancher', 1000, 400),
      fsOf('worker-1', '/dev/sda1', '/srv/k3s', 1000, 400),
      fsOf('worker-2', '/dev/sda1', '/', 500, 100),
    ];
    const fs = distinctFilesystems(merge(rows));
    expect(fs).toHaveLength(2);
    const one = fs.find(f => f.node === 'worker-1');
    expect(one?.size).toBe(1000);
    expect(one?.used).toBe(600);
    expect(one?.mountpoint).toBe('/srv/k3s');
    expect(one?.kubernetes).toBe(true);
  });

  it('counts the volumes of one APFS container once and skips read-only containers', () => {
    expect(apfsContainer('/dev/disk3s1s1')).toBe('/dev/disk3');
    expect(apfsContainer('/dev/disk3s5')).toBe('/dev/disk3');
    const rows = [
      ...['s1s1', 's2', 's3', 's4', 's5'].map((v, i) =>
        fsOf(
          'mac',
          `/dev/disk3${v}`,
          i === 0 ? '/' : `/System/Volumes/${v}`,
          494,
          300,
          'apfs',
          i === 0 ? 1 : 0
        )
      ),
      fsOf('mac', '/dev/disk5s1', '/Library/Developer/CoreSimulator', 20, 5, 'apfs', 1),
      fsOf('mac', '/dev/disk5s2', '/Library/Other', 20, 5, 'apfs', 1),
    ];
    const fs = distinctFilesystems(merge(rows));
    expect(fs).toHaveLength(1);
    expect(fs[0].device).toBe('/dev/disk3');
    expect(fs[0].size).toBe(494);
    expect(fs[0].used).toBe(194);
  });

  it('leaves out pseudo filesystems and size 0', () => {
    const rows = [
      fsOf('worker-1', 'tmpfs', '/run', 100, 90, 'tmpfs'),
      fsOf('worker-1', 'overlay', '/var/lib/x', 100, 90, 'overlay'),
      fsOf('worker-1', '/dev/loop1', '/snap/a', 100, 0, 'squashfs'),
      fsOf('worker-1', 'auto', '/net', 100, 0, 'autofs'),
      fsOf('worker-1', 'fuse', '/mnt/f', 100, 0, 'fuse.sshfs'),
      fsOf('worker-1', 'srv:/x', '/mnt/n', 100, 0, 'nfs4'),
      fsOf('worker-1', '/dev/sdb1', '/empty', 0, 0),
      fsOf('worker-1', '/dev/sda1', '/', 1000, 500),
    ];
    const fs = distinctFilesystems(merge(rows));
    expect(fs.map(f => f.device)).toEqual(['/dev/sda1']);
  });

  it('splits Kubernetes data from the system and builds the sunburst', () => {
    const fs = distinctFilesystems(
      merge([
        fsOf('worker-1', '/dev/sda1', '/', 1000, 500),
        fsOf('worker-1', '/dev/sdb1', '/var/lib/rancher', 2000, 1000),
        fsOf('worker-1', '/dev/sdc1', '/opt/local-path-provisioner', 500, 400),
      ])
    );
    const m = storageModel(fs);
    expect(m.total).toBe(3500);
    expect(m.used).toBe(1600);
    expect(m.nodes.get('worker-1')).toMatchObject({ kubernetesUsed: 1100, systemUsed: 500 });
    const sun = storageSunburst(fs, n => `node:${n}`);
    expect(sun.capacity).toBe(3500);
    expect(sun.nodes?.[0].key).toBe('node:worker-1');
    expect(sun.nodes?.[0].categories.map(c => [c.key, c.value])).toEqual([
      ['k8s', 1100],
      ['system', 500],
    ]);
  });
});

describe('disk throughput', () => {
  it('leaves out stacked and virtual devices', () => {
    for (const d of ['loop0', 'ram0', 'zram0', 'dm-3', 'md127', 'zd0', 'sr0', 'nbd1'])
      expect(isCountedIoDevice(d)).toBe(false);
    for (const d of ['sda', 'nvme0n1', 'vda']) expect(isCountedIoDevice(d)).toBe(true);
    expect(BAND_QUERIES.read).toContain('loop.*|ram.*|zram.*|dm-.*|md.*|zd.*|sr.*|nbd.*');
    const rates = sumByNode([
      s({ node: 'a', device: 'sda' }, 5),
      s({ node: 'a', device: 'md0' }, 5),
      s({ node: 'a', device: 'nvme0n1' }, 7),
      s({ node: 'b' }, 3),
    ]);
    expect(rates.get('a')).toBe(12);
    expect(sumRates(rates)).toBe(15);
  });
  it('shows No data for a missing rate, never 0', () => {
    expect(formatRate(undefined)).toBe('No data');
    expect(sumRates(new Map())).toBeUndefined();
    expect(formatRate(12_400_000)).toBe('12.4 MB/s');
  });
});

describe('pods', () => {
  it('counts assigned and unassigned Pending pods apart', () => {
    const nodes = [
      {
        metadata: { name: 'worker-1' },
        status: { allocatable: { pods: '110' } },
        spec: { podCIDRs: ['192.0.2.0/24', 'fd00::/64'] },
      },
      { metadata: { name: 'worker-2' }, status: { allocatable: { pods: '250' } } },
    ];
    const pods = [
      { spec: { nodeName: 'worker-1' }, status: { phase: 'Running' } },
      { spec: { nodeName: 'worker-1', hostNetwork: true }, status: { phase: 'Running' } },
      { spec: { nodeName: 'worker-1' }, status: { phase: 'Pending' } },
      { spec: { nodeName: 'worker-1' }, status: { phase: 'Succeeded' } },
      { spec: { nodeName: 'worker-2' }, status: { phase: 'Failed' } },
      { spec: {}, status: { phase: 'Pending' } },
      { spec: {}, status: { phase: 'Pending' } },
    ];
    const m = podsModel(nodes, pods);
    expect(m.unassignedPending).toBe(2);
    expect(m.nodes[0]).toMatchObject({
      node: 'worker-1',
      allocatable: 110,
      running: 2,
      pending: 1,
      ipCapacity: 253,
      ipUsed: 2,
    });
    expect(m.nodes[1]).toMatchObject({ running: 0, pending: 0, ipCapacity: undefined });
  });
  it('parses Kubernetes quantity strings for allocatable pods', () => {
    expect(podQuantity('110')).toBe(110);
    expect(podQuantity('+110')).toBe(110);
    expect(podQuantity('2k')).toBe(2000);
    expect(podQuantity('+2k')).toBe(2000);
    expect(podQuantity('1.5k')).toBe(1500);
    expect(podQuantity('2.01k')).toBe(2010);
    expect(podQuantity('2.03k')).toBe(2030);
    expect(podQuantity('1.005k')).toBe(1005);
    expect(podQuantity('.5k')).toBe(500);
    expect(podQuantity('2.k')).toBe(2000);
    expect(podQuantity('1Ki')).toBe(1024);
    expect(podQuantity('2e3')).toBe(2000);
    expect(podQuantity('2E3')).toBe(2000);
    expect(podQuantity('0')).toBe(0);
    expect(podQuantity('  110  ')).toBe(110);
    expect(podQuantity('')).toBeUndefined();
    expect(podQuantity('-5')).toBeUndefined();
    expect(podQuantity('2e3k')).toBeUndefined();
    expect(podQuantity('1e3Ki')).toBeUndefined();
    expect(podQuantity('1e400')).toBeUndefined();
    expect(podQuantity('abc')).toBeUndefined();
    expect(podQuantity('2m')).toBeUndefined();
    expect(podQuantity(undefined)).toBeUndefined();
  });
  it('shows allocatable pods in SI quantity format as used/total in nodeLines', () => {
    const pods = podsModel(
      [{ metadata: { name: 'worker-1' }, status: { allocatable: { pods: '2k' } } }],
      [
        { spec: { nodeName: 'worker-1' }, status: { phase: 'Running' } },
        { spec: { nodeName: 'worker-1' }, status: { phase: 'Pending' } },
      ]
    );
    expect(pods.nodes[0]?.allocatable).toBe(2000);
    const lines = nodeLines(['worker-1'], { pods });
    expect(lines[0].pods?.text).toBe('2/2000');
  });
  it('computes the pod IP capacity of IPv4 ranges only', () => {
    expect(ipv4Capacity('198.51.100.0/24')).toBe(253);
    expect(ipv4Capacity('20.1.0.0/16')).toBe(65533);
    expect(ipv4Capacity('198.51.100.0/30')).toBe(1);
    expect(ipv4Capacity('198.51.100.0/31')).toBe(0);
    expect(ipv4Capacity('fd00::/64')).toBeUndefined();
    expect(nodeIpCapacity({ spec: { podCIDR: '203.0.113.0/25' } })).toBe(125);
    expect(nodeIpCapacity({ spec: { podCIDRs: ['fd00::/64'] } })).toBeUndefined();
    expect(nodeIpCapacity({})).toBeUndefined();
  });
});

describe('gpu', () => {
  const node = { metadata: { name: 'gpu-1' }, status: { allocatable: { 'nvidia.com/gpu': '2' } } };
  const pod = (name: string, node: string | undefined, gpus: string, phase = 'Running') => ({
    metadata: { name, namespace: 'work' },
    spec: {
      ...(node ? { nodeName: node } : {}),
      containers: [{ resources: { limits: { 'nvidia.com/gpu': gpus } } }],
    },
    status: { phase },
  });
  it('counts held GPUs, holders and the queue', () => {
    expect(gpuQuantity('1')).toBe(1);
    expect(gpuQuantity('+2')).toBe(2);
    expect(gpuQuantity('1k')).toBe(1000);
    expect(gpuQuantity(-1)).toBe(0);
    expect(gpuQuantity(Number.NaN)).toBe(0);
    expect(gpuQuantity(Number.POSITIVE_INFINITY)).toBe(0);
    expect(gpuQuantity('abc')).toBe(0);
    expect(podGpus(pod('a', 'gpu-1', '2'))).toBe(2);
    const m = gpuModel(
      [node, { metadata: { name: 'cpu-1' }, status: { allocatable: { cpu: '8' } } }],
      [
        pod('a', 'gpu-1', '1'),
        pod('b', undefined, '1', 'Pending'),
        pod('c', 'gpu-1', '1', 'Succeeded'),
      ]
    );
    expect(m.nodes).toHaveLength(1);
    expect(m).toMatchObject({ total: 2, held: 1, queued: 1 });
    expect(m.nodes[0].holders).toEqual([{ pod: 'a', namespace: 'work', count: 1 }]);
    expect(gpuQueueTrack(m, '#fff')).toEqual({ fraction: 0.5, colour: '#fff', label: '1 pod waits for a GPU' });
  });
  it('gives no queue track without a queue, and a full one when the queue is larger than the GPUs', () => {
    const base = { nodes: [], total: 2, held: 0 };
    expect(gpuQueueTrack({ ...base, queued: 0 }, '#fff')).toBeUndefined();
    expect(gpuQueueTrack({ ...base, queued: 5 }, '#fff')?.fraction).toBe(1);
    expect(gpuQueueTrack({ ...base, total: 0, queued: 1 }, '#fff')?.fraction).toBe(1);
  });
});

describe('node lines', () => {
  it('shows missing data as undefined, not 0, and marks an IO stall', () => {
    const lines = nodeLines(['worker-1', 'worker-2'], {
      pods: podsModel(
        [{ metadata: { name: 'worker-1' }, status: { allocatable: { pods: '110' } } }],
        []
      ),
      temps: new Map([['worker-1', 57.2]]),
      stall: new Map([
        ['worker-1', 11],
        ['worker-2', 2],
      ]),
    });
    expect(lines[0].stalled).toBe(true);
    expect(lines[1].stalled).toBe(false);
    expect(lines[0].temp?.text).toBe('57 °C');
    expect(lines[0].pods?.text).toBe('0/110');
    expect(lines[1].temp).toBeUndefined();
    expect(lines[1].cpu).toBeUndefined();
    expect(lines[1].disk).toBeUndefined();
    expect(lines[1].sub).toBe('No data');
  });
  it('gives the read and write lines a label and a value, not only a bar', () => {
    const lines = nodeLines(['worker-1'], {
      storage: {
        nodes: new Map([
          ['worker-1', { total: 100e9, used: 40e9, kubernetesUsed: 30e9, systemUsed: 10e9 }],
        ]),
        total: 100e9,
        used: 40e9,
      },
      read: new Map([['worker-1', 412e6]]),
      write: new Map([['worker-1', 1.2e9]]),
    });
    const extra = lines[0].disk?.extra ?? [];
    expect(extra.map(e => e.label)).toEqual(['R', 'W']);
    expect(extra[0].text).toBe('412M');
    expect(extra[1].text).toBe('1.2G');
    expect(extra[1].value).toBe(extra[1].total);
  });
  it('orders nodes by name in natural order', () => {
    const d = (names: string[]) => ({
      capacity: 1,
      categories: [],
      nodes: names.map(n => ({ key: `node:${n}`, label: n, capacity: 1, used: 0, categories: [] })),
    });
    expect(bandOrder([d(['n10', 'n2']), d(['n1'])]).map(o => o.label)).toEqual(['n1', 'n2', 'n10']);
  });
  it('reads instant query samples', () => {
    expect(
      samplesOf([
        { metric: { node: 'a' }, value: [1, '2.5'] },
        { metric: {}, value: [1, 'x'] },
      ])
    ).toEqual([
      { metric: { node: 'a' }, value: 2.5 },
      { metric: {}, value: undefined },
    ]);
    expect(samplesOf(undefined)).toEqual([]);
  });
});
