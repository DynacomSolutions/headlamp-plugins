/*
 * The focus view: a kiosk view of ONE widget, for tiny screens (a 3.5 inch landscape screen, a
 * round screen). It has no title bar, no tabs and no filter bar. The widget fills the screen.
 * The screen is view only, so the Exit control stays hidden: a tap shows it for a few seconds.
 * On a round screen the content sits inside the inscribed square of the circle.
 */
import Box from '@mui/material/Box';
import React from 'react';
import type { DashboardSpec, WidgetInstance } from '../spec/model';
import { KioskExitButton, KioskOverlay } from './Kiosk';

/** How long a tap shows the Exit control (ms). */
export const FOCUS_EXIT_SHOW_MS = 4000;

/**
 * The inset of the inscribed square of a circle: (1 - 1/sqrt(2)) / 2 of the diameter is 14.64%.
 * It is a share of the shorter side of the screen, on each edge.
 */
export const ROUND_INSET = 'calc(min(100vw, 100vh) * 0.146)';

/** The widget with this instance id, in any tab, the header or the footer. */
export function findWidget(
  spec: DashboardSpec,
  id: string
): { sectionId: string; widget: WidgetInstance } | undefined {
  const sections = [
    ...spec.tabs.flatMap(t => t.sections),
    spec.header.section,
    spec.footer.section,
  ];
  for (const section of sections) {
    const widget = section.widgets.find(w => w.id === id);
    if (widget) return { sectionId: section.id, widget };
  }
  return undefined;
}

export function FocusView(props: {
  onExit: () => void;
  round: boolean;
  /** No padding: the content fills the whole screen. A round chart uses it to fill the circle. */
  bleed?: boolean;
  children: React.ReactNode;
}): JSX.Element {
  const { onExit, round, bleed, children } = props;
  const [exitShown, setExitShown] = React.useState(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useEffect(() => () => clearTimeout(timer.current), []);
  const reveal = () => {
    setExitShown(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setExitShown(false), FOCUS_EXIT_SHOW_MS);
  };
  const edge = bleed ? '0px' : round ? ROUND_INSET : '4px';
  return (
    <KioskOverlay onExit={onExit} flush>
      {() => (
        <Box
          data-focus-view
          data-focus-round={round ? '' : undefined}
          data-focus-bleed={bleed ? '' : undefined}
          onClick={reveal}
          sx={{
            position: 'relative',
            flex: 1,
            minHeight: 0,
            width: '100vw',
            height: '100vh',
            boxSizing: 'border-box',
            padding: edge,
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <Box sx={{ flex: 1, minHeight: 0, minWidth: 0 }}>{children}</Box>
          {exitShown && (
            <Box
              data-focus-exit
              onClick={e => e.stopPropagation()}
              sx={{
                position: 'absolute',
                top: round ? `calc(${edge} * 0.5)` : 4,
                right: round ? `calc(${edge} * 0.5)` : 4,
                zIndex: 2,
                bgcolor: 'rgba(0,0,0,0.7)',
                borderRadius: 1,
              }}
            >
              <KioskExitButton onExit={onExit} />
            </Box>
          )}
        </Box>
      )}
    </KioskOverlay>
  );
}
