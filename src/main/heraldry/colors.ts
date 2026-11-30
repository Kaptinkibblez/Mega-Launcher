/**
 * Paradox colour values: `{ 26 66 111 }`, `rgb { … }`, `hsv { 0.6 0.7 0.4 }`, `hsv360 { 220 70 40 }`,
 * `hex { 1a426f }`, or a named colour (`red`, "yellow_light") from common/named_colors.
 */
import type { CoaColor, RGB } from '../../shared/types';
import { get, isBlock, items, type CwBlock, type CwValue } from '../saves/clausewitz';

/**
 * Approximations of CK3/Vic3 default named colours, used when the game's
 * common/named_colors files can't be read. Real values are loaded from the install when possible.
 */
export const FALLBACK_NAMED_COLORS: Record<string, RGB> = {
  red: [163, 32, 27],
  red_dark: [107, 20, 16],
  red_light: [201, 74, 64],
  orange: [200, 100, 30],
  orange_dark: [150, 70, 20],
  yellow: [224, 180, 58],
  yellow_light: [240, 208, 112],
  yellow_dark: [170, 128, 30],
  white: [232, 228, 216],
  grey: [138, 138, 138],
  grey_light: [180, 180, 180],
  grey_dark: [80, 80, 80],
  black: [30, 30, 30],
  blue: [31, 78, 156],
  blue_light: [76, 134, 198],
  blue_dark: [18, 48, 94],
  green: [47, 122, 58],
  green_light: [90, 163, 94],
  green_dark: [26, 74, 34],
  purple: [106, 44, 122],
  purple_light: [150, 90, 170],
  purple_dark: [70, 26, 84],
  brown: [107, 68, 35],
  brown_light: [150, 105, 65],
  brown_dark: [70, 44, 22],
  pink: [212, 122, 160],
  teal: [30, 120, 120],
};

const clamp255 = (n: number) => Math.max(0, Math.min(255, Math.round(n)));

export function hsvToRgb(h: number, s: number, v: number): RGB {
  h = ((h % 1) + 1) % 1;
  const i = Math.floor(h * 6);
  const f = h * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  const [r, g, b] = [
    [v, t, p],
    [q, v, p],
    [p, v, t],
    [p, q, v],
    [t, p, v],
    [v, p, q],
  ][i % 6];
  return [clamp255(r * 255), clamp255(g * 255), clamp255(b * 255)];
}

/** Parse an explicit colour value (block). Returns null for names or anything unparseable. */
export function parseColorValue(v: CwValue | undefined): RGB | null {
  if (!isBlock(v)) return null;
  const nums = items(v).map(Number);
  if (v.tag === 'hex') {
    const h = items(v)[0]?.replace(/^#|^0x/i, '');
    if (!h || !/^[0-9a-f]{6}/i.test(h)) return null;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  if (nums.length < 3 || nums.slice(0, 3).some((n) => !Number.isFinite(n))) return null;
  const [a, b, c] = nums;
  if (v.tag === 'hsv') return hsvToRgb(a, b, c);
  if (v.tag === 'hsv360') return hsvToRgb(a / 360, b / 100, c / 100);
  // rgb { } or bare { }. Floats in 0..1 mean normalized colour.
  const raw = items(v).slice(0, 3);
  if (nums.slice(0, 3).every((n) => n <= 1) && raw.some((s) => s.includes('.'))) {
    return [clamp255(a * 255), clamp255(b * 255), clamp255(c * 255)];
  }
  return [clamp255(a), clamp255(b), clamp255(c)];
}

/** A CoA colour field: named string or explicit colour block. */
export function parseCoaColor(v: CwValue | undefined): CoaColor | null {
  if (typeof v === 'string') return v ? v.replace(/"/g, '') : null;
  const rgb = parseColorValue(v);
  return rgb ? { rgb } : null;
}

/** Load named colours from a parsed common/named_colors file (`colors = { red = hsv { … } }`). */
export function readNamedColors(root: CwBlock): Record<string, RGB> {
  const out: Record<string, RGB> = {};
  const block = get(root, 'colors') ?? root;
  if (!isBlock(block)) return out;
  for (const e of block.entries) {
    if (!e.key) continue;
    const c = parseColorValue(e.value);
    if (c) out[e.key] = c;
  }
  return out;
}

export function resolveCoaColor(c: CoaColor | null | undefined, named: Record<string, RGB>): RGB | null {
  if (!c) return null;
  if (typeof c === 'object') return c.rgb;
  return named[c] ?? FALLBACK_NAMED_COLORS[c] ?? null;
}

export const toHex = ([r, g, b]: RGB) => '#' + [r, g, b].map((n) => clamp255(n).toString(16).padStart(2, '0')).join('');
