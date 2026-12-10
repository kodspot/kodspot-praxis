// Every theme of packages/ui/src/styles.css, light and dark, keeps its text readable (WCAG AA,
// 4.5:1) on every surface and on its page background at each colour point of its gradients, and
// its controls visible (3:1). A translucent colour is laid over what it sits on: the theme's
// --base, the raised surface for soft fills on cards, or the background itself.
// The theme keys of styles.css, apps/web/src/themes.ts and apps/web/public/theme.js match.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { THEMES } from '../apps/web/src/themes.ts';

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
/** Every colour named in a background: the points its gradients pass through. */
const points = (value: string | undefined): Rgba[] =>
  [...(value ?? '').matchAll(/#[0-9a-f]{6}(?![0-9a-f])|rgb\([^)]*\)/gi)].flatMap((m) => {
    const colour = parse(m[0]);
    return colour ? [colour] : [];
  });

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
/** Text drawn straight on the page: headers, notes, and alerts on their soft fill. */
const ON_PAGE: [string, string | null][] = [
  ['text', null],
  ['text-muted', null],
  ['accent-ink', null],
  ['danger', null],
  ['success', null],
  ['warning', null],
  ['danger', 'danger-soft'],
  ['success', 'success-soft'],
  ['warning', 'warning-soft'],
];
/** Controls and focus against what they sit on, at 3:1. */
const UI_PARTS = ['accent', 'focus-ring'];
const SURFACES = ['surface', 'surface-raised', 'surface-sunken'];

const cases = [...themes].flatMap(([key, theme]) => {
  const otherMode = theme.mode ?? 'light';
  const baseMode = otherMode === 'dark' ? 'light' : 'dark';
  return [
    { key, mode: baseMode, vars: theme.base },
    { key, mode: otherMode, vars: { ...theme.base, ...theme.other } },
  ];
});

describe('themes', () => {
  it('styles.css, themes.ts and theme.js name the same themes', () => {
    const script = readFileSync(
      join(import.meta.dirname, '..', 'apps', 'web', 'public', 'theme.js'),
      'utf8',
    );
    const listed = /var THEMES = \[([^\]]*)\]/.exec(script)?.[1] ?? '';
    const inScript = [...listed.matchAll(/'([\w-]+)'/g)].map((m) => m[1]);
    const keys = THEMES.map((t) => t.key);
    expect(inScript.toSorted((a, b) => (a ?? '').localeCompare(b ?? ''))).toEqual(
      keys.toSorted((a, b) => (a ?? '').localeCompare(b ?? '')),
    );
    expect([...themes.keys()].toSorted((a, b) => (a ?? '').localeCompare(b ?? ''))).toEqual(
      keys.toSorted((a, b) => (a ?? '').localeCompare(b ?? '')),
    );
  });

  it('there are eleven, each with a light and a dark block', () => {
    expect(themes.size).toBe(11);
    expect([...themes].filter(([, theme]) => !theme.mode).map(([key]) => key)).toEqual([]);
  });

  it.each(cases)('$key in $mode: every text reads at 4.5:1 or more', ({ key, mode, vars }) => {
    // What the page shows behind everything: --base, else the background's own solid colour.
    const base = parse(vars.base) ??
      points(vars.backdrop).findLast((c) => c[3] === 1) ??
      parse(vars.surface) ?? [255, 255, 255, 1];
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
    for (const point of points(vars.backdrop).map((c) => (c[3] < 1 ? over(c, base) : c))) {
      for (const [fg, fill] of ON_PAGE) {
        const fillColour = fill ? parse(vars[fill]) : null;
        const under =
          fillColour && fillColour[3] < 1 ? over(fillColour, point) : (fillColour ?? point);
        const value = ratio(solid(fg), under);
        if (value < 4.5)
          failures.push(`${fg}${fill ? ` on ${fill}` : ''} on the page: ${value.toFixed(2)}`);
      }
      for (const part of UI_PARTS) {
        const value = ratio(solid(part), point);
        if (value < 3) failures.push(`${part} against the page: ${value.toFixed(2)} (needs 3:1)`);
      }
    }
    for (const part of UI_PARTS) {
      for (const bg of SURFACES) {
        const value = ratio(solid(part), solid(bg));
        if (value < 3) failures.push(`${part} against ${bg}: ${value.toFixed(2)} (needs 3:1)`);
      }
    }
    expect([...new Set(failures)].join(' | ')).toBe('');
  });
});
