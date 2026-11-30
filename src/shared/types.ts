import type { GameId } from './games';

export type CampaignStatus =
  | 'active' // playing the current game
  | 'ready_to_convert' // user marked the current game as finished
  | 'awaiting_save' // conversion done, waiting for first save in the new game
  | 'concluded'; // final game finished, mega-campaign over

/** Mod entries per game. Each entry is a mod descriptor path ("mod/ugc_123.mod"), absolute path, or a name. */
export type ModsByGame = Partial<Record<GameId, string[]>>;

export interface Campaign {
  id: number;
  name: string;
  startingGame: GameId;
  currentGame: GameId;
  countryName: string;
  countryTag: string;
  createdAt: string;
  updatedAt: string;
  emblemPath: string | null;
  mods: ModsByGame;
  currentSavePath: string | null;
  status: CampaignStatus;
  notes: string;
  syncIdentity: boolean;
  /** Scan new saves automatically when they appear in the save folder. */
  autoScan: boolean;
  /** How the launcher accent colour is chosen while this campaign is active. */
  themeMode: ThemeMode;
  /** Manual accent colour (#rrggbb), used when themeMode is 'custom'. */
  themeColor: string | null;
}

export type ThemeMode = 'country' | 'custom' | 'classic';

export interface CampaignInput {
  name: string;
  startingGame: GameId;
  countryName: string;
  countryTag: string;
  emblemPath?: string | null;
  mods?: ModsByGame;
  currentSavePath?: string | null;
  notes?: string;
}

export type CampaignPatch = Partial<
  Pick<
    Campaign,
    | 'name'
    | 'countryName'
    | 'countryTag'
    | 'emblemPath'
    | 'mods'
    | 'currentSavePath'
    | 'status'
    | 'notes'
    | 'syncIdentity'
    | 'autoScan'
    | 'themeMode'
    | 'themeColor'
    | 'currentGame'
  >
>;

export interface GamePathConfig {
  game: GameId;
  installPath: string;
  /** Directory where the game writes saves (used for "scan latest save"). */
  saveDir: string;
  /** Paradox user-data directory (where dlc_load.json lives). */
  userDir: string;
  /** Exact launch command. Supports placeholders and leading VAR=value assignments. */
  launchCommand: string;
  /** Write the campaign mod list into the game's mod-load JSON before launching. */
  writeModLoad: boolean;
  /** Bump the save's mtime before launch so -continuelastsave picks it. */
  touchSaveOnLaunch: boolean;
  /** Converter that converts FROM this game to the next game in the chain. */
  converterPath: string;
  converterArgs: string;
  converterWorkdir: string;
  /** Where the converter writes its result (save file, .mod file, or mod directory). */
  converterOutput: string;
}

export interface Kpi {
  label: string;
  value: number | string;
  detail?: string;
}

export type KpiKey = 'prestige' | 'development' | 'military' | 'economy' | 'tech';

export interface SaveStats {
  game: GameId;
  format: 'text' | 'binary' | 'unknown';
  compressed: boolean;
  /** How much we managed to extract. */
  depth: 'full' | 'partial' | 'metadata-only';
  date?: string;
  countryName?: string;
  countryTag?: string;
  playerName?: string;
  gameVersion?: string;
  kpis: Partial<Record<KpiKey, Kpi>>;
  extra: { label: string; value: string | number }[];
  warnings: string[];
  fileSize: number;
  fileModified: string;
  parseMs: number;
  /** Visual identity found in the save (colours, coats of arms). */
  identity?: SaveIdentity;
}

// ---------- heraldry ----------

export type RGB = [number, number, number];

/** A colour as written in Paradox files: a named colour ("red") or explicit RGB. */
export type CoaColor = string | { rgb: RGB };

export interface CoaInstance {
  position: [number, number];
  scale: [number, number];
  rotation: number;
  depth: number;
}

export interface CoaEmblem {
  kind: 'colored' | 'textured';
  texture: string;
  colors: (CoaColor | null)[];
  instances: CoaInstance[];
}

/** Coat of arms definition (CK3 / Vic3 coat-of-arms system), unresolved. */
export interface CoaDefinition {
  pattern: string | null;
  colors: (CoaColor | null)[];
  emblems: CoaEmblem[];
}

export interface SaveIdentity {
  color?: RGB;
  color2?: RGB;
  coa?: CoaDefinition;
  houseCoa?: CoaDefinition;
  houseName?: string;
  /** HOI4 ruling ideology, used to pick flag variants (GER_fascism.tga). */
  ideology?: string;
}

/** A coat of arms with colours resolved to hex, plus a rendered image when the game textures were readable. */
export interface ResolvedCoa {
  pattern: string | null;
  colors: string[];
  emblems: { kind: 'colored' | 'textured'; texture: string; colors: string[]; instances: CoaInstance[] }[];
  /** PNG data URL composited from the game's own textures, when available. */
  image: string | null;
}

export interface HeraldryRequest {
  campaignId: number;
  game: GameId;
  tag: string;
  identity?: SaveIdentity | null;
}

export interface HeraldryInfo {
  /** Primary country colour (#rrggbb). */
  color: string | null;
  color2: string | null;
  colorSource: 'save' | 'game files' | 'flag' | null;
  /** Flag image (PNG data URL) for flag-based games (EU4, HOI4). */
  flag: string | null;
  coa: ResolvedCoa | null;
  houseCoa: ResolvedCoa | null;
  houseName: string | null;
  notes: string[];
}

export interface SaveSnapshot {
  id: number;
  campaignId: number;
  game: GameId;
  savePath: string;
  stats: SaveStats;
  timestamp: string;
}

export interface TimelineEntry {
  id: number;
  campaignId: number;
  game: GameId;
  status: 'active' | 'completed';
  startedAt: string;
  endedAt: string | null;
  countryName: string;
  countryTag: string;
  finalSavePath: string | null;
  finalStats: SaveStats | null;
}

export interface ConversionRun {
  id: number;
  campaignId: number;
  fromGame: GameId;
  toGame: GameId;
  command: string;
  cwd: string;
  exitCode: number | null;
  success: boolean;
  error: string | null;
  log: string;
  outputPath: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export type ActivityKind = 'create' | 'launch' | 'convert' | 'scan' | 'status' | 'error';

export interface ActivityEntry {
  id: number;
  campaignId: number;
  kind: ActivityKind;
  message: string;
  timestamp: string;
}

// ---------- process / IPC payloads ----------

export interface ResolvedCommand {
  /** Environment overrides parsed from leading VAR=value tokens. */
  env: Record<string, string>;
  file: string;
  args: string[];
  cwd: string;
  /** Human-readable, shell-quoted rendering. */
  display: string;
}

export interface CheckItem {
  ok: boolean;
  label: string;
  detail?: string;
  /** Warnings don't block the action. */
  severity?: 'error' | 'warning';
}

export interface LaunchResult {
  ok: boolean;
  pid?: number;
  command?: string;
  error?: string;
  logPath?: string;
  checks: CheckItem[];
}

export interface ConversionPreflight {
  fromGame: GameId;
  toGame: GameId;
  checks: CheckItem[];
  command: string | null;
  cwd: string | null;
  canRun: boolean;
}

export interface ConversionStartOptions {
  newCountryName?: string;
  newCountryTag?: string;
}

export interface ConverterOutputEvent {
  runId: number;
  stream: 'stdout' | 'stderr' | 'system';
  text: string;
}

export interface ConverterFinishedEvent {
  runId: number;
  campaignId: number;
  success: boolean;
  exitCode: number | null;
  error: string | null;
  outputPath: string | null;
  advanced: boolean;
  summary: string;
}

export interface ScanResult {
  ok: boolean;
  snapshot?: SaveSnapshot;
  error?: string;
  identityUpdated?: boolean;
}

export interface DetectedDefaults {
  steamRoots: string[];
  games: Partial<Record<GameId, Partial<GamePathConfig>>>;
}

export interface FileDialogOptions {
  title?: string;
  defaultPath?: string;
  filters?: { name: string; extensions: string[] }[];
  directory?: boolean;
}

export interface BackupInfo {
  path: string;
  size: number;
  createdAt: string;
}

export interface SaveDetectedEvent {
  campaignId: number;
  path: string;
  modified: string;
  autoScanned: boolean;
}

export interface SystemInfo {
  platform: string;
  arch: string;
  userDataDir: string;
  dbPath: string;
  logsDir: string;
  backupsDir: string;
  appVersion: string;
  electronVersion: string;
  home: string;
}
