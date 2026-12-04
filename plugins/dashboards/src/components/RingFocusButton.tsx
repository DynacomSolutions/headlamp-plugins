/*
 * The focus button of one chart of a widget with more than one chart (the CPU ring and the memory
 * ring). It opens the focus view of that ring with the `openFocus` function that the widget frame
 * gives. The button sits on the top right corner of the ring box, like the focus button of the widget. A click is a query change on the same dashboard, never a link. The frame gives no function
 * in edit mode, in kiosk mode and in the focus view, so then no button shows.
 */
import { Icon } from '@iconify/react';
import IconButton from '@mui/material/IconButton';
import React from 'react';

export type FocusRingName = 'cpu' | 'memory';

/** The ring name that `ring=` accepts for a ring id or label, or undefined for any other ring. */
export function focusRingName(idOrLabel: string): FocusRingName | undefined {
  const v = idOrLabel.toLowerCase();
  return v === 'cpu' || v === 'memory' ? v : undefined;
}

export function RingFocusButton(props: {
  /** The ring id or label, for example `cpu` or `Memory`. */
  ring: string;
  openFocus?: (ring: FocusRingName) => void;
}): JSX.Element | null {
  const name = focusRingName(props.ring);
  const { openFocus } = props;
  if (!name || !openFocus) return null;
  return (
    <IconButton
      size="small"
      data-ring-focus-button={name}
      aria-label={`Focus view of the ${name === 'cpu' ? 'CPU' : 'memory'} ring`}
      onClick={() => openFocus(name)}
      sx={{ position: 'absolute', top: 0, right: 0 }}
    >
      <Icon icon="mdi:fullscreen" width={18} height={18} />
    </IconButton>
  );
}
