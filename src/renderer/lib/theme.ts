/**
 * Realm theming: derive a legible accent palette from a country colour and apply it
 * through CSS variables (see index.css / tailwind.config.js).
 *
 * Country colours are often too dark (Prussia), too pale or nearly grey for UI accents,
 * so we keep the hue, clamp the saturation, and pin lightness per shade.
 */
export type Rgb = [number, number, number];

export const CLASSIC_ACCENT = '#d4a53c';

export function hexToRgb(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex([r, g, b]: Rgb): string {
  return '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
}

function rgbToHsl([r, g, b]: Rgb): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h /= 6;
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const hue = (p: number, q: number, t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hue(p, q, h + 1 / 3) * 255, hue(p, q, h) * 255, hue(p, q, h - 1 / 3) * 255];
}

const SHADES = { 200: 0.88, 300: 0.8, 400: 0.68, 500: 0.58, 600: 0.47, 700: 0.36 } as const;

/** Accent palette for a base colour. Near-greys become a cool silver rather than mud. */
export function accentPalette(base: Rgb): Record<keyof typeof SHADES, Rgb> {
  const [h, s] = rgbToHsl(base);
  const neutral = s < 0.12;
  const sat = neutral ? 0.08 : Math.min(0.85, Math.max(0.5, s));
  const hue = neutral ? 0.6 : h;
  const out = {} as Record<keyof typeof SHADES, Rgb>;
  for (const [k, l] of Object.entries(SHADES)) {
    // yellows/greens read lighter than blues at the same HSL lightness — nudge blues/purples up
    const boost = !neutral && hue > 0.55 && hue < 0.85 ? 0.05 : 0;
    out[Number(k) as keyof typeof SHADES] = hslToRgb(hue, sat, Math.min(0.9, l + boost)).map(Math.round) as Rgb;
  }
  return out;
}

const vars = (c: Rgb) => c.map(Math.round).join(' ');

export interface AppliedTheme {
  accent: string;
  realm: string | null;
}

/** Apply a theme to the document. `accentHex` null → classic brass. */
export function applyTheme(accentHex: string | null, realm1?: string | null, realm2?: string | null): AppliedTheme {
  const root = document.documentElement.style;
  const base = (accentHex && hexToRgb(accentHex)) || hexToRgb(CLASSIC_ACCENT)!;
  const pal = accentHex ? accentPalette(base) : null;
  if (pal) {
    for (const [k, v] of Object.entries(pal)) root.setProperty(`--accent-${k}`, vars(v));
  } else {
    for (const k of ['200', '300', '400', '500', '600', '700']) root.removeProperty(`--accent-${k}`);
  }
  const r1 = (realm1 && hexToRgb(realm1)) || (pal ? pal[500] : null);
  const r2 = (realm2 && hexToRgb(realm2)) || null;
  if (r1) root.setProperty('--realm-1', vars(r1));
  else root.removeProperty('--realm-1');
  if (r2) root.setProperty('--realm-2', vars(r2));
  else root.removeProperty('--realm-2');
  return { accent: rgbToHex(pal ? pal[500] : base), realm: realm1 ?? null };
}
