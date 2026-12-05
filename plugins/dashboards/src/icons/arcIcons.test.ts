import { describe, expect, it } from 'vitest';
import { cgroupLabel, iconForArc, iconForChild } from './arcIcons';

const arc = (
  kind: 'node' | 'category' | 'child' | 'free',
  categoryKey: string,
  key: string,
  label = key
) => iconForArc({ kind, nodeKey: 'node:w', categoryKey, key, label });

describe('icon of an arc, as on the Usage dashboard page', () => {
  it('gives a node a server', () => {
    expect(arc('node', '', 'node:w')).toEqual({ kind: 'mdi', name: 'server' });
  });
  it('gives each category its icon', () => {
    expect(arc('category', 'k8s', 'k8s')).toEqual({ kind: 'mdi', name: 'kubernetes' });
    expect(arc('category', 'system', 'system')).toEqual({ kind: 'mdi', name: 'cog' });
    expect(arc('category', 't3', 't3')).toEqual({ kind: 'mdi', name: 'robot' });
    expect(arc('category', 'herdr', 'herdr')).toEqual({ kind: 'mdi', name: 'console' });
    expect(arc('category', 'scope:x', 'scope:x')).toEqual({ kind: 'mdi', name: 'folder' });
  });
  it('gives a namespace its app, else a grid', () => {
    expect(arc('child', 'k8s', 'k8s/ns:argocd')).toEqual({ kind: 'simple-icons', name: 'argo' });
    expect(arc('child', 'k8s', 'k8s/ns:shop')).toEqual({ kind: 'mdi', name: 'view-grid-outline' });
  });
  it('gives a pod and a container the app they run, else a box', () => {
    expect(arc('child', 'k8s', 'k8s/ns:shop/pod:cart-1')).toEqual({
      kind: 'mdi',
      name: 'cube-outline',
    });
    expect(arc('child', 'k8s', 'k8s/ns:databases/pod:p/c:redis')).toEqual({
      kind: 'simple-icons',
      name: 'redis',
    });
    expect(arc('child', 'k8s', 'k8s/ns:argocd/pod:argocd-server-1')).toEqual({
      kind: 'simple-icons',
      name: 'argo',
    });
  });
  it('gives a system unit and a program their icon, and the kernel a penguin', () => {
    expect(arc('child', 'system', 'system/cg:k3s.service', 'k3s')).toEqual({
      kind: 'mdi',
      name: 'cog-outline',
    });
    expect(arc('child', 'system', 'system/cg:containerd.service')).toEqual({
      kind: 'simple-icons',
      name: 'containerd',
    });
    expect(arc('child', 'system', 'system/cg:a/prog:git')).toEqual({
      kind: 'simple-icons',
      name: 'git',
    });
    expect(arc('child', 'system', 'system/kernel')).toEqual({ kind: 'mdi', name: 'linux' });
  });
  it('gives a project, a thread, a control and a process of an orchestrator their icon', () => {
    expect(arc('child', 't3', 't3/p:web')).toEqual({ kind: 'mdi', name: 'folder' });
    expect(arc('child', 't3', 't3/p:web/t:abc')).toEqual({
      kind: 'mdi',
      name: 'chat-processing-outline',
    });
    expect(arc('child', 't3', 't3/control')).toEqual({ kind: 'mdi', name: 'cog' });
    expect(arc('child', 't3', 't3/p:web/t:abc/pid:42', 'node')).toEqual({
      kind: 'simple-icons',
      name: 'nodedotjs',
    });
  });
  it('gives the free capacity and an unknown child no icon', () => {
    expect(arc('free', '', '~free')).toBeUndefined();
    expect(iconForChild('other', 'other/1', 'x')).toBeUndefined();
  });
  it('names a systemd unit as a person reads it', () => {
    expect(cgroupLabel('k3s.service')).toBe('k3s');
    expect(cgroupLabel('user-1000.slice')).toBe('User 1000 session');
  });
});
