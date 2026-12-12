#!/usr/bin/env node
/*
 * Moves the Overview tab of an operations dashboard to the compact 12 by 23 kiosk layout.
 *
 *   node operations-overview-t.mjs <input.json> [output.json]
 *
 * The input is the dashboard spec (the `dashboard.json` key of the ConfigMap), or the whole
 * ConfigMap. The output has the same shape. With no output path the result goes to stdout.
 * Only the widgets of the `overview` tab change. Every other tab stays byte for byte.
 * The script is idempotent: a second run on its own output changes nothing.
 * It fails with a message and a non-zero exit code when the Overview tab does not hold exactly
 * the 7 expected widgets (or the 8 of the new layout).
 */
import { readFileSync, writeFileSync } from 'node:fs';

const TAB = 'overview';

/** The approved layout: id, x, y, w, h. */
export const LAYOUT = {
  'w-1': [0, 0, 12, 8],
  'w-hoard': [0, 8, 1, 15],
  'w-rp': [1, 8, 3, 15],
  'w-work': [4, 8, 3, 15],
  'w-ais': [7, 8, 2, 10],
  'w-tail': [7, 18, 2, 5],
  'w-3': [9, 8, 3, 8],
  'w-issues': [9, 16, 3, 7],
};
const BEFORE = ['w-1', 'w-3', 'w-issues', 'w-rp', 'w-hoard', 'w-tail', 'w-ais'];
const TYPES = {
  'w-1': 'agent.usage-pair',
  'w-3': 'uptime.targets',
  'w-issues': 'agent.issues',
  'w-rp': 'runners.overview',
  'w-hoard': 'hoarddb.engines',
  'w-tail': 'network.flow',
  'w-ais': 'ais.limits',
};
const WORK = {
  id: 'w-work',
  type: 'work.inflight',
  title: 'Work in flight',
  config: { source: 'agent' },
  x: 4,
  y: 8,
  w: 3,
  h: 15,
};

const fail = msg => {
  throw new Error(`operations-overview-t: ${msg}`);
};

/** Config flags that each widget gets. */
const FLAGS = {
  'w-1': { layout: 'band', rings: ['cpu', 'memory', 'storage', 'gpu'] },
  'w-hoard': { layout: 'vertical' },
  'w-ais': { compact: true },
  'w-tail': { fit: true },
};

function transformWidgets(widgets) {
  const ids = widgets.map(w => w.id);
  const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dup.length) fail(`duplicate widget ids: ${dup.join(', ')}`);
  const expected = [...BEFORE];
  const done = ids.includes('w-work');
  if (done) expected.push('w-work');
  const missing = expected.filter(id => !ids.includes(id));
  const extra = ids.filter(id => !expected.includes(id));
  if (missing.length || extra.length)
    fail(
      `the ${TAB} tab does not hold the expected widgets. Missing: [${missing}]. Unexpected: [${extra}]`
    );
  for (const w of widgets) {
    if (w.id !== 'w-work' && w.type !== TYPES[w.id])
      fail(`widget ${w.id} has type ${w.type}, expected ${TYPES[w.id]}`);
  }
  const out = widgets.map(w => {
    const [x, y, ww, h] = LAYOUT[w.id];
    const next = { ...w, config: { ...(w.config ?? {}), ...(FLAGS[w.id] ?? {}) }, x, y, w: ww, h };
    return next;
  });
  if (!done) out.push({ ...WORK, config: { ...WORK.config } });
  else {
    const i = out.findIndex(w => w.id === 'w-work');
    out[i] = { ...out[i], x: WORK.x, y: WORK.y, w: WORK.w, h: WORK.h };
  }
  return out;
}

/** Checks that the layout fills the 12 by 23 grid exactly, with no overlap. */
export function checkGrid(widgets, cols = 12, rows = 23) {
  const seen = Array.from({ length: rows }, () => Array(cols).fill(''));
  for (const w of widgets) {
    for (let y = w.y; y < w.y + w.h; y++)
      for (let x = w.x; x < w.x + w.w; x++) {
        if (y >= rows || x >= cols) fail(`${w.id} leaves the grid`);
        if (seen[y][x]) fail(`${w.id} overlaps ${seen[y][x]} at ${x},${y}`);
        seen[y][x] = w.id;
      }
  }
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) if (!seen[y][x]) fail(`empty cell at ${x},${y}`);
}

export function transformSpec(spec) {
  const tab = (spec.tabs ?? []).find(t => t.id === TAB);
  if (!tab) fail(`no tab with id "${TAB}"`);
  const sections = tab.sections ?? [];
  if (sections.length !== 1) fail(`the ${TAB} tab must hold exactly one section`);
  const widgets = transformWidgets(sections[0].widgets ?? []);
  checkGrid(widgets);
  return {
    ...spec,
    tabs: spec.tabs.map(t =>
      t.id !== TAB ? t : { ...t, sections: [{ ...sections[0], widgets }] }
    ),
  };
}

/** JSON in the style of Python `json.dumps` (", " and ": "), which the live file uses. */
function pyDumps(v) {
  if (Array.isArray(v)) return `[${v.map(pyDumps).join(', ')}]`;
  if (v && typeof v === 'object')
    return `{${Object.entries(v)
      .map(([k, x]) => `${JSON.stringify(k)}: ${pyDumps(x)}`)
      .join(', ')}}`;
  return JSON.stringify(v);
}

/** Runs on the text of a file. Keeps the style (indented or one line) of the input. */
export function transformText(text) {
  const doc = JSON.parse(text);
  const wrapped =
    doc && typeof doc.data === 'object' && typeof doc.data['dashboard.json'] === 'string';
  const specText = wrapped ? doc.data['dashboard.json'] : text;
  const spec = wrapped ? JSON.parse(specText) : doc;
  const next = transformSpec(spec);
  const dump = (v, like) => (like.includes('\n') ? JSON.stringify(v, null, 2) : pyDumps(v));
  if (!wrapped) return dump(next, text) + (text.endsWith('\n') ? '\n' : '');
  const out = { ...doc, data: { ...doc.data, 'dashboard.json': dump(next, specText) } };
  return JSON.stringify(out, null, 2) + (text.endsWith('\n') ? '\n' : '');
}

if (/operations-overview-t\.mjs$/.test(process.argv[1] ?? '')) {
  const [input, output] = process.argv.slice(2);
  if (!input) {
    console.error('usage: node operations-overview-t.mjs <input.json> [output.json]');
    process.exit(2);
  }
  try {
    const result = transformText(readFileSync(input, 'utf8'));
    if (output) writeFileSync(output, result);
    else process.stdout.write(result);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
