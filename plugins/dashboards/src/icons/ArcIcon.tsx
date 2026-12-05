/*
 * The icon of an arc, drawn inside the SVG of a ring at (0, 0) to (size, size). Brand icons (Simple
 * Icons) sit on a light badge so they read on any fill. The other icons use the ink colour that the
 * arc gives. Copied from `ArcIcon` in plugins/usage/src/nodes/Sunburst.tsx, without the `file` kind
 * (a project icon that the Usage page loads through the API proxy): the ring data of a panel has no
 * project ids. The icon is a nested `<svg>`, not a `<foreignObject>`: a small foreignObject inside a
 * turned label did not paint in Chromium.
 */
import { Icon } from '@iconify/react';
import React from 'react';
import type { AppIcon } from './appIcons';

export function ArcIcon(props: {
  icon: AppIcon;
  size: number;
  /** Colour for the icons that do not bring their own. */
  color: string;
}): JSX.Element {
  const { icon, size, color } = props;
  const badge = icon.kind === 'simple-icons';
  const inner = badge ? Math.round(size * 0.68 * 100) / 100 : size;
  const off = (size - inner) / 2;
  return (
    <>
      {badge && (
        <circle
          data-icon-badge
          cx={size / 2}
          cy={size / 2}
          r={size / 2}
          fill="#fff"
          stroke="rgba(0,0,0,0.25)"
          strokeWidth={size / 40}
          style={{ pointerEvents: 'none' }}
        />
      )}
      <Icon
        icon={`${icon.kind}:${icon.name}`}
        x={off}
        y={off}
        width={inner}
        height={inner}
        color={badge ? '#1f2328' : color}
        style={{ pointerEvents: 'none' }}
      />
    </>
  );
}
