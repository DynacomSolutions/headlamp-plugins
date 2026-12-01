import { describe, expect, it } from 'vitest';
import type { SunburstNode } from '../sunburst/geometry';
import { colourAt, DARK, LIGHT, Mode } from '../sunburst/palette';
import { agentPaint, identityShade, providerColour } from './agentRings';
import { contrastRatio } from './contrast';
import { LOGO_MIN_CONTRAST, logoToneOn, ownLogoColours, shownLogoColours } from './logoTone';
import { PROVIDER_LOGOS } from './providerIcons.generated';

const MODES: Mode[] = ['dark', 'light'];
const PROVIDERS = ['Anthropic', 'OpenAI', 'xAI', 'Kimi', 'Z.ai', 'OpenCode', 'Alibaba', 'Pi'];

/** Every fill that a logo can sit on in the agents sunburst: pools, shades and providers. */
function fillsOf(mode: Mode): string[] {
  const fills = new Set<string>();
  for (let i = 0; i < 24; i++) {
    const base = colourAt(i, mode);
    fills.add(base);
    for (let k = 0; k < 6; k++) fills.add(identityShade(base, k, mode));
  }
  for (const p of PROVIDERS) fills.add(providerColour(p, PROVIDERS, mode));
  fills.add(mode === 'dark' ? '#A7ADB5' : '#6B7280');
  fills.add(mode === 'dark' ? '#6E747D' : '#A3A9B2');
  return [...fills];
}

describe('the logo contrast rule', () => {
  it('keeps at least 3 to 1 for every provider logo on every fill of the sunburst', () => {
    let pairs = 0;
    for (const mode of MODES) {
      for (const fill of fillsOf(mode)) {
        for (const key of Object.keys(PROVIDER_LOGOS)) {
          for (const colour of shownLogoColours(key, fill)) {
            pairs += 1;
            expect(
              contrastRatio(colour, fill),
              `${key} (${colour}) on ${fill} in ${mode}`
            ).toBeGreaterThanOrEqual(LOGO_MIN_CONTRAST);
          }
        }
      }
    }
    expect(pairs).toBeGreaterThan(500);
  });

  it('checks the logos that really get painted by the agents sunburst', () => {
    const nodes: SunburstNode[] = PROVIDERS.map((p, i) => ({
      key: `pool-${i}`,
      label: `pool-${i}`,
      capacity: 2,
      used: 2,
      categories: [
        {
          key: 'red',
          label: 'red',
          value: 2,
          children: [{ key: `red/${p}`, label: p, value: 2 }],
        },
      ],
    }));
    for (const mode of MODES) {
      const paint = agentPaint(nodes, mode);
      for (const [i, p] of PROVIDERS.entries()) {
        const poolFill = paint({
          kind: 'node',
          nodeKey: `pool-${i}`,
          categoryKey: '',
          key: `pool-${i}`,
        })?.fill;
        const childFill = paint({
          kind: 'child',
          nodeKey: `pool-${i}`,
          categoryKey: 'red',
          key: `red/${p}`,
        })?.fill;
        for (const fill of [poolFill, childFill]) {
          expect(fill).toBeDefined();
          for (const key of Object.keys(PROVIDER_LOGOS)) {
            for (const colour of shownLogoColours(key, fill as string)) {
              expect(contrastRatio(colour, fill as string)).toBeGreaterThanOrEqual(
                LOGO_MIN_CONTRAST
              );
            }
          }
        }
      }
    }
  });

  it('never draws the orange Claude logo on an orange or similar fill', () => {
    for (const fill of [LIGHT[1], DARK[1], LIGHT[5], DARK[5], '#D97757', '#E08A5F']) {
      const tone = logoToneOn('claude', fill);
      expect(tone.mono).toBe(true);
      expect(contrastRatio(tone.colour, fill)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps the brand colour of the Claude logo where it shows', () => {
    const tone = logoToneOn('claude', '#101010');
    expect(tone.mono).toBe(false);
    expect(shownLogoColours('claude', '#101010')).toEqual(['#D97757']);
  });

  it('draws a logo with no colour of its own in the ink of the fill', () => {
    expect(ownLogoColours('openai')).toEqual([]);
    expect(logoToneOn('openai', '#101010')).toEqual({ colour: '#ffffff', mono: false });
    expect(logoToneOn('openai', '#F5B841')).toEqual({ colour: '#111111', mono: false });
  });

  it('drops every colour of a multi-colour logo when one of them is too weak', () => {
    expect(ownLogoColours('google').length).toBe(4);
    expect(logoToneOn('google', '#34A853').mono).toBe(true);
  });
});
