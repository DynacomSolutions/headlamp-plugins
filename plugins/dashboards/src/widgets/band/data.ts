/*
 * The data of the band that the agent panel does not hold: the filesystems, the disk rates, the IO
 * stall and the temperature from the metrics service, and the nodes and pods from the Kubernetes
 * API. Every part loads on its own. A part that fails keeps its last good value and its name goes
 * in `errors`, so the band shows what it has.
 */
import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import React from 'react';
import type { DashboardFilters } from '../../contract';
import { MetricsEndpoint, useMetricsEndpoint } from '../promql/endpoint';
import { runInstant } from '../promql/prom';
import { GpuModel, gpuModel, GpuNode, GpuPod } from './gpu';
import { PodsModel, podsModel, RawNode } from './pods';
import {
  distinctFilesystems,
  DistinctFs,
  EXCLUDED_FSTYPES,
  EXCLUDED_IO_DEVICES,
  mergeFilesystems,
  Sample,
  StorageModel,
  storageModel,
  sumByNode,
} from './storage';

export const BAND_QUERIES = {
  size: `max by (node, device, mountpoint, fstype) (node_filesystem_size_bytes{fstype!~"${EXCLUDED_FSTYPES}"})`,
  avail: `max by (node, device, mountpoint, fstype) (node_filesystem_avail_bytes{fstype!~"${EXCLUDED_FSTYPES}"})`,
  readOnly: `max by (node, device, mountpoint, fstype) (node_filesystem_readonly{fstype!~"${EXCLUDED_FSTYPES}"})`,
  read: `sum by (node) (rate(node_disk_read_bytes_total{device!~"${EXCLUDED_IO_DEVICES}"}[5m]))`,
  write: `sum by (node) (rate(node_disk_written_bytes_total{device!~"${EXCLUDED_IO_DEVICES}"}[5m]))`,
  stall: 'max by (node) (rate(node_pressure_io_stalled_seconds_total[5m])) * 100',
  temp: 'max by (node) (node_hwmon_temp_celsius * on (node, chip) group_left (chip_name) node_hwmon_chip_names{chip_name=~"coretemp|k10temp|zenpower|apple_soc"})',
};

export interface BandData {
  filesystems?: DistinctFs[];
  storage?: StorageModel;
  read?: Map<string, number>;
  write?: Map<string, number>;
  stall?: Map<string, number>;
  temps?: Map<string, number>;
  pods?: PodsModel;
  gpu?: GpuModel;
  /** The names of the parts that failed on the last refresh. */
  errors: string[];
}

/** The samples of an instant query result. A value that is not a number is `undefined`. */
export function samplesOf(result: unknown): Sample[] {
  if (!Array.isArray(result)) return [];
  return result.map(r => {
    const raw = Array.isArray(r?.value) ? r.value[1] : undefined;
    const value = raw === undefined ? undefined : Number(raw);
    return {
      metric: (r?.metric ?? {}) as Record<string, string>,
      value: value !== undefined && Number.isFinite(value) ? value : undefined,
    };
  });
}

const byNode = (samples: Sample[]): Map<string, number> =>
  new Map(
    samples
      .filter(s => s.metric.node && s.value !== undefined)
      .map(s => [s.metric.node, s.value as number])
  );

async function listAll<T>(path: string, signal: AbortSignal, fieldSelector?: string): Promise<T[]> {
  const items: T[] = [];
  const params = new URLSearchParams({ limit: '500' });
  if (fieldSelector) params.set('fieldSelector', fieldSelector);
  do {
    const page = await ApiProxy.request(`${path}?${params}`, { method: 'GET', signal });
    if (!Array.isArray(page?.items)) throw new Error(`Invalid list from ${path}`);
    items.push(...page.items);
    if (!page.metadata?.continue) return items;
    params.set('continue', page.metadata.continue);
  } while (!signal.aborted);
  throw new Error('Request cancelled');
}

/** Loads every part once. A part that fails is left out and named in `errors`. */
export async function loadBandData(
  endpoint: MetricsEndpoint,
  filters: DashboardFilters,
  signal: AbortSignal
): Promise<Partial<BandData> & { errors: string[] }> {
  const errors: string[] = [];
  const now = Date.now();
  const part = async <T>(name: string, job: Promise<T>): Promise<T | undefined> => {
    try {
      return await job;
    } catch {
      errors.push(name);
      return undefined;
    }
  };
  const q = async (expr: string): Promise<Sample[]> =>
    samplesOf((await runInstant(expr, filters, now, { endpoint, signal })).result);
  const [size, avail, readOnly, read, write, stall, temp, nodes, pods] = await Promise.all([
    part('filesystem size', q(BAND_QUERIES.size)),
    part('filesystem space', q(BAND_QUERIES.avail)),
    part('filesystem mounts', q(BAND_QUERIES.readOnly)),
    part('disk read', q(BAND_QUERIES.read)),
    part('disk write', q(BAND_QUERIES.write)),
    part('IO stall', q(BAND_QUERIES.stall)),
    part('temperature', q(BAND_QUERIES.temp)),
    part('nodes', listAll<RawNode & GpuNode>('/api/v1/nodes', signal)),
    part(
      'pods',
      listAll<GpuPod & { spec?: { hostNetwork?: boolean } }>(
        '/api/v1/pods',
        signal,
        'status.phase!=Succeeded,status.phase!=Failed'
      )
    ),
  ]);
  const out: Partial<BandData> & { errors: string[] } = { errors };
  if (size && avail && readOnly) {
    out.filesystems = distinctFilesystems(mergeFilesystems(size, avail, readOnly));
    out.storage = storageModel(out.filesystems);
  }
  if (read) out.read = sumByNode(read);
  if (write) out.write = sumByNode(write);
  if (stall) out.stall = byNode(stall);
  if (temp) out.temps = byNode(temp);
  if (nodes && pods) {
    out.pods = podsModel(nodes, pods);
    out.gpu = gpuModel(nodes, pods);
  }
  errors.sort();
  return out;
}

/**
 * The band data, loaded on mount and again when the refresh signal or the filters change. A part
 * that fails keeps its last value. The load stops on unmount.
 */
export function useBandData(
  enabled: boolean,
  filters: DashboardFilters,
  refreshSignal: number,
  reportRefreshed: (at?: number) => void
): { data: BandData; loading: boolean } {
  const endpoint = useMetricsEndpoint();
  const [data, setData] = React.useState<BandData>({ errors: [] });
  const [loading, setLoading] = React.useState(enabled);
  React.useEffect(() => {
    if (!enabled) return undefined;
    const ctl = new AbortController();
    loadBandData(endpoint, filters, ctl.signal).then(next => {
      if (ctl.signal.aborted) return;
      setData(prev => {
        const merged: BandData = { ...prev, errors: next.errors };
        for (const k of Object.keys(next) as Array<keyof BandData>) {
          if (k !== 'errors') (merged as unknown as Record<string, unknown>)[k] = next[k];
        }
        return merged;
      });
      setLoading(false);
      reportRefreshed();
    });
    return () => ctl.abort();
  }, [enabled, endpoint, filters, refreshSignal, reportRefreshed]);
  return { data, loading };
}
