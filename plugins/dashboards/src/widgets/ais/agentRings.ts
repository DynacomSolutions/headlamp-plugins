/*
 * The colours of the agents sunburst. A pool keeps one hue. Each identity of the pool is a shade of
 * that hue, and the shades alternate between lighter and darker, so neighbours stay apart. A
 * provider has one fixed colour, the same as in the gateway usage pie. The pool "Direct Identity"
 * and the "not reported" names are grey, because they are no real pool. Every colour is a plain
 * hex value, so the text colour on an arc comes from its real brightness, on the black kiosk and
 * in the light theme.
 */
import type { SunburstNode } from '../sunburst/geometry';
import type { ArcPaint, ArcRef } from '../sunburst/NodeRing';
import { colourAt, Mode } from '../sunburst/palette';
import {
  DIRECT_KEY,
  IDENTITY_IDLE_KEY,
  IDENTITY_NOT_REPORTED_KEY,
  POOL_NOT_REPORTED_KEY,
  PROVIDER_NOT_REPORTED,
  providerIndex,
} from './charts';
import { inkOn, mixColour } from './contrast';

export { brightness, contrastRatio, inkOn, mixColour, toRgb } from './contrast';

/** The palette slots that pools take, in order. The provider colours use the first slots. */
const POOL_SLOTS = [6, 7, 3, 5, 2, 4, 1, 0];

const GREY: Record<Mode, { direct: string; missing: string }> = {
  dark: { direct: '#A7ADB5', missing: '#6E747D' },
  light: { direct: '#6B7280', missing: '#A3A9B2' },
};

/** The id that `providerIndex` knows for a provider name, so a provider keeps its gateway colour. */
const PROVIDER_IDS: Record<string, string> = {
  anthropic: 'claude',
  openai: 'codex',
  xai: 'xai',
  zai: 'zai',
  kimi: 'kimi',
  opencode: 'opencode',
  alibaba: 'ali',
};

const canon = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * The shade of an identity: its place in the pool picks the amount. Even places move away from the
 * background (white on the black kiosk, black on the light theme). Odd places move towards it.
 * The amounts stay under 56 %, so a shade keeps its hue and its contrast.
 */
export function identityShade(base: string, index: number, mode: Mode): string {
  const away = mode === 'dark' ? '#ffffff' : '#000000';
  const towards = mode === 'dark' ? '#000000' : '#ffffff';
  const step = Math.floor(index / 2) % 3;
  if (index % 2 === 0) return mixColour(base, away, [22, 40, 55][step]);
  return mixColour(base, towards, [24, 38, 50][step]);
}

/** The colour of a provider. A provider that the gateway pie does not know takes the next slot. */
export function providerColour(provider: string, all: ReadonlyArray<string>, mode: Mode): string {
  if (provider === PROVIDER_NOT_REPORTED) return GREY[mode].missing;
  const id = (name: string): string => PROVIDER_IDS[canon(name)] ?? canon(name);
  return colourAt(providerIndex(id(provider), all.map(id)), mode);
}

/**
 * The paint of every arc of the agents sunburst, found by the real names. A pool takes its hue by its
 * place in the sorted pool names, so a refresh never repaints a pool.
 */
export function agentPaint(
  nodes: ReadonlyArray<SunburstNode>,
  mode: Mode
): (arc: ArcRef) => ArcPaint | undefined {
  const grey = GREY[mode];
  const pools = nodes
    .map(n => n.key)
    .filter(k => k !== DIRECT_KEY && k !== POOL_NOT_REPORTED_KEY)
    .sort();
  const poolBase = (key: string): string => {
    if (key === DIRECT_KEY) return grey.direct;
    if (key === POOL_NOT_REPORTED_KEY) return grey.missing;
    const i = Math.max(0, pools.indexOf(key));
    return colourAt(i < POOL_SLOTS.length ? POOL_SLOTS[i] : i, mode);
  };
  const providers = [
    ...new Set(nodes.flatMap(n => n.categories.flatMap(c => (c.children ?? []).map(k => k.label)))),
  ];
  const identityIndex = new Map<string, number>();
  for (const n of nodes)
    n.categories.forEach((c, i) => identityIndex.set(`${n.key}\u0000${c.key}`, i));
  const providerOf = new Map<string, string>();
  for (const n of nodes)
    for (const c of n.categories)
      for (const k of c.children ?? []) providerOf.set(`${n.key}\u0000${k.key}`, k.label);
  return arc => {
    if (arc.kind === 'free') return undefined;
    const base = poolBase(arc.nodeKey);
    let fill = base;
    if (arc.kind === 'category') {
      // "Not reported" and "Idle" are real states, not logins. They keep the hue of the pool and
      // fade towards the background, "Idle" less, so the two stay apart.
      const towards = mode === 'dark' ? '#000000' : '#ffffff';
      fill =
        arc.categoryKey === IDENTITY_NOT_REPORTED_KEY
          ? mixColour(base, towards, 55)
          : arc.categoryKey === IDENTITY_IDLE_KEY
          ? mixColour(base, towards, 35)
          : identityShade(base, identityIndex.get(`${arc.nodeKey}\u0000${arc.key}`) ?? 0, mode);
    } else if (arc.kind === 'child') {
      fill = providerColour(
        providerOf.get(`${arc.nodeKey}\u0000${arc.key}`) ?? '',
        providers,
        mode
      );
    }
    return { fill, ink: inkOn(fill) };
  };
}
