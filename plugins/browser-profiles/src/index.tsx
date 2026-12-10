/*
 * browser-profiles: a Headlamp plugin to manage on-demand browser profiles,
 * VPN exits, client leases, human-attention prompts and interactive VNC sessions.
 */
import {
  registerPluginSettings,
  registerRoute,
  registerSidebarEntry,
} from '@kinvolk/headlamp-plugin/lib';
import { CONFIG_KEY } from './model';
import { BrowserProfilesPage } from './pages';
import { Settings } from './settings';

registerSidebarEntry({
  parent: null,
  name: 'browser-profiles',
  label: 'Browser Profiles',
  url: '/browser-profiles',
  icon: 'mdi:google-chrome',
});

registerRoute({
  path: '/browser-profiles',
  sidebar: 'browser-profiles',
  name: 'browser-profiles',
  exact: true,
  component: BrowserProfilesPage,
});

registerPluginSettings(CONFIG_KEY, Settings, true);
