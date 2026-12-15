/*
 * The node list of the band: for each node, its name, a short sub line and one thin line for each of
 * CPU, memory, disk, pods and temperature. A figure that has no data is `undefined`, so the view
 * shows "No data" and never a false 0. Pure functions, no React.
 */
import type { PanelRing } from '../panels/model';
import { ringFormat } from '../panels/PanelView';
import type { SunburstData } from '../sunburst/geometry';
import { NodePods, PodsModel, podsUsed } from './pods';
import { formatRate, formatRateShort, formatSi, STALL_MARK_PERCENT, StorageModel } from './storage';

export type SegKind = 'ring' | 'k8s' | 'system' | 'running' | 'pending' | 'other' | 'temp';

export interface Seg {
  kind: SegKind;
  /** The category key of a ring segment, for its colour. */
  key?: string;
  value: number;
}

export interface ExtraLine {
  kind: 'ip' | 'read' | 'write';
  /** The short name shown before the value, for example "R" or "IP". */
  label: string;
  /** The value text shown next to the label, for example "412 MB/s" or "113/253". */
  text: string;
  value: number;
  total: number;
}

export interface Line {
  /** The value text, right aligned. */
  text: string;
  /** The full text for the tooltip and the screen reader. */
  title: string;
  /** What a full line stands for. */
  total: number;
  segs: Seg[];
  /** Thin lines under the main one (pod IPs, or read and write). */
  extra?: ExtraLine[];
}

export interface NodeLines {
  name: string;
  sub: string;
  /** True when the IO stall of the node is at the mark level or above. */
  stalled: boolean;
  cpu?: Line;
  memory?: Line;
  disk?: Line;
  pods?: Line;
  temp?: Line;
}

export interface LineInputs {
  cpu?: PanelRing;
  memory?: PanelRing;
  storage?: StorageModel;
  pods?: PodsModel;
  temps?: Map<string, number>;
  read?: Map<string, number>;
  write?: Map<string, number>;
  stall?: Map<string, number>;
}

const pct = (used: number, total: number): string =>
  total > 0 ? `${Math.round((used / total) * 100)}%` : 'No data';

function ringLine(ring: PanelRing | undefined, name: string): Line | undefined {
  const n = ring?.nodes?.find(x => x.label === name);
  if (!ring || !n || !(n.capacity > 0)) return undefined;
  const f = ringFormat(ring);
  return {
    text: pct(n.used, n.capacity),
    title: `${ring.label} on ${name}: ${f(n.used)} of ${f(n.capacity)}`,
    total: Math.max(n.capacity, n.used),
    segs: n.segments
      .filter(s => s.value > 0)
      .map(s => ({ kind: 'ring' as const, key: s.key, value: s.value })),
  };
}

function podsLine(n: NodePods | undefined): Line | undefined {
  if (!n || !n.allocatable) return undefined;
  const used = podsUsed(n);
  const ip = n.ipCapacity !== undefined ? `, pod IPs ${n.ipUsed} of ${n.ipCapacity}` : '';
  const segs: Seg[] = [
    { kind: 'running', value: n.running },
    { kind: 'other', value: n.other },
    { kind: 'pending', value: n.pending },
  ];
  return {
    text: `${used}/${n.allocatable}`,
    title: `Pods on ${n.node}: ${used} of ${n.allocatable}, ${n.pending} pending${ip}`,
    total: Math.max(n.allocatable, used),
    segs: segs.filter(s => s.value > 0),
    extra:
      n.ipCapacity !== undefined && n.ipCapacity > 0
        ? [
            {
              kind: 'ip',
              label: 'IP',
              text: `${n.ipUsed}/${n.ipCapacity}`,
              value: n.ipUsed,
              total: n.ipCapacity,
            },
          ]
        : undefined,
  };
}

/** The lines of every node, in the order of `names`. */
export function nodeLines(names: string[], input: LineInputs): NodeLines[] {
  const maxIo = Math.max(1, ...(input.read?.values() ?? []), ...(input.write?.values() ?? []));
  const memFmt = input.memory ? ringFormat(input.memory) : undefined;
  return names.map(name => {
    const cpuNode = input.cpu?.nodes?.find(n => n.label === name);
    const memNode = input.memory?.nodes?.find(n => n.label === name);
    const sub = [
      cpuNode ? `${Math.round(cpuNode.capacity)} cores` : undefined,
      memNode && memFmt ? memFmt(memNode.capacity) : undefined,
    ]
      .filter(Boolean)
      .join(' · ');
    const disk = input.storage?.nodes.get(name);
    const read = input.read?.get(name);
    const write = input.write?.get(name);
    const temp = input.temps?.get(name);
    const stall = input.stall?.get(name);
    const diskSegs: Seg[] = disk
      ? [
          { kind: 'k8s', value: disk.kubernetesUsed },
          { kind: 'system', value: disk.systemUsed },
        ]
      : [];
    const diskExtra: ExtraLine[] = [];
    if (read !== undefined)
      diskExtra.push({
        kind: 'read',
        label: 'R',
        text: formatRateShort(read),
        value: read,
        total: maxIo,
      });
    if (write !== undefined)
      diskExtra.push({
        kind: 'write',
        label: 'W',
        text: formatRateShort(write),
        value: write,
        total: maxIo,
      });
    return {
      name,
      sub: sub || 'No data',
      stalled: stall !== undefined && stall >= STALL_MARK_PERCENT,
      cpu: ringLine(input.cpu, name),
      memory: ringLine(input.memory, name),
      disk:
        disk && disk.total > 0
          ? {
              text: pct(disk.used, disk.total),
              title: `Disk on ${name}: ${formatSi(disk.used)} of ${formatSi(
                disk.total
              )}. Read ${formatRate(read)}, write ${formatRate(write)}${
                stall !== undefined ? `, IO stall ${stall.toFixed(0)}%` : ''
              }`,
              total: disk.total,
              segs: diskSegs.filter(s => s.value > 0),
              extra: diskExtra,
            }
          : undefined,
      pods: podsLine(input.pods?.nodes.find(n => n.node === name)),
      temp:
        temp !== undefined
          ? {
              text: `${Math.round(temp)} °C`,
              title: `Temperature of ${name}: ${temp.toFixed(1)} °C`,
              total: 100,
              segs: [{ kind: 'temp', value: Math.min(100, Math.max(0, temp)) }],
            }
          : undefined,
    };
  });
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** The one node order of the band: every node of every ring, by name in natural order. */
export function bandOrder(datas: SunburstData[]): Array<{ key: string; label: string }> {
  const seen = new Map<string, string>();
  for (const d of datas)
    for (const n of d.nodes ?? []) if (!seen.has(n.label)) seen.set(n.label, n.key);
  return [...seen]
    .map(([label, key]) => ({ key, label }))
    .sort((x, y) => collator.compare(x.label, y.label) || x.key.localeCompare(y.key));
}
