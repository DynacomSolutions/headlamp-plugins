/*
 * gpu-queue: a Headlamp page that lists cluster GPU nodes, active GPU pods,
 * and queued AgentSessions, with cancel and yield actions.
 */
import {
  registerPluginSettings,
  registerRoute,
  registerSidebarEntry,
} from '@kinvolk/headlamp-plugin/lib';
import { CONFIG_KEY } from './model';
import { GpuQueuePage } from './pages';
import { Settings } from './settings';

export const ROUTE = '/gpu-queue';

registerSidebarEntry({
  parent: null,
  name: 'gpu-queue',
  label: 'GPU Queue',
  url: ROUTE,
  icon: 'mdi:expansion-card',
});

registerRoute({
  path: ROUTE,
  sidebar: 'gpu-queue',
  name: 'gpu-queue',
  exact: true,
  component: GpuQueuePage,
});

registerPluginSettings(CONFIG_KEY, Settings, true);
