/*
 * Registers the bundled icons with Iconify, so `<Icon icon="mdi:clock-outline" />` and
 * `<Icon icon="simple-icons:git" />` are drawn from the plugin and not fetched from a public API.
 * The `mdi` collection holds the picker icons (see `bundledIcons.generated.ts`) and the icons of
 * the ring arcs (see `bundledAppIcons.generated.ts`). Any other `mdi:` name still works where the
 * browser can reach the Iconify service.
 */
import { addCollection } from '@iconify/react';
import { BUNDLED_APP_ICONS } from './bundledAppIcons.generated';
import { BUNDLED_MDI } from './bundledIcons.generated';

const body = (icons: Record<string, string>) =>
  Object.fromEntries(Object.entries(icons).map(([name, b]) => [name, { body: b }]));

addCollection({ prefix: 'mdi', width: 24, height: 24, icons: body(BUNDLED_MDI) });

for (const [prefix, icons] of Object.entries(BUNDLED_APP_ICONS)) {
  addCollection({ prefix, width: 24, height: 24, icons: body(icons) });
}
