/*
 * The storage figures of the band: distinct filesystems per node, the Kubernetes or system owner of
 * each, and the disk throughput. Pure functions, no React.
 *
 * One device can be mounted at several places (a bind mount), so a filesystem counts once for each
 * node and device. All volumes of one APFS container report the whole container, so they count once
 * as `/dev/diskN`. A container with only read-only volumes (a mounted disk image) is left out.
 */
import type { SunburstCategory, SunburstData, SunburstNode } from '../sunburst/geometry';

/** Pseudo filesystems and network mounts. They are not storage that a node owns. */
export const EXCLUDED_FSTYPES =
  'tmpfs|overlay|squashfs|nsfs|ramfs|devtmpfs|autofs|fuse.*|nfs.*|cifs';
/** Block devices that stack on others or hold no data. Counting them gives double figures. */
export const EXCLUDED_IO_DEVICES = 'loop.*|ram.*|zram.*|dm-.*|md.*|zd.*|sr.*|nbd.*';
/** The IO stall share (percent of the time) from which a node gets a mark. */
export const STALL_MARK_PERCENT = 10;

const EXCLUDED_FSTYPE_RE = new RegExp(`^(${EXCLUDED_FSTYPES})$`);
const EXCLUDED_IO_RE = new RegExp(`^(${EXCLUDED_IO_DEVICES})$`);
/** A mount path that holds the data of Kubernetes: kubelet, Rancher and local-path volumes. */
const KUBERNETES_MOUNT_RE = /(^|\/)(kubelet|rancher|local-path[-a-z]*)(\/|$)/;

export const isCountableFstype = (fstype: string): boolean => !EXCLUDED_FSTYPE_RE.test(fstype);
export const isCountedIoDevice = (device: string): boolean => !EXCLUDED_IO_RE.test(device);

/** One instant-query sample: its labels and its value. */
export interface Sample {
  metric: Record<string, string>;
  value: number | undefined;
}

export interface FsSample {
  node: string;
  device: string;
  mountpoint: string;
  fstype: string;
  size: number;
  avail: number;
  readOnly: boolean;
}

const mountKey = (m: Record<string, string>): string =>
  `${m.node}\u0000${m.device}\u0000${m.mountpoint}`;

/** Joins the size, available-space and read-only series into one sample for each mount. */
export function mergeFilesystems(
  sizes: Sample[],
  avails: Sample[],
  readOnly: Sample[] = []
): FsSample[] {
  const by = new Map<string, FsSample>();
  for (const s of sizes) {
    const { node, device, mountpoint, fstype } = s.metric;
    if (!node || !device || !mountpoint || !isCountableFstype(fstype ?? '')) continue;
    if (s.value === undefined || !Number.isFinite(s.value) || s.value <= 0) continue;
    by.set(mountKey(s.metric), {
      node,
      device,
      mountpoint,
      fstype: fstype ?? '',
      size: s.value,
      avail: 0,
      readOnly: false,
    });
  }
  for (const s of avails) {
    const e = by.get(mountKey(s.metric));
    if (e && s.value !== undefined && Number.isFinite(s.value)) e.avail = Math.max(0, s.value);
  }
  for (const s of readOnly) {
    const e = by.get(mountKey(s.metric));
    if (e) e.readOnly = s.value === 1;
  }
  return [...by.values()];
}

export interface DistinctFs {
  node: string;
  /** The device, or the APFS container (`/dev/diskN`). */
  device: string;
  /** The main mount point: the shortest one. */
  mountpoint: string;
  size: number;
  used: number;
  /** True for a filesystem that holds Kubernetes data. */
  kubernetes: boolean;
}

/** The APFS container of a volume device: `/dev/disk3s1s1` gives `/dev/disk3`. */
export const apfsContainer = (device: string): string =>
  device.match(/^(\/dev\/disk\d+)s\d+/)?.[1] ?? device;

/** The distinct filesystems of every node (see the head of this file for the rules). */
export function distinctFilesystems(samples: FsSample[]): DistinctFs[] {
  const groups = new Map<
    string,
    {
      node: string;
      device: string;
      mounts: string[];
      size: number;
      avail: number;
      allReadOnly: boolean;
      apfs: boolean;
    }
  >();
  for (const s of samples) {
    if (!isCountableFstype(s.fstype) || !(s.size > 0)) continue;
    const apfs = s.fstype === 'apfs';
    const device = apfs ? apfsContainer(s.device) : s.device;
    const key = `${s.node}\u0000${device}`;
    const g = groups.get(key);
    if (!g) {
      groups.set(key, {
        node: s.node,
        device,
        mounts: [s.mountpoint],
        size: s.size,
        avail: s.avail,
        allReadOnly: s.readOnly,
        apfs,
      });
    } else {
      g.mounts.push(s.mountpoint);
      g.size = Math.max(g.size, s.size);
      g.avail = Math.max(g.avail, s.avail);
      g.allReadOnly = g.allReadOnly && s.readOnly;
    }
  }
  const out: DistinctFs[] = [];
  for (const g of groups.values()) {
    if (g.apfs && g.allReadOnly) continue;
    const mounts = [...g.mounts].sort((a, b) => a.length - b.length || a.localeCompare(b));
    out.push({
      node: g.node,
      device: g.device,
      mountpoint: mounts[0],
      size: g.size,
      used: Math.max(0, g.size - g.avail),
      kubernetes: mounts.some(m => KUBERNETES_MOUNT_RE.test(m)),
    });
  }
  return out.sort(
    (a, b) => a.node.localeCompare(b.node) || a.mountpoint.localeCompare(b.mountpoint)
  );
}

export interface NodeStorage {
  total: number;
  used: number;
  kubernetesUsed: number;
  systemUsed: number;
}

export interface StorageModel {
  nodes: Map<string, NodeStorage>;
  total: number;
  used: number;
}

export function storageModel(fs: DistinctFs[]): StorageModel {
  const nodes = new Map<string, NodeStorage>();
  for (const f of fs) {
    const n = nodes.get(f.node) ?? { total: 0, used: 0, kubernetesUsed: 0, systemUsed: 0 };
    n.total += f.size;
    n.used += f.used;
    if (f.kubernetes) n.kubernetesUsed += f.used;
    else n.systemUsed += f.used;
    nodes.set(f.node, n);
  }
  let total = 0;
  let used = 0;
  for (const n of nodes.values()) {
    total += n.total;
    used += n.used;
  }
  return { nodes, total, used };
}

/** The category keys of the rings. They match the keys of the CPU and memory rings of the agent. */
export const KUBERNETES_KEY = 'k8s';
export const SYSTEM_KEY = 'system';

/** The node-first sunburst of the storage: nodes inside, owner outside, one child per filesystem. */
export function storageSunburst(fs: DistinctFs[], nodeKey: (name: string) => string): SunburstData {
  const byNode = new Map<string, DistinctFs[]>();
  for (const f of fs) byNode.set(f.node, [...(byNode.get(f.node) ?? []), f]);
  const nodes: SunburstNode[] = [...byNode].map(([name, list]) => {
    const category = (key: string, label: string, kubernetes: boolean): SunburstCategory => {
      const own = list.filter(f => f.kubernetes === kubernetes && f.used > 0);
      return {
        key,
        label,
        value: own.reduce((s, f) => s + f.used, 0),
        children: own.map(f => ({
          key: `${name}:${f.device}`,
          label: f.mountpoint,
          value: f.used,
        })),
      };
    };
    return {
      key: nodeKey(name),
      label: name,
      capacity: list.reduce((s, f) => s + f.size, 0),
      used: list.reduce((s, f) => s + f.used, 0),
      categories: [
        category(KUBERNETES_KEY, 'Kubernetes', true),
        category(SYSTEM_KEY, 'System', false),
      ].filter(c => c.value > 0),
    };
  });
  const capacity = nodes.reduce((s, n) => s + n.capacity, 0);
  const merged = new Map<string, SunburstCategory>();
  for (const n of nodes)
    for (const c of n.categories) {
      const m = merged.get(c.key) ?? { key: c.key, label: c.label, value: 0 };
      m.value += c.value;
      merged.set(c.key, m);
    }
  return { capacity, categories: [...merged.values()], nodes };
}

/** Sums the rate of each node over its counted devices. A node with no sample has no figure. */
export function sumByNode(samples: Sample[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of samples) {
    const node = s.metric.node;
    if (!node || s.value === undefined || !Number.isFinite(s.value) || s.value < 0) continue;
    if (s.metric.device !== undefined && !isCountedIoDevice(s.metric.device)) continue;
    out.set(node, (out.get(node) ?? 0) + s.value);
  }
  return out;
}

export const sumRates = (m: Map<string, number> | undefined): number | undefined =>
  m && m.size > 0 ? [...m.values()].reduce((a, b) => a + b, 0) : undefined;

const UNITS = ['B', 'kB', 'MB', 'GB', 'TB', 'PB'];
/** A decimal (SI) size, for example `7.94 TB`. */
export function formatSi(value: number): string {
  if (!Number.isFinite(value) || value < 0) return 'No data';
  let n = value;
  let i = 0;
  while (n >= 1000 && i < UNITS.length - 1) {
    n /= 1000;
    i++;
  }
  return `${n.toFixed(i === 0 || n >= 100 ? 0 : n >= 10 ? 1 : 2)} ${UNITS[i]}`;
}

/** A rate in SI units, for example `12.4 MB/s`. A missing rate is `No data`, never 0. */
/** A short rate for a narrow cell, for example "405M" or "2.4G". The tooltip has the full rate. */
export function formatRateShort(v: number | undefined): string {
  if (v === undefined || !Number.isFinite(v) || v < 0) return 'No data';
  const full = formatSi(v).replace(/ ?B$/, '');
  const [num, unit = ''] = full.split(' ');
  const n = Number(num);
  return `${n >= 10 ? Math.round(n) : n.toFixed(1).replace(/\.0$/, '')}${unit}`;
}

export const formatRate = (v: number | undefined): string =>
  v === undefined ? 'No data' : `${formatSi(v)}/s`;
