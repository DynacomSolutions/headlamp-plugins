import { describe, expect, it } from 'vitest';
import {
  ALL_APP_ICONS,
  appName,
  GENERIC,
  iconForContainer,
  iconForNamespace,
  iconForProcess,
} from './appIcons';
import { BUNDLED_APP_ICONS } from './bundledAppIcons.generated';
import { BUNDLED_MDI } from './bundledIcons.generated';

/** The same mappings as plugins/usage/src/nodes/appIcons.test.ts expects of the Usage plugin. */
describe('app icons (copied from the Usage plugin)', () => {
  it('maps a process by its program, also behind an interpreter', () => {
    expect(iconForProcess('/usr/bin/git status')).toEqual({ kind: 'simple-icons', name: 'git' });
    expect(iconForProcess('node /opt/app/node_modules/.bin/codex.js')).toEqual({
      kind: 'simple-icons',
      name: 'openai',
    });
    expect(iconForProcess('sh -c vite build')).toEqual({ kind: 'simple-icons', name: 'vite' });
    expect(iconForProcess('k3s')).toEqual(GENERIC.process);
  });
  it('maps a container by its name, then its namespace', () => {
    expect(iconForContainer('redis')).toEqual({ kind: 'simple-icons', name: 'redis' });
    expect(iconForContainer('server', 'argocd')).toEqual({ kind: 'simple-icons', name: 'argo' });
    expect(iconForContainer('sidecar', 'shop')).toEqual(GENERIC.container);
  });
  it('maps a namespace to its app, else a grid', () => {
    expect(iconForNamespace('grafana')).toEqual({ kind: 'simple-icons', name: 'grafana' });
    expect(iconForNamespace('shop')).toEqual({ kind: 'mdi', name: 'view-grid-outline' });
  });
  it('has the generic icons of the Usage page', () => {
    expect(GENERIC.node).toEqual({ kind: 'mdi', name: 'server' });
    expect(GENERIC.pod).toEqual({ kind: 'mdi', name: 'cube-outline' });
    expect(GENERIC.project).toEqual({ kind: 'mdi', name: 'folder' });
    expect(appName('x', 'argocd')).toBe('ArgoCD');
  });
  it('bundles every icon that the table can return, so none is fetched', () => {
    for (const i of ALL_APP_ICONS) {
      const bundled =
        i.kind === 'mdi'
          ? i.name in BUNDLED_APP_ICONS.mdi || i.name in BUNDLED_MDI
          : i.name in BUNDLED_APP_ICONS['simple-icons'];
      expect(bundled, `${i.kind}:${i.name}`).toBe(true);
    }
    for (const n of ['kubernetes', 'robot', 'console', 'cog', 'linux', 'folder'])
      expect(n in BUNDLED_APP_ICONS.mdi).toBe(true);
  });
});
