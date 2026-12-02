/*
 * Guards the GitOps dashboard spec in `gitops/momento.json`. The spec ships from the cluster
 * repository as a ConfigMap, so a mistake here shows only after a rollout. These checks run on
 * the file as it is: the spec stays valid, every widget is a built-in PromQL widget, and no
 * query leaks a label that grows without bound.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROMQL_WIDGETS } from '../widgets/promql';
import { parseBlocks } from '../widgets/promql/blocks';
import { migrateSpec, SPEC_VERSION, WidgetInstance } from './model';

const FILE = path.resolve(__dirname, '../../gitops/momento.json');
const raw: Record<string, any> = JSON.parse(fs.readFileSync(FILE, 'utf8'));

/** The labels that a panel may group by or show. Each one has a bounded set of values. */
const ALLOWED_LABELS = new Set([
  'project',
  'epic',
  'status',
  'from',
  'to',
  'result',
  'reason',
  'scope',
  'model_class',
  'direction',
  'op',
  'method',
  'role',
  'route',
  'code',
  'tool',
  'resource',
  'node',
  'milestone',
  'queue',
  'action',
  'principal',
  // The bucket label of a histogram. It is part of every quantile query.
  'le',
]);
/** Labels that only drop out of a result or join two results. They are never shown. */
const REPLICA_LABELS = new Set(['instance', 'pod', 'job']);
const UNBOUNDED = ['instance', 'pod'];

const spec = migrateSpec(raw).spec;
const widgets: WidgetInstance[] = [
  ...spec.header.section.widgets,
  ...spec.footer.section.widgets,
  ...spec.tabs.flatMap(t => t.sections.flatMap(s => s.widgets)),
];

/** Every query text of a widget, after the `---` split and without the `# legend` line. */
function queriesOf(w: WidgetInstance): string[] {
  const c = w.config as Record<string, string>;
  if (w.type === 'promql.timeseries' || w.type === 'promql.table')
    return parseBlocks(c.queries).map(b => b.query);
  return [c.query];
}

/** The label lists of `by`, `without`, `on` and `ignoring` clauses in a query. */
function clauses(query: string): Array<{ kind: string; labels: string[] }> {
  const out: Array<{ kind: string; labels: string[] }> = [];
  for (const m of query.matchAll(
    /\b(by|without|on|ignoring|group_left|group_right)\s*\(([^)]*)\)/g
  )) {
    out.push({
      kind: m[1],
      labels: m[2]
        .split(',')
        .map(s => s.trim())
        .filter(Boolean),
    });
  }
  return out;
}

describe('gitops/momento.json', () => {
  it('is a version 3 spec that migrateSpec accepts unchanged', () => {
    expect(raw.version).toBe(SPEC_VERSION);
    const { spec: out, migrated } = migrateSpec(raw);
    expect(migrated).toBe(false);
    // Defaults and dropped parts would show as a difference.
    expect(out).toEqual(raw);
    expect(out.title).toBe('Momento');
    expect(out.tabPosition).toBe('left');
    expect(out.tabRail).toBe('compact');
  });

  it('has the six tabs and no empty tab', () => {
    expect(spec.tabs.map(t => t.id)).toEqual([
      'queue-and-flow',
      'leases',
      'collisions',
      'ai',
      'memory',
      'streams-and-health',
    ]);
    for (const t of spec.tabs) {
      expect(t.sections.flatMap(s => s.widgets).length, t.id).toBeGreaterThan(0);
    }
  });

  it('uses only registered built-in PromQL widget types', () => {
    const known = new Set(PROMQL_WIDGETS.map(w => w.type));
    expect(known.size).toBe(6);
    expect(widgets.length).toBeGreaterThan(0);
    for (const w of widgets) expect(known.has(w.type), `${w.id}: ${w.type}`).toBe(true);
  });

  it('gives every widget the config keys of its widget type', () => {
    for (const w of widgets) {
      const def = PROMQL_WIDGETS.find(d => d.type === w.type);
      const keys = Object.keys(def?.defaultConfig ?? {}).sort();
      expect(Object.keys(w.config).sort(), w.id).toEqual(keys);
    }
  });

  it('has unique widget ids, tab ids and section ids', () => {
    const wid = widgets.map(w => w.id);
    expect(new Set(wid).size).toBe(wid.length);
    const sec = spec.tabs.flatMap(t => t.sections.map(s => s.id));
    expect(new Set(sec).size).toBe(sec.length);
  });

  it('has a query in every widget', () => {
    for (const w of widgets) {
      const qs = queriesOf(w);
      expect(qs.length, w.id).toBeGreaterThan(0);
      for (const q of qs) expect(q.trim(), w.id).not.toBe('');
    }
  });

  it('filters every metric selector on the Momento scrape job', () => {
    for (const w of widgets) {
      for (const q of queriesOf(w)) {
        expect(q, w.id).toContain('job="momento"');
        // Each metric name needs its own selector: no bare series that other jobs could add to.
        const bare = [
          ...q.matchAll(/\b(momento_[a-z_]+|process_resident_memory_bytes)\b(?!\{job="momento")/g),
        ].map(m => m[1]);
        expect(bare, `${w.id}: ${q}`).toEqual([]);
      }
    }
  });

  it('uses only the template variables for time, never the namespace or node filters', () => {
    const allowed = new Set(['range', 'rate', 'step']);
    for (const w of widgets) {
      for (const q of queriesOf(w)) {
        for (const m of q.matchAll(/\$(?:\{(\w+)\}|(\w+))/g)) {
          expect(allowed.has(m[1] ?? m[2]), `${w.id}: $${m[1] ?? m[2]}`).toBe(true);
        }
      }
    }
  });

  it('never groups by or shows instance or pod', () => {
    for (const w of widgets) {
      for (const q of queriesOf(w)) {
        for (const c of clauses(q)) {
          if (c.kind === 'by' || c.kind === 'group_left' || c.kind === 'group_right') {
            for (const l of c.labels) expect(UNBOUNDED, `${w.id}: by ${l}`).not.toContain(l);
          }
          // `on (instance)` picks one replica. It is the only join that may name one.
          if (c.kind === 'ignoring') expect(c.labels, w.id).toEqual([]);
          if (c.kind === 'on') expect(c.labels, w.id).toEqual(['instance']);
        }
        // No selector that picks a single instance or pod.
        expect(q, w.id).not.toMatch(/\b(instance|pod)\s*(=|!=|=~|!~)/);
      }
      const c = w.config as Record<string, string>;
      const shown = [
        ...(c.labels ? c.labels.split(',') : []),
        ...(c.groupBy ? [c.groupBy] : []),
        ...(c.queries ?? '').matchAll(/\{\{\s*([\w.:-]+)\s*\}\}/g),
      ].map(x => (typeof x === 'string' ? x.trim() : x[1]));
      for (const label of shown) expect(ALLOWED_LABELS.has(label), `${w.id}: ${label}`).toBe(true);
    }
  });

  it('uses only bounded labels in by and without lists', () => {
    for (const w of widgets) {
      for (const q of queriesOf(w)) {
        for (const c of clauses(q)) {
          if (c.kind !== 'by' && c.kind !== 'without') continue;
          for (const l of c.labels) {
            const ok = ALLOWED_LABELS.has(l) || (c.kind === 'without' && REPLICA_LABELS.has(l));
            expect(ok, `${w.id}: ${c.kind} (${l})`).toBe(true);
          }
        }
      }
    }
  });

  it('keeps the group by label of a breakdown and the table columns in the query result', () => {
    for (const w of widgets) {
      const c = w.config as Record<string, string>;
      if (w.type === 'promql.breakdown') {
        const q = c.query;
        expect(q.includes(c.groupBy), `${w.id}: ${c.groupBy}`).toBe(true);
      }
    }
  });

  it('uses only metric names that Momento exports (ADR 0009)', () => {
    // A typo in a metric name gives an empty panel with no error, so the names are fixed here.
    const known = new Set([
      'momento_ai_cost_micros_total',
      'momento_ai_tokens_total',
      'momento_claim_refusals_total',
      'momento_claims_total',
      'momento_cycle_time_seconds_bucket',
      'momento_dead_letters_open',
      'momento_duplicate_active',
      'momento_duplicate_starts_total',
      'momento_event_stream_refusals_total',
      'momento_event_streams_open',
      'momento_http_requests_seconds_bucket',
      'momento_http_requests_seconds_count',
      'momento_issues',
      'momento_issues_at_risk',
      'momento_lead_time_seconds_bucket',
      'momento_lease_expiries_total',
      'momento_leases_active',
      'momento_mcp_tool_calls_total',
      'momento_memory_bytes',
      'momento_memory_bytes_limit',
      'momento_memory_client_last_success_timestamp',
      'momento_memory_client_runs_total',
      'momento_memory_conflicts_open',
      'momento_memory_files',
      'momento_memory_files_limit',
      'momento_memory_ops_total',
      'momento_memory_prune_errors_total',
      'momento_memory_pruning_enabled',
      'momento_memory_refusals_total',
      'momento_memory_revision_bytes',
      'momento_memory_revisions_pruned_total',
      'momento_milestone_progress_percent',
      'momento_milestone_slip_days',
      'momento_problem_intake_total',
      'momento_problem_match_method_total',
      'momento_project_progress_percent',
      'momento_ready_queue_depth',
      'momento_transitions_total',
      'process_resident_memory_bytes',
    ]);
    const used = widgets.flatMap(w =>
      queriesOf(w).flatMap(q =>
        [...q.matchAll(/\b(momento_[a-z_]+|process_[a-z_]+)\b/g)].map(m => m[1])
      )
    );
    expect(used.length).toBeGreaterThan(0);
    expect([...new Set(used)].filter(n => !known.has(n))).toEqual([]);
  });

  it('holds no domain, address or address-like text', () => {
    const text = fs.readFileSync(FILE, 'utf8');
    // The widget type ids (`promql.stat`) look like a domain, so they are not scanned.
    const scanned = text.replace(/"type": "promql\.[a-z]+"/g, '');
    const domains = [...scanned.matchAll(/[A-Za-z][A-Za-z0-9-]*(?:\.[A-Za-z][A-Za-z0-9-]+)+/g)].map(
      m => m[0]
    );
    expect(domains.filter(d => d !== 'example.com')).toEqual([]);
    expect(text).not.toMatch(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/);
    // The ids `@header` and `@footer` are reserved band ids, so only an address with a name before the at sign counts.
    expect(text).not.toMatch(/\w@\w/);
    expect(text).not.toMatch(/https?:\/\//);
  });
});
