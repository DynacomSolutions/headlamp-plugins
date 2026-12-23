/*
 * The one rule for the colour of a provider logo on a filled arc. It lives here and nowhere else.
 *
 * A logo must have a contrast of at least 3 to 1 with the fill behind it (WCAG 1.4.11, contrast of
 * non-text parts). The rule is:
 * 1. A logo with no colour of its own is drawn in the ink of the fill (near-black or white, at least
 *    4.5 to 1), as before.
 * 2. A logo with colours of its own (Claude is orange, Google is multicolour) keeps them only when every one
 *    of them reaches 3 to 1 on the fill.
 * 3. Else the logo is drawn in one flat ink colour. A flat logo of the right shape beats a brand
 *    colour that the eye cannot see (Claude orange on an orange arc).
 */
import { contrastRatio, inkOn } from './contrast';
import { PROVIDER_LOGOS } from './providerIcons.generated';

/** The least contrast between a logo and the fill behind it. */
export const LOGO_MIN_CONTRAST = 3;

export interface LogoTone {
  /** The ink of the fill. It is the `currentColor` of the logo and, when `mono`, all of its paint. */
  colour: string;
  /** True when the logo drops its own colours and uses `colour` only. */
  mono: boolean;
}

/** The distinct colours that the logo of this id carries itself. Empty when it has none. */
export function ownLogoColours(key: string): string[] {
  const out = new Set<string>();
  for (const p of PROVIDER_LOGOS[key]?.paths ?? []) if (p.fill) out.add(p.fill);
  return [...out];
}

/** How the logo of `key` is drawn on `fill`. See the rule at the top of this file. */
export function logoToneOn(key: string, fill: string): LogoTone {
  const ink = inkOn(fill);
  const own = ownLogoColours(key);
  const keepsOwn = own.length > 0 && own.every(c => contrastRatio(c, fill) >= LOGO_MIN_CONTRAST);
  return { colour: ink, mono: own.length > 0 && !keepsOwn };
}

/** The colours that a logo really shows on `fill`, for a check of the rule. */
export function shownLogoColours(key: string, fill: string): string[] {
  const tone = logoToneOn(key, fill);
  const own = ownLogoColours(key);
  if (own.length === 0 || tone.mono) return [tone.colour];
  return own;
}
