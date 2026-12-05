/*
 * The tap on the centre disc of a sunburst or a ring, one rule for every chart:
 *   1. An arc is selected: the tap clears the selection. The centre then shows the top level.
 *   2. Nothing is selected and the chart is zoomed in: the tap goes up one level.
 *   3. Nothing is selected and the chart is at the root: the tap does nothing.
 * A chart with no zoom never passes `canUp`, so it has rule 1 only. The disc is a button for the
 * keyboard (Enter and Space) when the tap does something, and it is not there when it does nothing.
 * The dashboards plugin keeps the same file in `plugins/dashboards/src/widgets/sunburst/centreTap.tsx` (a plugin is built alone).
 */
import React from 'react';

export type CentreAction = 'clear' | 'up' | 'none';

export function centreAction(hasSelection: boolean, canUp = false): CentreAction {
  if (hasSelection) return 'clear';
  return canUp ? 'up' : 'none';
}

export const centreActionLabel = (action: CentreAction): string =>
  action === 'clear' ? 'Clear the selection' : action === 'up' ? 'Up one level' : '';

/** Runs the action of a centre tap. */
export function runCentreTap(action: CentreAction, onClear: () => void, onUp?: () => void): void {
  if (action === 'clear') onClear();
  else if (action === 'up') onUp?.();
}

/**
 * An invisible disc over the centre of a chart. It draws nothing when the tap does nothing, so the
 * disc is then out of the tab order and out of the accessibility tree.
 */
export function CentreTapTarget({
  r,
  action,
  onClear,
  onUp,
}: {
  r: number;
  action: CentreAction;
  onClear: () => void;
  onUp?: () => void;
}): JSX.Element | null {
  if (action === 'none') return null;
  const run = () => runCentreTap(action, onClear, onUp);
  return (
    <circle
      data-centre-tap={action}
      r={r}
      fill="transparent"
      role="button"
      tabIndex={0}
      aria-label={centreActionLabel(action)}
      style={{ pointerEvents: 'all', cursor: 'pointer', outline: 'none' }}
      onClick={run}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          run();
        }
      }}
    />
  );
}
