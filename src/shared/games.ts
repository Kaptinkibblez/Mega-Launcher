// Static metadata for the four games of the mega-campaign chain.
// Shared by main + renderer, so this file must stay free of Node/DOM imports.

export const GAME_IDS = ['ck3', 'eu4', 'vic3', 'hoi4'] as const;
export type GameId = (typeof GAME_IDS)[number];

export interface GameInfo {
  id: GameId;
  name: string;
  shortName: string;
  era: string;
  years: string;
  saveExtension: string;
  steamAppId: number;
  /** Directory name under steamapps/common */
  steamDirName: string;
  /** Directory name under ~/.local/share/Paradox Interactive (native Linux builds) */
  userDirName: string;
  /** Typical executable relative to the install dir (native Linux build), if one exists */
  nativeBinary: string | null;
  /** Mod settings file the game reads from its user dir, when known */
  modLoadFile: string;
  accent: string;
}

export const GAMES: Record<GameId, GameInfo> = {
  ck3: {
    id: 'ck3',
    name: 'Crusader Kings III',
    shortName: 'CK3',
    era: 'Medieval',
    years: '867 – 1453',
    saveExtension: '.ck3',
    steamAppId: 1158310,
    steamDirName: 'Crusader Kings III',
    userDirName: 'Crusader Kings III',
    nativeBinary: 'binaries/ck3',
    modLoadFile: 'dlc_load.json',
    accent: '#c0392b',
  },
  eu4: {
    id: 'eu4',
    name: 'Europa Universalis IV',
    shortName: 'EU4',
    era: 'Early Modern',
    years: '1444 – 1821',
    saveExtension: '.eu4',
    steamAppId: 236850,
    steamDirName: 'Europa Universalis IV',
    userDirName: 'Europa Universalis IV',
    nativeBinary: 'eu4',
    modLoadFile: 'dlc_load.json',
    accent: '#2e86c1',
  },
  vic3: {
    id: 'vic3',
    name: 'Victoria 3',
    shortName: 'Vic3',
    era: 'Industrial',
    years: '1836 – 1936',
    saveExtension: '.v3',
    steamAppId: 529340,
    steamDirName: 'Victoria 3',
    userDirName: 'Victoria 3',
    nativeBinary: null, // Windows-only build; runs through Proton
    modLoadFile: 'content_load.json',
    accent: '#8e44ad',
  },
  hoi4: {
    id: 'hoi4',
    name: 'Hearts of Iron IV',
    shortName: 'HOI4',
    era: 'World War',
    years: '1936 – 1948',
    saveExtension: '.hoi4',
    steamAppId: 394360,
    steamDirName: 'Hearts of Iron IV',
    userDirName: 'Hearts of Iron IV',
    nativeBinary: 'hoi4',
    modLoadFile: 'dlc_load.json',
    accent: '#7f8c8d',
  },
};

export function isGameId(v: unknown): v is GameId {
  return typeof v === 'string' && (GAME_IDS as readonly string[]).includes(v);
}

export function nextGame(game: GameId): GameId | null {
  const i = GAME_IDS.indexOf(game);
  return i >= 0 && i < GAME_IDS.length - 1 ? GAME_IDS[i + 1] : null;
}

export function previousGame(game: GameId): GameId | null {
  const i = GAME_IDS.indexOf(game);
  return i > 0 ? GAME_IDS[i - 1] : null;
}

export function eraLabel(game: GameId): string {
  const g = GAMES[game];
  return `${g.era} – ${g.name}`;
}

export function gameFromSavePath(p: string): GameId | null {
  const lower = p.toLowerCase();
  for (const id of GAME_IDS) {
    if (lower.endsWith(GAMES[id].saveExtension)) return id;
  }
  return null;
}

/** Placeholders understood in launch commands and converter arguments. */
export const PLACEHOLDERS: { token: string; description: string }[] = [
  { token: '{save}', description: 'Absolute path of the campaign’s current save file' },
  { token: '{save_dir}', description: 'Directory containing the current save' },
  { token: '{save_name}', description: 'Save file name without extension' },
  { token: '{install}', description: 'Install path of the current game' },
  { token: '{target_install}', description: 'Install path of the next game (converters only)' },
  { token: '{output}', description: 'Configured converter output path (converters only)' },
  { token: '{mods}', description: 'Mod list for the current game (expands to one argument per mod)' },
  { token: '{tag}', description: 'Campaign country tag' },
  { token: '{country}', description: 'Campaign country name' },
  { token: '{campaign}', description: 'Campaign name' },
  { token: '{steam_app_id}', description: 'Steam App ID of the current game' },
];
