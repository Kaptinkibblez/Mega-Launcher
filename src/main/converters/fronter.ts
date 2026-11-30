/**
 * Headless replacement for the ParadoxGameConverters frontend ("Fronter").
 *
 * Releases ship `Configuration/fronter-configuration.txt` (where the backend lives) and
 * `Configuration/fronter-options.txt` (the folders/files/options the GUI asks for). The GUI
 * then writes `configuration.txt` next to the backend. We read the same files, fill every
 * field from the campaign (installs, user folders, save, output name) and write that file.
 */
import fs from 'node:fs';
import path from 'node:path';
import { GAMES, GAME_IDS, type GameId } from '../../shared/games';
import type { ConverterField } from '../../shared/types';
import { get, getAll, isBlock, parse, str, type CwBlock, type CwValue } from '../saves/clausewitz';

export interface FronterConfig {
  name?: string;
  converterFolder?: string;
  backendExePath?: string;
  sourceGame?: string;
  targetGame?: string;
}

export interface FronterFieldDef {
  key: string;
  kind: 'folder' | 'file' | 'option';
  label: string;
  mandatory: boolean;
  outputtable: boolean;
  searchPathType?: string;
  searchPath?: string;
  allowedExtension?: string;
  steamGameID?: string;
  /** For options: possible values and the default. */
  choices?: string[];
  defaultValue?: string;
  selector?: 'radio' | 'text' | 'date' | 'checkbox';
}

const unq = (v: CwValue | undefined) => str(v)?.replace(/^"|"$/g, '');

function readFile(p: string): string | null {
  try {
    const b = fs.readFileSync(p);
    return b.subarray(b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0).toString('utf8');
  } catch {
    return null;
  }
}

/** Locate the Configuration folder inside an installed converter (searched a few levels deep). */
export function findConfigurationDir(root: string): string | null {
  const queue: [string, number][] = [[root, 0]];
  while (queue.length) {
    const [dir, depth] = queue.shift()!;
    if (fs.existsSync(path.join(dir, 'fronter-configuration.txt')) || fs.existsSync(path.join(dir, 'fronter-options.txt'))) return dir;
    if (depth >= 4) continue;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      /* unreadable */
    }
    // breadth-first, Configuration folders first
    entries.sort((a, b) => Number(b.name === 'Configuration') - Number(a.name === 'Configuration'));
    for (const e of entries) if (e.isDirectory() && !e.name.startsWith('.')) queue.push([path.join(dir, e.name), depth + 1]);
  }
  return null;
}

export function readFronterConfig(configDir: string): FronterConfig {
  const text = readFile(path.join(configDir, 'fronter-configuration.txt'));
  if (!text) return {};
  const root = parse(text.replace(/\\/g, '/'));
  return {
    name: unq(get(root, 'name')),
    converterFolder: unq(get(root, 'converterFolder')),
    backendExePath: unq(get(root, 'backendExePath')),
    sourceGame: unq(get(root, 'sourceGame')),
    targetGame: unq(get(root, 'targetGame')),
  };
}

/** Load display strings from Configuration/*.yml (english preferred): `KEY: "Text"`. */
export function readLocalisation(configDir: string): Record<string, string> {
  const out: Record<string, string> = {};
  let files: string[] = [];
  try {
    files = fs.readdirSync(configDir).filter((f) => f.endsWith('.yml'));
  } catch {
    return out;
  }
  files.sort((a, b) => Number(b.includes('english')) - Number(a.includes('english')));
  for (const f of files.reverse()) {
    const text = readFile(path.join(configDir, f)) ?? '';
    for (const m of text.matchAll(/^\s*([A-Za-z0-9_.]+):\d*\s*"(.*)"\s*$/gm)) out[m[1]] = m[2];
  }
  return out;
}

function optionDef(b: CwBlock, loc: Record<string, string>): FronterFieldDef | null {
  const key = unq(get(b, 'name'));
  if (!key) return null;
  const label = loc[unq(get(b, 'displayName')) ?? ''] ?? unq(get(b, 'displayName')) ?? key;
  const def: FronterFieldDef = { key, kind: 'option', label, mandatory: false, outputtable: true };
  const radio = get(b, 'radioSelector');
  const text = get(b, 'textSelector');
  const date = get(b, 'dateSelector');
  const check = get(b, 'checkBoxSelector');
  if (isBlock(radio)) {
    const opts = getAll(radio, 'radioOption').filter(isBlock);
    def.selector = 'radio';
    def.choices = opts.map((o) => unq(get(o, 'name')) ?? '').filter(Boolean);
    const d = opts.find((o) => /^(true|yes)$/i.test(unq(get(o, 'default')) ?? ''));
    def.defaultValue = unq(get(d, 'name')) ?? def.choices[0] ?? '';
  } else if (isBlock(text) || isBlock(date)) {
    def.selector = isBlock(text) ? 'text' : 'date';
    def.defaultValue = unq(get(text ?? date, 'value')) ?? '';
  } else if (isBlock(check)) {
    def.selector = 'checkbox';
    const opts = getAll(check, 'checkBoxOption').filter(isBlock);
    def.choices = opts.map((o) => unq(get(o, 'name')) ?? '').filter(Boolean);
    def.defaultValue = opts
      .filter((o) => /^(true|yes)$/i.test(unq(get(o, 'default')) ?? ''))
      .map((o) => unq(get(o, 'name')))
      .join(',');
  }
  return def;
}

export function readFronterOptions(configDir: string): FronterFieldDef[] {
  const text = readFile(path.join(configDir, 'fronter-options.txt'));
  if (!text) return [];
  const loc = readLocalisation(configDir);
  // Windows-style paths ("Paradox Interactive\Europa Universalis IV\mod") are not escapes here.
  const root = parse(text.replace(/\\/g, '/'));
  const defs: FronterFieldDef[] = [];
  for (const e of root.entries) {
    if (!isBlock(e.value)) continue;
    if (e.key === 'requiredFolder' || e.key === 'requiredFile') {
      const b = e.value;
      const key = unq(get(b, 'name'));
      if (!key) continue;
      const display = unq(get(b, 'displayName'));
      defs.push({
        key,
        kind: e.key === 'requiredFolder' ? 'folder' : 'file',
        label: (display && loc[display]) || display || key,
        mandatory: /^(true|yes)$/i.test(unq(get(b, 'mandatory')) ?? 'false'),
        // folders are written unless explicitly marked otherwise; files only when outputtable
        outputtable: e.key === 'requiredFolder' ? !/^(false|no)$/i.test(unq(get(b, 'outputtable')) ?? 'true') : /^(true|yes)$/i.test(unq(get(b, 'outputtable')) ?? 'true'),
        searchPathType: unq(get(b, 'searchPathType')),
        searchPath: unq(get(b, 'searchPath')),
        allowedExtension: unq(get(b, 'allowedExtension')),
        steamGameID: unq(get(b, 'steamGameID')),
      });
    } else if (e.key === 'option') {
      const d = optionDef(e.value, loc);
      if (d) defs.push(d);
    }
  }
  return defs;
}

// ---------------- resolving values ----------------

export interface FronterContext {
  fromGame: GameId;
  toGame: GameId;
  installs: Partial<Record<GameId, string>>;
  userDirs: Partial<Record<GameId, string>>;
  savePath: string | null;
  outputName: string;
  /** Translate a POSIX path for the backend (identity for native, Z:\… for Wine). */
  toBackendPath: (p: string) => string;
}

const GAME_TOKENS: Record<GameId, RegExp> = {
  ck3: /ck3|crusader/i,
  eu4: /eu4|europa/i,
  vic3: /vic3|v3|victoria/i,
  hoi4: /hoi4|hearts/i,
};

function gameFromText(...texts: (string | undefined)[]): GameId | null {
  const s = texts.filter(Boolean).join(' ');
  for (const g of GAME_IDS) {
    const info = GAMES[g];
    if (s.includes(info.userDirName) || s.includes(info.steamDirName)) return g;
  }
  for (const g of GAME_IDS) if (GAME_TOKENS[g].test(s)) return g;
  return null;
}

/** Work out the value the GUI would have chosen for a folder/file field. */
export function autoValue(def: FronterFieldDef, ctx: FronterContext): string | null {
  const key = def.key.toLowerCase();
  if (def.kind === 'file') {
    const ext = def.allowedExtension?.replace(/^\*?\./, '').toLowerCase();
    if (!ctx.savePath) return null;
    if (ext) return ctx.savePath.toLowerCase().endsWith(`.${ext}`) ? ctx.savePath : null;
    return key.includes('save') && ctx.savePath.toLowerCase().endsWith(GAMES[ctx.fromGame].saveExtension) ? ctx.savePath : null;
  }
  if (def.kind !== 'folder') return null;
  // game: Steam app id → search path text → key name
  let game: GameId | null = null;
  if (def.steamGameID) game = GAME_IDS.find((g) => String(GAMES[g].steamAppId) === def.steamGameID) ?? null;
  if (!game) game = gameFromText(def.searchPath, def.key);
  if (!game && key.includes('target')) game = ctx.toGame;
  if (!game) return null;
  const sp = (def.searchPath ?? '').toLowerCase();
  const wantsMods = key.includes('mod') || /[\\/]mod$/.test(sp);
  const wantsUser = wantsMods || key.includes('doc') || key.includes('user') || def.searchPathType === 'windowsUsersFolder';
  if (wantsUser) {
    const u = ctx.userDirs[game];
    if (!u) return null;
    return wantsMods ? path.join(u, 'mod') : u;
  }
  return ctx.installs[game] ?? null;
}

const quote = (v: string) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** Build the field list (with values) and the configuration.txt text. */
export function buildConfiguration(
  defs: FronterFieldDef[],
  ctx: FronterContext,
  overrides: Record<string, string>,
): { fields: ConverterField[]; text: string } {
  const fields: ConverterField[] = [];
  const lines: string[] = [];
  const all = [...defs];
  // output_name is how we find the result; make sure it is always written
  if (!all.some((d) => d.key === 'output_name')) {
    all.push({ key: 'output_name', kind: 'option', label: 'Output mod name', mandatory: false, outputtable: true, selector: 'text', defaultValue: '' });
  }
  for (const d of all) {
    let value = '';
    let source: ConverterField['source'] = 'missing';
    if (overrides[d.key] !== undefined && overrides[d.key] !== '') {
      value = overrides[d.key];
      source = 'override';
    } else if (d.key === 'output_name') {
      value = ctx.outputName;
      source = 'auto';
    } else if (d.kind === 'option') {
      value = d.defaultValue ?? '';
      source = 'default';
    } else {
      const v = autoValue(d, ctx);
      if (v) {
        value = v;
        source = 'auto';
      }
    }
    fields.push({
      key: d.key,
      kind: d.kind === 'option' ? (d.selector === 'text' || d.selector === 'date' ? 'text' : 'option') : d.kind,
      label: d.label,
      value,
      source,
      choices: d.choices,
      mandatory: d.mandatory,
    });
    if (!d.outputtable) continue;
    if (d.kind === 'option' && d.selector === 'checkbox') {
      const vals = value.split(',').map((v) => v.trim()).filter(Boolean);
      lines.push(`${d.key} = { ${vals.map(quote).join(' ')} }`);
    } else {
      const v = d.kind === 'folder' || d.kind === 'file' ? (value ? ctx.toBackendPath(value) : '') : value;
      lines.push(`${d.key} = ${quote(v)}`);
    }
  }
  return { fields, text: lines.join('\n') + '\n' };
}

/** POSIX → Wine path (Z: maps to / in every default prefix). */
export const toWinePath = (p: string) => 'Z:' + path.resolve(p).replace(/\//g, '\\');

/** ASCII-only, filesystem-safe mod name (converters choke on exotic characters). */
export function safeOutputName(s: string): string {
  const ascii = s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return (ascii || 'MegaCampaign').slice(0, 48);
}
