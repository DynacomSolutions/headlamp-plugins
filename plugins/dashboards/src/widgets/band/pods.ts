/*
 * The pod figures of the band: pods against the pod limit of each node, Pending pods with and
 * without a node, and the pod IP capacity from the IPv4 pod CIDRs. Pure functions, no React.
 */

export interface RawNode {
  metadata?: { name?: string };
  spec?: { podCIDR?: string; podCIDRs?: string[] };
  status?: { allocatable?: Record<string, string> };
}

export interface RawPod {
  spec?: { nodeName?: string; hostNetwork?: boolean };
  status?: { phase?: string };
}

/**
 * The usable addresses of an IPv4 CIDR for host-local IPAM: the network, the gateway and the
 * broadcast address are not for pods, so `2^(32-prefix) - 3`. An IPv6 range is no limit and gives
 * undefined.
 */
export function ipv4Capacity(cidr: string): number | undefined {
  const m = /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/.exec(cidr.trim());
  if (!m) return undefined;
  const prefix = Number(m[2]);
  if (prefix > 32) return undefined;
  return Math.max(0, 2 ** (32 - prefix) - 3);
}

/** The pod IP capacity of a node: the sum over its IPv4 ranges, or undefined with none. */
export function nodeIpCapacity(node: RawNode): number | undefined {
  const cidrs = node.spec?.podCIDRs?.length
    ? node.spec.podCIDRs
    : node.spec?.podCIDR
    ? [node.spec.podCIDR]
    : [];
  const caps = cidrs.map(ipv4Capacity).filter((c): c is number => c !== undefined);
  return caps.length > 0 ? caps.reduce((a, b) => a + b, 0) : undefined;
}

export interface NodePods {
  node: string;
  /** The pod limit of the node, or undefined when the node reports none. */
  allocatable?: number;
  running: number;
  /** Pending pods that have a node. */
  pending: number;
  other: number;
  /** The IPv4 capacity, or undefined when the node has no IPv4 range. */
  ipCapacity?: number;
  /** Pods with their own IP: not host network. */
  ipUsed: number;
}

export interface PodsModel {
  nodes: NodePods[];
  /** Pending pods that no node holds yet. They never count against a node. */
  unassignedPending: number;
}

const DECIMAL_EXPONENTS: Record<string, number> = {
  k: 3,
  M: 6,
  G: 9,
  T: 12,
  P: 15,
  E: 18,
};

const BINARY_MULTIPLIERS: Record<string, number> = {
  Ki: 1024,
  Mi: 1024 ** 2,
  Gi: 1024 ** 3,
  Ti: 1024 ** 4,
  Pi: 1024 ** 5,
  Ei: 1024 ** 6,
};

/**
 * Parse a Kubernetes resource Quantity string for whole pod counts.
 * Supports plain non-negative integers, decimals (including `.5k` and `2.k`),
 * optional leading `+`, scientific notation, decimal SI suffixes (k..E),
 * and binary suffixes (Ki..Ei). Rejects combined exponent + suffix forms,
 * negative, non-finite, unknown-suffix, or non-string values.
 */
export function podQuantity(raw: unknown): number | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  const m = /^\+?(\d+(?:\.\d*)?|\.\d+)(?:([eE][+-]?\d+)|(Ki|Mi|Gi|Ti|Pi|Ei)|([kMGTPE]))?$/.exec(
    trimmed
  );
  if (!m) return undefined;
  let value: number;
  if (m[2]) {
    value = Number(`${m[1]}${m[2]}`);
  } else if (m[3]) {
    value = Number(m[1]) * BINARY_MULTIPLIERS[m[3]];
  } else if (m[4]) {
    value = Number(`${m[1]}e${DECIMAL_EXPONENTS[m[4]]}`);
  } else {
    value = Number(m[1]);
  }
  if (!Number.isFinite(value) || value < 0) return undefined;
  return Math.floor(value);
}

export function podsModel(nodes: RawNode[], pods: RawPod[]): PodsModel {
  const rows = new Map<string, NodePods>();
  for (const n of nodes) {
    const node = n.metadata?.name;
    if (!node) continue;
    rows.set(node, {
      node,
      allocatable: podQuantity(n.status?.allocatable?.pods),
      running: 0,
      pending: 0,
      other: 0,
      ipCapacity: nodeIpCapacity(n),
      ipUsed: 0,
    });
  }
  let unassignedPending = 0;
  for (const p of pods) {
    const phase = p.status?.phase;
    if (phase === 'Succeeded' || phase === 'Failed') continue;
    const name = p.spec?.nodeName;
    if (!name) {
      if (phase === 'Pending' || phase === undefined) unassignedPending += 1;
      continue;
    }
    const row = rows.get(name);
    if (!row) continue;
    if (phase === 'Running') row.running += 1;
    else if (phase === 'Pending') row.pending += 1;
    else row.other += 1;
    if (!p.spec?.hostNetwork) row.ipUsed += 1;
  }
  return {
    nodes: [...rows.values()].sort((a, b) => a.node.localeCompare(b.node)),
    unassignedPending,
  };
}

export const podsUsed = (n: NodePods): number => n.running + n.pending + n.other;
