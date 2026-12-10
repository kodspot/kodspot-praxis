// Every theme of packages/ui/src/styles.css, light and dark, keeps its text readable: each pair of text and the
// surface it sits on reaches WCAG AA (4.5:1). A translucent surface is laid over the theme's --base
// first, and a soft colour over the raised surface it is drawn on.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(
  join(import.meta.dirname, '..', 'packages', 'ui', 'src', 'styles.css'),
  'utf8',
);

type Vars = Record<string, string>;
const themes = new Map<string, { base: Vars; mode?: string; other: Vars }>();
for (const block of css.matchAll(
  /\[data-direction='([\w-]+)'\](?:\[data-mode='(light|dark)'\])?\s*\{([^}]*)\}/g,
)) {
  const [, key = '', mode, body = ''] = block;
  const vars: Vars = {};
  for (const v of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) vars[v[1] ?? ''] = (v[2] ?? '').trim();
  const theme = themes.get(key) ?? { base: {}, other: {} };
  if (mode) {
    theme.mode = mode;
    Object.assign(theme.other, vars);
  } else Object.assign(theme.base, vars);
  themes.set(key, theme);
}

type Rgba = [number, number, number, number];
function parse(value: string | undefined): Rgba | null {
  if (!value) return null;
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex?.[1]) {
    const n = Number.parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const rgb = /^rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*(?:\/\s*([\d.]+))?\s*\)$/.exec(value);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), Number(rgb[4] ?? 1)];
  return null;
}
const over = (top: Rgba, under: Rgba): Rgba => {
  const a = top[3];
  return [
    top[0] * a + under[0] * (1 - a),
    top[1] * a + under[1] * (1 - a),
    top[2] * a + under[2] * (1 - a),
    1,
  ];
};
const lin = (c: number) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: Rgba) => {
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
const ratio = (a: Rgba, b: Rgba) => {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

/** Text and what it sits on, as the components pair them. */
const PAIRS: [string, string][] = [
  ['text', 'surface'],
  ['text', 'surface-raised'],
  ['text', 'surface-sunken'],
  ['text', 'accent-soft'],
  ['text-muted', 'surface'],
  ['text-muted', 'surface-raised'],
  ['text-muted', 'surface-sunken'],
  ['accent-ink', 'surface'],
  ['accent-ink', 'surface-raised'],
  ['accent-ink', 'accent-soft'],
  ['on-accent', 'accent'],
  ['success', 'surface-raised'],
  ['success', 'success-soft'],
  ['warning', 'surface-raised'],
  ['warning', 'warning-soft'],
  ['danger', 'surface-raised'],
  ['danger', 'danger-soft'],
  ['on-danger', 'danger'],
];
const SOFT = new Set(['accent-soft', 'success-soft', 'warning-soft', 'danger-soft']);

const cases = [...themes].flatMap(([key, theme]) => {
  const otherMode = theme.mode ?? 'light';
  const baseMode = otherMode === 'dark' ? 'light' : 'dark';
  return [
    { key, mode: baseMode, vars: theme.base },
    { key, mode: otherMode, vars: { ...theme.base, ...theme.other } },
  ];
});

describe('themes', () => {
  it('there are eleven, each with a light and a dark block', () => {
    expect(themes.size).toBe(11);
    expect([...themes].filter(([, theme]) => !theme.mode).map(([key]) => key)).toEqual([]);
  });

  it.each(cases)('$key in $mode: every text reads at 4.5:1 or more', ({ key, mode, vars }) => {
    const base = parse(vars.base) ?? [255, 255, 255, 1];
    const solid = (name: string): Rgba => {
      const colour = parse(vars[name]);
      if (!colour) throw new Error(`${key} ${mode}: --${name} is not a colour`);
      if (colour[3] < 1 && !vars.base)
        throw new Error(`${key} ${mode}: translucent without --base`);
      const under = SOFT.has(name) ? solid('surface-raised') : base;
      return colour[3] < 1 ? over(colour, under) : colour;
    };
    const failures = PAIRS.flatMap(([fg, bg]) => {
      const value = ratio(solid(fg), solid(bg));
      return value < 4.5 ? [`${fg} on ${bg}: ${value.toFixed(2)}`] : [];
    });
    expect(failures).toEqual([]);
  });
});
