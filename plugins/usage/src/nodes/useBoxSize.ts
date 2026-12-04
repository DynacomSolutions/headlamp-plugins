import React from 'react';

/** The size of an element in px, kept up to date with a ResizeObserver. Zero until it is measured. */
export function useBoxSize<T extends HTMLElement>(): {
  ref: React.RefObject<T>;
  width: number;
  height: number;
} {
  const ref = React.useRef<T>(null);
  const [size, setSize] = React.useState({ width: 0, height: 0 });
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const apply = (w: number, h: number) => {
      const next = { width: Math.round(w), height: Math.round(h) };
      setSize(prev => (prev.width === next.width && prev.height === next.height ? prev : next));
    };
    apply(el.clientWidth, el.clientHeight);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(entries => {
      const r = entries[0]?.contentRect;
      if (r) apply(r.width, r.height);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, ...size };
}
