/**
 * Read identity data from game installs and mods: country colours, coats of arms,
 * named colours, coat-of-arms textures and flag images. Mods are searched before the
 * install so converter-generated tags (with their generated flags) resolve too.
 * Everything is cached per content-root set; nothing here throws for missing files.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { GameId } from '../../shared/games';
import type { CoaDefinition, RGB } from '../../shared/types';
import { expandHome } from '../commandLine';
import { findIndexed, get, indexBlock, indexChildren, parse, parseEntry, type IndexedEntry } from '../saves/clausewitz';
import { parseColorValue, readNamedColors } from './colors';
import { collectVars, parseCoa } from './coa';
import { decodeDds, decodeTga, type RgbaImage } from './image';

const isDir = (p: string) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};
const isFile = (p: string) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

function readText(file: string, game: GameId): string | null {
  try {
    const buf = fs.readFileSync(file);
    const start = buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf ? 3 : 0;
    return buf.subarray(start).toString(game === 'eu4' ? 'latin1' : 'utf8');
  } catch {
    return null;
  }
}

/** Resolve campaign mod entries (descriptor paths, mod dirs) to content directories. */
export function modDirectories(entries: string[], userDir: string): string[] {
  const base = expandHome(userDir || '');
  const out: string[] = [];
  for (const raw of entries) {
    let p = expandHome(raw.trim());
    if (!p) continue;
    if (!path.isAbsolute(p)) {
      if (!base) continue;
      p = path.join(base, p);
    }
    if (isDir(p)) {
      out.push(p);
      continue;
    }
    if (p.endsWith('.mod') && isFile(p)) {
      const text = readText(p, 'ck3') ?? '';
      const m = /^\s*path\s*=\s*"([^"]+)"/m.exec(text);
      if (m) {
        const dir = path.isAbsolute(m[1]) ? m[1] : path.join(base || path.dirname(p), m[1]);
        if (isDir(dir)) {
          out.push(dir);
          continue;
        }
      }
      const sibling = p.slice(0, -4);
      if (isDir(sibling)) out.push(sibling);
    }
  }
  return out;
}

/** Files with `ext` in `rel` across roots; earlier roots override same-named files in later ones. */
function listFiles(roots: string[], rel: string, ext = '.txt'): string[] {
  const byName = new Map<string, string>();
  for (const root of roots) {
    let names: string[];
    try {
      names = fs.readdirSync(path.join(root, rel));
    } catch {
      continue;
    }
    for (const n of names.sort()) if (n.toLowerCase().endsWith(ext) && !byName.has(n)) byName.set(n, path.join(root, rel, n));
  }
  return [...byName.values()];
}

function findFile(roots: string[], rel: string): string | null {
  for (const r of roots) {
    const p = path.join(r, rel);
    if (isFile(p)) return p;
  }
  return null;
}

/** Index of top-level keys across a directory of script files: key → (file, entry). */
interface KeyIndex {
  get(key: string): { file: string; text: string; entry: IndexedEntry } | null;
}

export class GameFiles {
  private keyIndexes = new Map<string, Map<string, string>>();
  private textures = new Map<string, RgbaImage | null>();
  private namedColors: Record<string, RGB> | null = null;
  private titleColors: Map<string, { color?: RGB; color2?: RGB }> | null = null;

  constructor(
    readonly game: GameId,
    readonly roots: string[],
  ) {}

  /** Build (once) a map from top-level key to the file that defines it, last definition wins. */
  private index(rel: string): KeyIndex {
    let map = this.keyIndexes.get(rel);
    if (!map) {
      map = new Map();
      // later files override earlier ones (load order), and mods (earlier roots) override the install
      const rootIndex = (f: string) => this.roots.findIndex((r) => f.startsWith(r + path.sep));
      const files = listFiles(this.roots, rel).sort((x, y) => rootIndex(y) - rootIndex(x) || x.localeCompare(y));
      for (const f of files) {
        const text = readText(f, this.game);
        if (!text) continue;
        for (const e of indexBlock(text)) if (e.key && !e.key.startsWith('@')) map.set(e.key, f);
      }
      this.keyIndexes.set(rel, map);
    }
    const m = map;
    return {
      get: (key) => {
        const file = m.get(key);
        if (!file) return null;
        const text = readText(file, this.game);
        if (!text) return null;
        const top = indexBlock(text);
        let entry: IndexedEntry | undefined;
        for (const e of top) if (e.key === key) entry = e;
        return entry ? { file, text, entry } : null;
      },
    };
  }

  named(): Record<string, RGB> {
    if (!this.namedColors) {
      this.namedColors = {};
      for (const f of listFiles(this.roots, 'common/named_colors')) {
        const text = readText(f, this.game);
        if (text) Object.assign(this.namedColors, readNamedColors(parse(text)));
      }
    }
    return this.namedColors;
  }

  /** Country / title colour from the game's script files. */
  countryColor(tag: string): { color?: RGB; color2?: RGB } | null {
    try {
      switch (this.game) {
        case 'eu4':
          return this.eu4Color(tag);
        case 'hoi4':
          return this.hoi4Color(tag);
        case 'vic3': {
          const hit = this.index('common/country_definitions').get(tag);
          if (!hit) return null;
          const b = parseEntry(hit.text, hit.entry);
          const color = parseColorValue(get(b, 'color'));
          return color ? { color } : null;
        }
        case 'ck3':
          return this.ck3TitleColors().get(tag.toLowerCase()) ?? null;
      }
    } catch {
      return null;
    }
    return null;
  }

  private colorFromCountryFile(rel: string): { color?: RGB; color2?: RGB } | null {
    const file = findFile(this.roots, path.join('common', rel.replace(/^common\//, '')));
    if (!file) return null;
    const text = readText(file, this.game);
    if (!text) return null;
    const root = parse(text);
    const color = parseColorValue(get(root, 'color'));
    return color ? { color } : null;
  }

  private eu4Color(tag: string) {
    const hit = this.index('common/country_tags').get(tag);
    if (!hit || hit.entry.isBlock) return null;
    return this.colorFromCountryFile(hit.entry.scalar ?? '');
  }

  private hoi4Color(tag: string) {
    const file = findFile(this.roots, 'common/countries/colors.txt');
    if (file) {
      const text = readText(file, this.game);
      if (text) {
        const top = indexBlock(text);
        const e = findIndexed(top, tag);
        if (e) {
          const b = parseEntry(text, e);
          const color = parseColorValue(get(b, 'color'));
          const ui = parseColorValue(get(b, 'color_ui'));
          if (color) return { color, color2: ui ?? undefined };
        }
      }
    }
    const hit = this.index('common/country_tags').get(tag);
    if (hit && !hit.entry.isBlock) return this.colorFromCountryFile(hit.entry.scalar ?? '');
    return null;
  }

  /** CK3 titles nest (e_ > k_ > d_ > c_ > b_), so walk the whole tree once and cache every colour. */
  private ck3TitleColors() {
    if (this.titleColors) return this.titleColors;
    const map = new Map<string, { color?: RGB; color2?: RGB }>();
    for (const f of listFiles(this.roots, 'common/landed_titles')) {
      const text = readText(f, this.game);
      if (!text) continue;
      const walk = (entries: IndexedEntry[], depth: number) => {
        for (const e of entries) {
          if (!e.key || !e.isBlock || !/^[ekdcbh]_/.test(e.key)) continue;
          const kids = indexChildren(text, e);
          const c1 = kids.find((k) => k.key === 'color');
          const c2 = kids.find((k) => k.key === 'color2');
          const color = c1 ? parseColorValue(parseEntry(text, c1)) : null;
          const color2 = c2 ? parseColorValue(parseEntry(text, c2)) : null;
          if (color) map.set(e.key, { color, color2: color2 ?? undefined });
          if (depth < 6 && !e.key.startsWith('b_')) walk(kids, depth + 1);
        }
      };
      walk(indexBlock(text), 0);
    }
    this.titleColors = map;
    return map;
  }

  /** Coat of arms defined in common/coat_of_arms/coat_of_arms for a title key (CK3) or tag (Vic3). */
  coatOfArms(key: string): CoaDefinition | null {
    try {
      const hit = this.index('common/coat_of_arms/coat_of_arms').get(key);
      if (!hit) return null;
      const vars = collectVars(parse(hit.text));
      return parseCoa(parseEntry(hit.text, hit.entry), vars);
    } catch {
      return null;
    }
  }

  /** Decoded CoA texture (pattern / colored / textured emblem); null if missing or undecodable. */
  texture(name: string, kind: 'pattern' | 'colored' | 'textured'): RgbaImage | null {
    const key = `${kind}:${name}`;
    if (this.textures.has(key)) return this.textures.get(key)!;
    const dir = kind === 'pattern' ? 'patterns' : kind === 'colored' ? 'colored_emblems' : 'textured_emblems';
    let img: RgbaImage | null = null;
    const file = findFile(this.roots, path.join('gfx/coat_of_arms', dir, name));
    if (file) {
      try {
        const buf = new Uint8Array(fs.readFileSync(file));
        img = name.toLowerCase().endsWith('.tga') ? decodeTga(buf) : decodeDds(buf);
      } catch {
        img = null;
      }
    }
    this.textures.set(key, img);
    return img;
  }

  /** Flag image for flag-based games, trying ideology variants first (HOI4). */
  flag(tag: string, variants: string[] = []): RgbaImage | null {
    for (const name of [...variants.map((v) => `${tag}_${v}`), tag]) {
      const file = findFile(this.roots, `gfx/flags/${name}.tga`);
      if (!file) continue;
      try {
        return decodeTga(new Uint8Array(fs.readFileSync(file)));
      } catch {
        /* try next */
      }
    }
    return null;
  }
}
