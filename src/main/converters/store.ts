/**
 * The launcher's own converter store (~/.local/share/mega-launcher/converters).
 *
 * Converters are installed here from a release archive, a folder, a copy bundled with the
 * launcher package, or (opt-in) a download of the latest GitHub release. The store keeps one
 * writable copy per install, because converters write configuration.txt and output/ next to
 * their backend — which is impossible inside a read-only AppImage.
 *
 * ParadoxGameConverters publish Windows builds only, so `.exe` backends run through Wine
 * (system wine, or the wine shipped inside a Steam Proton install). Native Linux builds
 * (e.g. compiled with the repos' build_linux.sh) run directly.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GAMES, GAME_IDS, nextGame, type GameId } from '../../shared/games';
import type { BundledConverter, ConverterSource, ConverterStoreInfo, ManagedConverter } from '../../shared/types';
import { resolveExecutable, sniffExecutable } from '../commandLine';
import type { MegaDb } from '../db';
import { steamLibraries } from '../detect';
import { UserError } from '../errors';
import { archiveKind, dirSize, extractArchive, fixExecutableBits } from './archive';
import { findConfigurationDir, readFronterConfig } from './fronter';

/** GitHub repositories of the community converters, by source game. */
export const CONVERTER_REPOS: Partial<Record<GameId, string>> = {
  ck3: 'ParadoxGameConverters/CK3ToEU4',
  eu4: 'ParadoxGameConverters/EU4ToVic3',
  vic3: 'ParadoxGameConverters/Vic3ToHoI4',
};

const GAME_NAME_TOKENS: [RegExp, GameId][] = [
  [/ck3/i, 'ck3'],
  [/eu4/i, 'eu4'],
  [/vic3|v3/i, 'vic3'],
  [/hoi4/i, 'hoi4'],
];

/** "EU4ToVic3" → ['eu4','vic3'] */
export function gamesFromName(name: string): [GameId, GameId] | null {
  const m = /(ck3|eu4|vic3|v3|hoi4)\s*to\s*(ck3|eu4|vic3|v3|hoi4)/i.exec(name);
  if (!m) return null;
  const pick = (s: string) => GAME_NAME_TOKENS.find(([re]) => re.test(s))![1];
  const from = pick(m[1]);
  const to = pick(m[2]);
  return nextGame(from) === to ? [from, to] : null;
}

export interface InspectedConverter {
  root: string;
  name: string;
  version: string;
  fromGame: GameId;
  toGame: GameId;
  exe: string;
  /** Folder the backend runs in (configuration.txt and output/ live here). */
  backendDir: string;
  configDir: string | null;
  windows: boolean;
}

function walkFiles(root: string, maxDepth: number, visit: (p: string, name: string) => void) {
  const rec = (dir: string, depth: number) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory() && depth < maxDepth && !e.name.startsWith('.')) rec(p, depth + 1);
      else if (e.isFile()) visit(p, e.name);
    }
  };
  rec(root, 0);
}

function readVersion(root: string, hint: string): string {
  let found = '';
  walkFiles(root, 4, (p, name) => {
    if (found || name !== 'version.txt') return;
    const text = fs.readFileSync(p, 'utf8');
    const v = /version\s*=\s*"?([^"\n]+)"?/i.exec(text)?.[1]?.trim();
    const n = /^\s*name\s*=\s*"?([^"\n]+)"?/im.exec(text)?.[1]?.trim();
    if (v) found = n ? `${v} ${n}` : v;
  });
  if (found) return found;
  return /-(\d+(?:\.\d+)*[A-Za-z]*)(?:-|$)/.exec(hint)?.[1] ?? '';
}

/** Work out what an extracted converter folder contains. Throws a UserError with guidance if it isn't one. */
export function inspectConverter(root: string, hint = ''): InspectedConverter {
  const configDir = findConfigurationDir(root);
  const cfg = configDir ? readFronterConfig(configDir) : {};
  const base = configDir ? path.dirname(configDir) : root;
  let backendDir = cfg.converterFolder ? path.join(base, cfg.converterFolder) : '';
  let exe = '';

  if (cfg.converterFolder && cfg.backendExePath) {
    const rel = cfg.backendExePath.replace(/\.exe$/i, '');
    // prefer a native build if present, else the Windows one
    for (const cand of [rel, `${rel}.exe`]) {
      const p = path.join(backendDir, cand);
      if (fs.existsSync(p)) {
        exe = p;
        break;
      }
    }
  }
  if (!exe) {
    // Fall back to searching for "<Something>Converter[.exe]", skipping GUI frontends
    const candidates: string[] = [];
    walkFiles(root, 4, (p, name) => {
      if (/converter(\.exe)?$/i.test(name) && !/frontend|fronter|updater/i.test(name)) candidates.push(p);
    });
    candidates.sort((a, b) => Number(a.toLowerCase().endsWith('.exe')) - Number(b.toLowerCase().endsWith('.exe')));
    exe = candidates[0] ?? '';
  }
  if (!exe) {
    throw new UserError(
      'No converter backend found (expected e.g. EU4ToVic3/EU4ToVic3Converter or …Converter.exe). Use the converter release archive, not the source code.',
    );
  }
  if (!backendDir) backendDir = path.dirname(exe);
  const name = cfg.name || path.basename(exe).replace(/Converter(\.exe)?$/i, '') || path.basename(root);
  const games =
    gamesFromName(name) ?? gamesFromName(`${cfg.sourceGame ?? ''}To${cfg.targetGame ?? ''}`) ?? gamesFromName(hint) ?? gamesFromName(path.basename(root));
  if (!games) throw new UserError(`Could not tell which games “${name}” converts between. Expected a name like CK3ToEU4.`);
  const windows = exe.toLowerCase().endsWith('.exe') && sniffExecutable(exe) !== 'elf';
  return { root, name, version: readVersion(root, hint || path.basename(root)), fromGame: games[0], toGame: games[1], exe, backendDir, configDir, windows };
}

// ---------------- Wine / Proton ----------------

export interface WineRunner {
  wine: string;
  label: string;
}

/** System wine, or the wine binary inside a Steam Proton install (Experimental preferred). */
export function detectWine(configured?: string | null): WineRunner | null {
  if (configured) {
    return fs.existsSync(configured) ? { wine: configured, label: configured } : null;
  }
  const sys = resolveExecutable('wine') ?? resolveExecutable('wine64');
  if (sys) return { wine: sys, label: `System wine (${sys})` };
  const protons: string[] = [];
  for (const lib of steamLibraries()) {
    const common = path.join(lib, 'steamapps/common');
    let names: string[] = [];
    try {
      names = fs.readdirSync(common).filter((n) => n.startsWith('Proton'));
    } catch {
      continue;
    }
    for (const n of names) {
      for (const rel of ['files/bin/wine', 'dist/bin/wine']) {
        const p = path.join(common, n, rel);
        if (fs.existsSync(p)) protons.push(p);
      }
    }
  }
  protons.sort((a, b) => Number(b.includes('Experimental')) - Number(a.includes('Experimental')) || b.localeCompare(a, undefined, { numeric: true }));
  return protons[0] ? { wine: protons[0], label: `Wine from ${path.basename(path.dirname(path.dirname(path.dirname(protons[0]))))}` } : null;
}

// ---------------- the store ----------------

export interface StoreDeps {
  db: MegaDb;
  storeDir: string;
  /** Folder of converters shipped inside the launcher package (may not exist). */
  bundledDir: string | null;
  /** HTTP fetch (Electron's net.fetch in the app, so system proxies are honoured). */
  fetch?: typeof fetch;
  githubApi?: string;
}

export type ProgressFn = (p: { stage: string; received?: number; total?: number }) => void;

export class ConverterStore {
  constructor(private deps: StoreDeps) {}

  get dir() {
    return this.deps.storeDir;
  }

  info(): ConverterStoreInfo {
    const { db } = this.deps;
    const converters = db.listConverters();
    const selected: ConverterStoreInfo['selected'] = {};
    for (const p of db.listGamePaths()) if (nextGame(p.game)) selected[p.game] = p.converterId;
    return {
      storeDir: this.dir,
      converters,
      bundled: this.listBundled(converters),
      selected,
      tools: {
        bsdtar: !!resolveExecutable('bsdtar'),
        tar: !!resolveExecutable('tar'),
        unzip: !!resolveExecutable('unzip'),
        sevenZip: !!(resolveExecutable('7z') ?? resolveExecutable('7za')),
      },
    };
  }

  listBundled(installed = this.deps.db.listConverters()): BundledConverter[] {
    const dir = this.deps.bundledDir;
    if (!dir || !fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => (e.isDirectory() || archiveKind(e.name)) && !e.name.startsWith('.'))
      .map((e) => {
        const games = gamesFromName(e.name);
        const p = path.join(dir, e.name);
        return {
          name: e.name,
          path: p,
          fromGame: games?.[0] ?? null,
          toGame: games?.[1] ?? null,
          installed: installed.some((c) => c.source === 'bundled' && c.origin === p),
        };
      });
  }

  /** Install from an archive file or a folder. */
  async install(src: string, source: ConverterSource, origin = src, onProgress?: ProgressFn): Promise<ManagedConverter> {
    if (!fs.existsSync(src)) throw new UserError(`Not found: ${src}`);
    fs.mkdirSync(this.dir, { recursive: true });
    const incoming = fs.mkdtempSync(path.join(this.dir, '.incoming-'));
    try {
      if (fs.statSync(src).isDirectory()) {
        onProgress?.({ stage: 'Copying files' });
        fs.cpSync(src, incoming, { recursive: true, preserveTimestamps: true });
      } else {
        onProgress?.({ stage: 'Extracting archive' });
        await extractArchive(src, incoming);
      }
      // unwrap a single top-level folder
      let root = incoming;
      const top = fs.readdirSync(incoming).filter((n) => !n.startsWith('.'));
      if (top.length === 1 && fs.statSync(path.join(incoming, top[0])).isDirectory()) root = path.join(incoming, top[0]);

      onProgress?.({ stage: 'Inspecting converter' });
      fixExecutableBits(root);
      const found = inspectConverter(root, path.basename(src));
      const slug = `${found.name}-${found.version || 'unversioned'}`.replace(/[^A-Za-z0-9._-]+/g, '_');
      let finalDir = path.join(this.dir, slug);
      for (let i = 2; fs.existsSync(finalDir); i++) finalDir = path.join(this.dir, `${slug}-${i}`);
      fs.renameSync(root, finalDir);
      const rel = (p: string) => path.join(finalDir, path.relative(root, p));
      const converter = this.deps.db.addConverter({
        fromGame: found.fromGame,
        toGame: found.toGame,
        name: found.name,
        version: found.version,
        dir: finalDir,
        exe: rel(found.exe),
        source,
        origin,
        sizeBytes: dirSize(finalDir),
      });
      // first converter for this step becomes the active one
      if (this.deps.db.getGamePaths(found.fromGame).converterId == null) this.deps.db.selectConverter(found.fromGame, converter.id);
      this.deps.db.setSetting(`backend_dir:${converter.id}`, rel(found.backendDir));
      onProgress?.({ stage: 'Installed' });
      return converter;
    } finally {
      fs.rmSync(incoming, { recursive: true, force: true });
    }
  }

  installBundled(name: string, onProgress?: ProgressFn): Promise<ManagedConverter> {
    const item = this.listBundled().find((b) => b.name === name);
    if (!item) throw new UserError(`Bundled converter not found: ${name}`);
    return this.install(item.path, 'bundled', item.path, onProgress);
  }

  /** Opt-in network install of the latest release from GitHub. */
  async downloadLatest(fromGame: GameId, onProgress?: ProgressFn): Promise<ManagedConverter> {
    const repo = CONVERTER_REPOS[fromGame];
    const doFetch = this.deps.fetch ?? fetch;
    if (!repo) throw new UserError(`No community converter is known for ${GAMES[fromGame].name}.`);
    const api = this.deps.githubApi ?? 'https://api.github.com';
    onProgress?.({ stage: `Checking ${repo} releases` });
    const res = await doFetch(`${api}/repos/${repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) throw new UserError(`GitHub answered ${res.status} for ${repo}. Download the release manually and use “Import archive”.`);
    const rel = (await res.json()) as { tag_name?: string; assets?: { name: string; browser_download_url: string; size: number }[] };
    const assets = rel.assets ?? [];
    const asset =
      assets.find((a) => /linux/i.test(a.name) && archiveKind(a.name)) ?? assets.find((a) => /win-x64\.zip$/i.test(a.name)) ?? assets.find((a) => archiveKind(a.name));
    if (!asset) throw new UserError(`Release ${rel.tag_name ?? ''} of ${repo} has no downloadable archive.`);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mega-dl-'));
    const file = path.join(tmpDir, asset.name);
    try {
      const dl = await doFetch(asset.browser_download_url);
      if (!dl.ok || !dl.body) throw new UserError(`Download failed (${dl.status}) for ${asset.name}.`);
      const total = Number(dl.headers.get('content-length')) || asset.size || 0;
      const out = fs.createWriteStream(file);
      let received = 0;
      const reader = dl.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.length;
        if (!out.write(value)) await new Promise<void>((r) => out.once('drain', () => r()));
        onProgress?.({ stage: `Downloading ${asset.name}`, received, total });
      }
      await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));
      return await this.install(file, 'downloaded', asset.browser_download_url, onProgress);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  remove(id: number) {
    const c = this.deps.db.getConverter(id);
    if (!c) return;
    const root = path.resolve(this.dir);
    const target = path.resolve(c.dir);
    // never delete anything outside the store
    if (target.startsWith(root + path.sep) && target !== root) fs.rmSync(target, { recursive: true, force: true });
    this.deps.db.deleteConverter(id);
    this.deps.db.setSetting(`backend_dir:${id}`, null);
    // fall back to another installed converter for that step, if any
    const p = this.deps.db.getGamePaths(c.fromGame);
    if (p.converterId == null) {
      const other = this.deps.db.listConverters().find((x) => x.fromGame === c.fromGame);
      if (other) this.deps.db.selectConverter(c.fromGame, other.id);
    }
  }

  backendDir(c: ManagedConverter): string {
    return this.deps.db.getSetting(`backend_dir:${c.id}`) ?? path.dirname(c.exe);
  }

  wine(): WineRunner | null {
    return detectWine(this.deps.db.getSetting('wine_path'));
  }

  winePrefix(): string {
    return path.join(this.dir, '.wineprefix');
  }

  /** Has the private prefix been initialised with the current Wine? */
  wineReady(): boolean {
    const w = this.wine();
    return !!w && this.deps.db.getSetting('wine_prefix_ready') === w.wine && fs.existsSync(path.join(this.winePrefix(), 'system.reg'));
  }

  /**
   * Create/upgrade the private Wine prefix up front (wineboot -u). The first boot takes a
   * minute or so; doing it here keeps the first conversion from looking frozen.
   */
  prepareWine(onProgress?: ProgressFn): Promise<{ ok: boolean; log: string }> {
    const w = this.wine();
    if (!w) return Promise.reject(new UserError('No Wine found — install wine (sudo pacman -S wine) or Proton in Steam.'));
    fs.mkdirSync(this.winePrefix(), { recursive: true });
    onProgress?.({ stage: 'Initialising the Wine prefix (first time can take a minute)…' });
    return new Promise((resolve) => {
      const child = spawn(w.wine, ['wineboot', '-u'], { env: { ...process.env, ...wineEnv(this.winePrefix()) }, stdio: ['ignore', 'pipe', 'pipe'] });
      let log = '';
      const add = (d: Buffer) => {
        log = (log + d.toString()).slice(-20000);
      };
      child.stdout.on('data', add);
      child.stderr.on('data', add);
      const timer = setTimeout(() => child.kill('SIGKILL'), 5 * 60_000);
      child.on('error', (e) => {
        clearTimeout(timer);
        resolve({ ok: false, log: e.message });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        const ok = code === 0 && fs.existsSync(path.join(this.winePrefix(), 'system.reg'));
        if (ok) this.deps.db.setSetting('wine_prefix_ready', w.wine);
        resolve({ ok, log });
      });
    });
  }
}

/**
 * Environment for running converters under Wine: private prefix, quiet logs, and no
 * Mono/Gecko installer pop-ups or menu entries (the converters need neither).
 */
export function wineEnv(prefix: string): Record<string, string> {
  return {
    WINEPREFIX: prefix,
    WINEDEBUG: '-all',
    WINEDLLOVERRIDES: 'mscoree,mshtml=;winemenubuilder.exe=d',
  };
}

export function defaultStoreDir(): string {
  const base = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share');
  return process.env.MEGA_CONVERTER_STORE || path.join(base, 'mega-launcher', 'converters');
}

export const SUPPORTED_STEPS = GAME_IDS.filter((g) => nextGame(g));
