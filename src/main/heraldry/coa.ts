/**
 * Coat-of-arms definitions (CK3 / Victoria 3) and a software compositor.
 *
 * A definition is a pattern texture tinted with up to three colours, plus emblems placed
 * as instances (position / scale / rotation in 0..1 shield space). In the game's textures
 * the red, green and blue channels mark where colour1, colour2 and colour3 go; emblem
 * alpha is coverage. We reproduce that on a 256×256 canvas.
 */
import type { CoaColor, CoaDefinition, CoaEmblem, CoaInstance, RGB } from '../../shared/types';
import { get, getAll, isBlock, items, str, type CwBlock, type CwValue } from '../saves/clausewitz';
import { parseCoaColor, resolveCoaColor } from './colors';
import { sample, type RgbaImage } from './image';

export type Vars = Record<string, string>;

/** Collect `@name = value` variables declared at the top level of a file. */
export function collectVars(root: CwBlock): Vars {
  const vars: Vars = {};
  for (const e of root.entries) if (e.key?.startsWith('@') && typeof e.value === 'string') vars[e.key.slice(1)] = e.value;
  return vars;
}

function numVal(s: string | undefined, vars: Vars, fallback: number): number {
  if (s === undefined) return fallback;
  let v = s;
  if (v.startsWith('@')) v = vars[v.slice(1)] ?? '';
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function pair(v: CwValue | undefined, vars: Vars, fallback: [number, number]): [number, number] {
  const it = items(v);
  if (it.length < 2) return fallback;
  return [numVal(it[0], vars, fallback[0]), numVal(it[1], vars, fallback[1])];
}

function textureName(v: CwValue | undefined): string | null {
  const s = str(v)?.replace(/"/g, '').trim();
  return s ? s : null;
}

function parseEmblem(b: CwValue, kind: CoaEmblem['kind'], vars: Vars): CoaEmblem | null {
  const texture = textureName(get(b, 'texture'));
  if (!texture) return null;
  const instances: CoaInstance[] = getAll(b, 'instance')
    .filter(isBlock)
    .map((inst) => ({
      position: pair(get(inst, 'position'), vars, [0.5, 0.5]),
      scale: pair(get(inst, 'scale'), vars, [1, 1]),
      rotation: numVal(str(get(inst, 'rotation')), vars, 0),
      depth: numVal(str(get(inst, 'depth')), vars, 0),
    }));
  return {
    kind,
    texture,
    colors: [parseCoaColor(get(b, 'color1')), parseCoaColor(get(b, 'color2')), parseCoaColor(get(b, 'color3'))],
    instances: instances.length ? instances : [{ position: [0.5, 0.5], scale: [1, 1], rotation: 0, depth: 0 }],
  };
}

/** Convert a parsed coat-of-arms block into a definition. Returns null if it has nothing drawable. */
export function parseCoa(b: CwValue | undefined, vars: Vars = {}): CoaDefinition | null {
  if (!isBlock(b)) return null;
  const pattern = textureName(get(b, 'pattern'));
  const emblems: CoaEmblem[] = [];
  for (const e of getAll(b, 'colored_emblem')) {
    const em = parseEmblem(e, 'colored', vars);
    if (em) emblems.push(em);
  }
  for (const e of getAll(b, 'textured_emblem')) {
    const em = parseEmblem(e, 'textured', vars);
    if (em) emblems.push(em);
  }
  const colors = [parseCoaColor(get(b, 'color1')), parseCoaColor(get(b, 'color2')), parseCoaColor(get(b, 'color3'))];
  if (!pattern && !emblems.length && !colors.some(Boolean)) return null;
  return { pattern, colors, emblems };
}

/** Default colours CK3 uses when a field is omitted. */
const DEFAULT_COLORS: CoaColor[] = ['black', 'yellow', 'black'];

export function resolveColors(cs: (CoaColor | null)[], named: Record<string, RGB>, defaults = DEFAULT_COLORS): RGB[] {
  return [0, 1, 2].map((i) => resolveCoaColor(cs[i] ?? defaults[i], named) ?? [128, 128, 128]);
}

const SIZE = 256;

/**
 * Composite a coat of arms. `textures` maps texture file names to decoded images; returns null
 * if the pattern or any emblem texture is missing (caller falls back to procedural drawing).
 */
export function compositeCoa(def: CoaDefinition, named: Record<string, RGB>, textures: Map<string, RgbaImage>): RgbaImage | null {
  const pattern = def.pattern ? textures.get(def.pattern) : undefined;
  if (def.pattern && !pattern) return null;
  for (const em of def.emblems) if (!textures.has(em.texture)) return null;

  const base = resolveColors(def.colors, named);
  const out = new Uint8Array(SIZE * SIZE * 4);
  const px = new Float32Array(4);

  // 1. pattern: colour = c1·R + c2·G + c3·B (normalised by channel sum so flat areas are exact)
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4;
      let col: [number, number, number] = [...base[0]];
      if (pattern) {
        sample(pattern, (x + 0.5) / SIZE, (y + 0.5) / SIZE, px);
        const sum = px[0] + px[1] + px[2];
        if (sum > 1) {
          col = [0, 1, 2].map((c) => (base[0][c] * px[0] + base[1][c] * px[1] + base[2][c] * px[2]) / sum) as [number, number, number];
        }
      }
      out[i] = col[0];
      out[i + 1] = col[1];
      out[i + 2] = col[2];
      out[i + 3] = 255;
    }
  }

  // 2. emblems, back to front by depth
  const placed = def.emblems.flatMap((em) => em.instances.map((inst) => ({ em, inst }))).sort((a, b) => b.inst.depth - a.inst.depth);
  for (const { em, inst } of placed) {
    const tex = textures.get(em.texture)!;
    const ecol = resolveColors(em.colors, named, [def.colors[0] ?? 'yellow', def.colors[1] ?? 'red', def.colors[2] ?? 'black']);
    const cx = inst.position[0] * SIZE;
    const cy = inst.position[1] * SIZE;
    const sx = inst.scale[0] * SIZE;
    const sy = inst.scale[1] * SIZE;
    if (Math.abs(sx) < 0.5 || Math.abs(sy) < 0.5) continue;
    const rad = (inst.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const r = (Math.hypot(sx, sy) / 2) | 0;
    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(SIZE - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const y1 = Math.min(SIZE - 1, Math.ceil(cy + r));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        // inverse transform: rotate back, then scale into texture space (negative scale mirrors)
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        const rx = dx * cos + dy * sin;
        const ry = -dx * sin + dy * cos;
        const u = rx / sx + 0.5;
        const v = ry / sy + 0.5;
        if (u < 0 || u > 1 || v < 0 || v > 1) continue;
        sample(tex, u, v, px);
        const a = px[3] / 255;
        if (a <= 0.004) continue;
        let cr: number;
        let cg: number;
        let cb: number;
        if (em.kind === 'textured') {
          [cr, cg, cb] = [px[0], px[1], px[2]];
        } else {
          // channel weights tint the three colours; darker texels keep their shading
          const wr = px[0] / 255;
          const wg = px[1] / 255;
          const wb = px[2] / 255;
          cr = ecol[0][0] * wr + ecol[1][0] * wg + ecol[2][0] * wb;
          cg = ecol[0][1] * wr + ecol[1][1] * wg + ecol[2][1] * wb;
          cb = ecol[0][2] * wr + ecol[1][2] * wg + ecol[2][2] * wb;
        }
        const i = (y * SIZE + x) * 4;
        out[i] = Math.min(255, out[i] * (1 - a) + cr * a);
        out[i + 1] = Math.min(255, out[i + 1] * (1 - a) + cg * a);
        out[i + 2] = Math.min(255, out[i + 2] * (1 - a) + cb * a);
      }
    }
  }
  return { width: SIZE, height: SIZE, data: out };
}
