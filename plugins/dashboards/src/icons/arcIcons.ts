/*
 * The icon of an arc of a ring, the same as on the Usage dashboard page. The ring data of a panel has
 * keys and labels only, so the icon comes from the key of the arc (the same keys that the Usage tree
 * builds, see plugins/usage/src/nodes/tree.ts):
 *
 *   node                         server
 *   category `k8s`               Kubernetes logo       `system`  cog
 *   category `t3`                robot                  `herdr`   console
 *   category `scope:<unit>`      folder
 *   child `k8s/ns:<name>`        the app of the namespace, else a grid
 *   child `.../pod:<name>`       the app of the pod, else a box
 *   child `.../c:<name>`         the app of the container, else a box
 *   child `<orchestrator>/p:<id>` folder (a project), `/t:<name>` chat, `/control` cog
 *   child `system/cg:<unit>`     the program of the unit, else a cog; `/prog:<name>` the program
 *   child `system/kernel`       penguin
 *   free capacity                no icon
 */
import { AppIcon, GENERIC, iconForContainer, iconForNamespace, iconForProcess } from './appIcons';

/** What names an arc: the same fields as `ArcRef` of the ring, with the label. */
export interface IconArc {
  kind: 'node' | 'category' | 'child' | 'free';
  nodeKey: string;
  categoryKey: string;
  key: string;
  label: string;
}

const mdi = (name: string): AppIcon => ({ kind: 'mdi', name });

/**
 * The name of a systemd unit as a person reads it, for the program table. Copied from
 * `cgroupLabel` in plugins/usage/src/nodes/labels.ts.
 */
export function cgroupLabel(unit: string): string {
  const last = unit.replace(/\/+$/, '').split('/').pop() ?? '';
  // systemd escapes unit names (\x2d is a dash).
  const plain = last.replace(/\\x([0-9a-f]{2})/gi, (_m, h: string) =>
    String.fromCharCode(parseInt(h, 16))
  );
  const s = plain.replace(/\.(slice|scope|service)$/, '');
  const session = /^user-(\d+)$/.exec(s);
  if (session) return `User ${session[1]} session`;
  const manager = /^user@(\d+)$/.exec(s);
  if (manager) return `User ${manager[1]} services`;
  return s || plain || unit;
}

/** The icon of a category (the second ring of a node), by its key. */
export function iconForCategory(key: string): AppIcon | undefined {
  if (key === 'k8s') return mdi('kubernetes');
  if (key === 'system') return mdi('cog');
  if (key === 'herdr' || /herdr/i.test(key)) return mdi('console');
  if (key.startsWith('scope:')) return GENERIC.project;
  if (key === 't3') return mdi('robot');
  // The key of any other orchestrator is its own name: the data does not say that it is one.
  return undefined;
}

/** The part of `key` after the last `marker`, or undefined when the key has no such part. */
function after(key: string, marker: string): string | undefined {
  const at = key.lastIndexOf(marker);
  return at < 0 ? undefined : key.slice(at + marker.length);
}

/** The namespace of a Kubernetes child key `k8s/ns:<name>[/pod:<pod>[/c:<container>]]`. */
const namespaceOf = (key: string): string | undefined => /(?:^|\/)ns:([^/]+)/.exec(key)?.[1];

/** The icon of a child arc (the third ring of a node), by its key and label. */
export function iconForChild(categoryKey: string, key: string, label: string): AppIcon | undefined {
  const ns = namespaceOf(key);
  if (categoryKey === 'k8s' || ns !== undefined) {
    const container = after(key, '/c:');
    if (container !== undefined) return iconForContainer(container, ns ?? '');
    const pod = after(key, '/pod:');
    if (pod !== undefined) return iconForContainer(pod, ns ?? '');
    return ns !== undefined ? iconForNamespace(ns) : GENERIC.namespace;
  }
  if (categoryKey === 'system' || key.startsWith('system/')) {
    if (key === 'system/kernel') return mdi('linux');
    const prog = after(key, '/prog:');
    if (prog !== undefined) return iconForProcess(prog);
    const unit = after(key, '/cg:');
    return unit !== undefined ? iconForProcess(cgroupLabel(unit)) : GENERIC.process;
  }
  if (/\/pid:\d+$/.test(key)) return iconForProcess(label);
  if (key.endsWith('/control')) return mdi('cog');
  if (/\/t:[^/]+$/.test(key)) return GENERIC.thread;
  if (/\/p:[^/]+$/.test(key)) return GENERIC.project;
  if (categoryKey.startsWith('scope:')) return iconForProcess(label);
  return undefined;
}

/** The icon of an arc of a ring, or undefined for an arc that has none (the free capacity). */
export function iconForArc(a: IconArc): AppIcon | undefined {
  if (a.kind === 'node') return GENERIC.node;
  if (a.kind === 'category') return iconForCategory(a.categoryKey);
  if (a.kind === 'child') return iconForChild(a.categoryKey, a.key, a.label);
  return undefined;
}
