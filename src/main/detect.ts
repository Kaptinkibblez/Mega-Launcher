/**
 * Best-effort discovery of Steam libraries, game installs and save folders on Linux.
 * Nothing here is required — it only pre-fills the settings form.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GAMES, GAME_IDS, type GameId } from '../shared/games';
import type { DetectedDefaults, GamePathConfig } from '../shared/types';

const isDir = (p: string) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};

export function steamRoots(): string[] {
  const home = os.homedir();
  const candidates = [
    path.join(home, '.local/share/Steam'),
    path.join(home, '.steam/steam'),
    path.join(home, '.steam/root'),
    path.join(home, '.var/app/com.valvesoftware.Steam/.local/share/Steam'), // Flatpak
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of candidates) {
    if (!isDir(c)) continue;
    let real = c;
    try {
      real = fs.realpathSync(c);
    } catch {
      /* keep c */
    }
    if (!seen.has(real)) {
      seen.add(real);
      out.push(real);
    }
  }
  return out;
}

/** Parse libraryfolders.vdf for extra Steam library locations. */
export function steamLibraries(roots = steamRoots()): string[] {
  const libs = new Set<string>(roots);
  for (const root of roots) {
    const vdf = path.join(root, 'steamapps/libraryfolders.vdf');
    try {
      const text = fs.readFileSync(vdf, 'utf8');
      for (const m of text.matchAll(/"path"\s+"([^"]+)"/g)) {
        const p = m[1].replace(/\\\\/g, '\\');
        if (isDir(p)) libs.add(p);
      }
    } catch {
      /* no vdf */
    }
  }
  return [...libs];
}

function protonDocuments(lib: string, appId: number): string {
  return path.join(lib, 'steamapps/compatdata', String(appId), 'pfx/drive_c/users/steamuser/Documents/Paradox Interactive');
}

export function detectGame(game: GameId, libs = steamLibraries()): Partial<GamePathConfig> {
  const info = GAMES[game];
  const home = os.homedir();
  const out: Partial<GamePathConfig> = { game };

  for (const lib of libs) {
    const install = path.join(lib, 'steamapps/common', info.steamDirName);
    if (isDir(install)) {
      out.installPath = install;
      // Proton prefix user dir (Vic3, or any game the user forces through Proton)
      const protonUser = path.join(protonDocuments(lib, info.steamAppId), info.userDirName);
      if (isDir(protonUser)) out.userDir = protonUser;
      break;
    }
  }

  const nativeUser = path.join(home, '.local/share/Paradox Interactive', info.userDirName);
  if (!out.userDir && isDir(nativeUser)) out.userDir = nativeUser;
  if (!out.userDir) out.userDir = info.nativeBinary ? nativeUser : '';
  if (out.userDir) out.saveDir = path.join(out.userDir, 'save games');

  // Launch command suggestion: Steam is the most robust (DLC, achievements, Proton handled by Steam).
  out.launchCommand = `steam -applaunch ${info.steamAppId} -continuelastsave`;
  return out;
}

export function detectAll(): DetectedDefaults {
  const roots = steamRoots();
  const libs = steamLibraries(roots);
  const games: DetectedDefaults['games'] = {};
  for (const g of GAME_IDS) games[g] = detectGame(g, libs);
  return { steamRoots: roots, games };
}
