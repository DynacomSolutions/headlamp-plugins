/*
 * The GPU figures of the band: GPUs held against GPUs on each node, the pods that hold them and the
 * pods that wait for one. The same rules as the GPU Queue plugin (a pod counts the larger of its
 * requests and limits, init containers count by their largest). Pure functions, no React.
 */
import type { SunburstData, SunburstNode } from '../sunburst/geometry';
import { podQuantity } from './pods';

export const GPU_RESOURCES = ['nvidia.com/gpu', 'amd.com/gpu'] as const;

interface Container {
  resources?: { requests?: Record<string, unknown>; limits?: Record<string, unknown> };
}
export interface GpuPod {
  metadata?: { name?: string; namespace?: string };
  spec?: { nodeName?: string; containers?: Container[]; initContainers?: Container[] };
  status?: { phase?: string };
}
export interface GpuNode {
  metadata?: { name?: string };
  status?: { allocatable?: Record<string, unknown> };
}

/** A whole, non-negative GPU quantity. Anything else is 0. */
export function gpuQuantity(value: unknown): number {
  const n = typeof value === 'number' ? value : podQuantity(value);
  return n !== undefined && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** The GPUs that a pod asks for: its containers together, or its largest init container. */
export function podGpus(pod: GpuPod): number {
  const of = (c: Container, r: string): number =>
    Math.max(gpuQuantity(c.resources?.requests?.[r]), gpuQuantity(c.resources?.limits?.[r]));
  let total = 0;
  for (const r of GPU_RESOURCES) {
    const steady = (pod.spec?.containers ?? []).reduce((s, c) => s + of(c, r), 0);
    const init = (pod.spec?.initContainers ?? []).reduce((m, c) => Math.max(m, of(c, r)), 0);
    total += Math.max(steady, init);
  }
  return total;
}

export interface GpuHolder {
  pod: string;
  namespace: string;
  count: number;
}
export interface NodeGpus {
  node: string;
  total: number;
  held: number;
  holders: GpuHolder[];
}
export interface GpuModel {
  nodes: NodeGpus[];
  total: number;
  held: number;
  /** Pods that want a GPU and have no node yet. */
  queued: number;
}

export function gpuModel(nodes: GpuNode[], pods: GpuPod[]): GpuModel {
  const rows = new Map<string, NodeGpus>();
  for (const n of nodes) {
    const node = n.metadata?.name;
    if (!node) continue;
    const total = GPU_RESOURCES.reduce((s, r) => s + gpuQuantity(n.status?.allocatable?.[r]), 0);
    if (total > 0) rows.set(node, { node, total, held: 0, holders: [] });
  }
  let queued = 0;
  for (const p of pods) {
    const phase = p.status?.phase;
    if (phase === 'Succeeded' || phase === 'Failed') continue;
    const count = podGpus(p);
    if (count <= 0) continue;
    const name = p.spec?.nodeName;
    if (!name) {
      if (phase === 'Pending' || phase === undefined) queued += 1;
      continue;
    }
    const row = rows.get(name);
    if (!row) continue;
    row.held += count;
    row.holders.push({
      pod: p.metadata?.name ?? '',
      namespace: p.metadata?.namespace ?? '',
      count,
    });
  }
  const list = [...rows.values()].sort((a, b) => a.node.localeCompare(b.node));
  return {
    nodes: list,
    total: list.reduce((s, n) => s + n.total, 0),
    held: list.reduce((s, n) => s + n.held, 0),
    queued,
  };
}

/** The node-first sunburst of the GPUs: one arc for each node, one for each holder pod. */
export function gpuSunburst(model: GpuModel, nodeKey: (name: string) => string): SunburstData {
  const nodes: SunburstNode[] = model.nodes.map(n => ({
    key: nodeKey(n.node),
    label: n.node,
    capacity: n.total,
    used: n.held,
    categories: n.holders.map(h => ({
      // The `~` sorts the holders after the `k8s` and `system` keys, so those keep their colours.
      key: `~${h.namespace}/${h.pod}`,
      label: h.pod,
      value: h.count,
    })),
  }));
  return { capacity: model.total, categories: nodes.flatMap(n => n.categories), nodes };
}

/**
 * The outer queue track of the GPU ring: the pods that wait for a GPU, as a part of all GPUs. One
 * queued pod on a 3-GPU cluster fills a third of the circle. No queue gives no track.
 */
export function gpuQueueTrack(
  model: GpuModel,
  colour: string
): { fraction: number; colour: string; label: string } | undefined {
  if (model.queued <= 0) return undefined;
  const fraction = model.total > 0 ? Math.min(1, model.queued / model.total) : 1;
  const label = `${model.queued} ${model.queued === 1 ? 'pod waits' : 'pods wait'} for a GPU`;
  return { fraction, colour, label };
}
