/*
 * A list for the focus view: it shows only the whole rows that fit in its box, with no scrollbar
 * and no row cut at the bottom edge. When it hides rows it ends with a small "+N more" line, so the
 * viewer knows that the list is longer. The box fills the height that is left (`flex: 1 1 0`).
 *
 * All rows stay in the DOM. A row that does not fit is invisible and out of the flow, so its height
 * is still known. A ResizeObserver on the box and on the rows keeps the count right when the box or
 * a row changes size.
 *
 * The same small helper lives in the uptime and incidents plugins (each plugin is its own bundle).
 */
import Box from '@mui/material/Box';
import React from 'react';

/** The height of the "+N more" line, in px. */
export const MORE_HEIGHT = 20;

/**
 * How many rows show. All of them when they fit. Else the most whole rows that leave room for the
 * "+N more" line.
 */
export function fitCount(
  heights: ReadonlyArray<number>,
  available: number,
  moreHeight = MORE_HEIGHT
): number {
  const total = heights.reduce((a, h) => a + h, 0);
  if (total <= available) return heights.length;
  let used = moreHeight;
  let n = 0;
  for (const h of heights) {
    if (used + h > available) break;
    used += h;
    n += 1;
  }
  return n;
}

export function FitRows(props: {
  /** One element for each row. */
  rows: ReadonlyArray<React.ReactNode>;
  /** A name for tests and for the accessible region. */
  label?: string;
  /** The space under each row, in px. It counts in the height of the row. */
  gap?: number;
  /** Called with the number of rows that show, each time it changes. */
  onShown?: (count: number) => void;
}): JSX.Element {
  const { rows, label, gap = 0, onShown } = props;
  const box = React.useRef<HTMLDivElement>(null);
  const inner = React.useRef<HTMLDivElement>(null);
  const [count, setCount] = React.useState(rows.length);
  const measure = React.useCallback(() => {
    const el = box.current;
    const list = inner.current;
    if (!el || !list) return;
    const heights = Array.from(list.querySelectorAll<HTMLElement>(':scope > [data-fit-row]')).map(
      r => r.offsetHeight
    );
    const next = fitCount(heights, el.clientHeight);
    setCount(prev => (prev === next ? prev : next));
  }, []);
  // Measure after every render, before the screen paints, so a wrong count is never seen.
  React.useLayoutEffect(measure);
  React.useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    if (box.current) ro.observe(box.current);
    inner.current?.querySelectorAll('[data-fit-row]').forEach(r => ro.observe(r));
    return () => ro.disconnect();
  }, [measure, rows.length]);
  const shown = Math.min(count, rows.length);
  const hidden = rows.length - shown;
  React.useLayoutEffect(() => {
    onShown?.(shown);
  }, [onShown, shown]);
  return (
    <Box
      ref={box}
      role="region"
      aria-label={label}
      data-fit-rows
      sx={{ flex: '1 1 0', minHeight: 0, minWidth: 0, overflow: 'hidden', position: 'relative' }}
    >
      <Box ref={inner} sx={{ minWidth: 0 }}>
        {rows.map((row, i) => (
          <Box
            // Index keys: the rows are an ordered list and the wrapper holds no state.
            key={i}
            data-fit-row
            aria-hidden={i < shown ? undefined : true}
            sx={
              i < shown
                ? { minWidth: 0, pb: `${gap}px` }
                : {
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    pb: `${gap}px`,
                    visibility: 'hidden',
                    pointerEvents: 'none',
                  }
            }
          >
            {row}
          </Box>
        ))}
        {hidden > 0 && (
          <Box
            data-fit-more
            sx={{
              height: MORE_HEIGHT,
              lineHeight: `${MORE_HEIGHT}px`,
              fontSize: 12,
              textAlign: 'center',
              color: 'text.secondary',
              whiteSpace: 'nowrap',
            }}
          >
            +{hidden} more
          </Box>
        )}
      </Box>
    </Box>
  );
}
