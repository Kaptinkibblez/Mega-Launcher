import BetterSqlite3 from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { GAME_IDS, isGameId, type GameId } from '../shared/games';
import { REALM_FONTS } from '../shared/realmFonts';
import type {
  ActivityEntry,
  BackupInfo,
  ActivityKind,
  ArchivedSave,
  CampaignSummary,
  EraRecap,
  PlaytimeByGame,
  Campaign,
  CampaignInput,
  CampaignPatch,
  CampaignStatus,
  ConversionRun,
  GamePathConfig,
  ManagedConverter,
  ModsByGame,
  SaveSnapshot,
  SaveStats,
  ThemeMode,
  TimelineEntry,
} from '../shared/types';
import { UserError } from './errors';

/**
 * Schema migrations, applied in order and tracked with PRAGMA user_version.
 * Never edit a released migration — append a new one.
 */
export const MIGRATIONS: string[] = [
  // v1 — core model
  `
  CREATE TABLE campaigns (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    name              TEXT NOT NULL,
    starting_game     TEXT NOT NULL,
    current_game      TEXT NOT NULL,
    country_name      TEXT NOT NULL DEFAULT '',
    country_tag       TEXT NOT NULL DEFAULT '',
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL,
    emblem_path       TEXT,
    mods_json         TEXT NOT NULL DEFAULT '{}',
    current_save_path TEXT,
    status            TEXT NOT NULL DEFAULT 'active',
    notes             TEXT NOT NULL DEFAULT '',
    sync_identity     INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE save_snapshots (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    game        TEXT NOT NULL,
    save_path   TEXT NOT NULL,
    stats_json  TEXT NOT NULL,
    timestamp   TEXT NOT NULL
  );
  CREATE INDEX idx_snapshots_campaign ON save_snapshots(campaign_id, timestamp DESC);

  CREATE TABLE game_paths (
    game                 TEXT PRIMARY KEY,
    install_path         TEXT NOT NULL DEFAULT '',
    save_dir             TEXT NOT NULL DEFAULT '',
    user_dir             TEXT NOT NULL DEFAULT '',
    launch_command       TEXT NOT NULL DEFAULT '',
    write_mod_load       INTEGER NOT NULL DEFAULT 0,
    touch_save_on_launch INTEGER NOT NULL DEFAULT 0,
    converter_path       TEXT NOT NULL DEFAULT '',
    converter_args       TEXT NOT NULL DEFAULT '',
    converter_workdir    TEXT NOT NULL DEFAULT '',
    converter_output     TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE timeline (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id      INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    game             TEXT NOT NULL,
    status           TEXT NOT NULL DEFAULT 'active',
    started_at       TEXT NOT NULL,
    ended_at         TEXT,
    country_name     TEXT NOT NULL DEFAULT '',
    country_tag      TEXT NOT NULL DEFAULT '',
    final_save_path  TEXT,
    final_stats_json TEXT
  );
  CREATE INDEX idx_timeline_campaign ON timeline(campaign_id, id);

  CREATE TABLE conversion_runs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    from_game   TEXT NOT NULL,
    to_game     TEXT NOT NULL,
    command     TEXT NOT NULL,
    cwd         TEXT NOT NULL DEFAULT '',
    exit_code   INTEGER,
    success     INTEGER NOT NULL DEFAULT 0,
    error       TEXT,
    log         TEXT NOT NULL DEFAULT '',
    output_path TEXT,
    started_at  TEXT NOT NULL,
    finished_at TEXT
  );
  CREATE INDEX idx_conversions_campaign ON conversion_runs(campaign_id, id DESC);

  CREATE TABLE activity (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    kind        TEXT NOT NULL,
    message     TEXT NOT NULL,
    timestamp   TEXT NOT NULL
  );
  CREATE INDEX idx_activity_campaign ON activity(campaign_id, id DESC);
  `,
  // v2 — opt-in automatic scanning of new saves
  `ALTER TABLE campaigns ADD COLUMN auto_scan INTEGER NOT NULL DEFAULT 0;`,
  // v3 — launcher theme follows the campaign's country colours
  `ALTER TABLE campaigns ADD COLUMN theme_mode TEXT NOT NULL DEFAULT 'country';
   ALTER TABLE campaigns ADD COLUMN theme_color TEXT;`,
  // v4 — converters installed into the launcher's own store
  `CREATE TABLE converters (
     id             INTEGER PRIMARY KEY AUTOINCREMENT,
     from_game      TEXT NOT NULL,
     to_game        TEXT NOT NULL,
     name           TEXT NOT NULL,
     version        TEXT NOT NULL DEFAULT '',
     dir            TEXT NOT NULL,
     exe            TEXT NOT NULL,
     source         TEXT NOT NULL,
     origin         TEXT NOT NULL DEFAULT '',
     installed_at   TEXT NOT NULL,
     size_bytes     INTEGER NOT NULL DEFAULT 0,
     overrides_json TEXT NOT NULL DEFAULT '{}'
   );
   ALTER TABLE game_paths ADD COLUMN converter_id INTEGER REFERENCES converters(id) ON DELETE SET NULL;
   CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
  // v5 — per-campaign realm-name lettering override
  `ALTER TABLE campaigns ADD COLUMN title_font TEXT;`,
  // v6 — archived saves and tracked play sessions
  `CREATE TABLE save_archive (
     id            INTEGER PRIMARY KEY AUTOINCREMENT,
     campaign_id   INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
     game          TEXT NOT NULL,
     original_path TEXT NOT NULL,
     archived_path TEXT NOT NULL,
     reason        TEXT NOT NULL,
     size_bytes    INTEGER NOT NULL DEFAULT 0,
     game_date     TEXT,
     created_at    TEXT NOT NULL
   );
   CREATE INDEX idx_archive_campaign ON save_archive(campaign_id, id DESC);
   CREATE TABLE play_sessions (
     id          INTEGER PRIMARY KEY AUTOINCREMENT,
     campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
     game        TEXT NOT NULL,
     started_at  TEXT NOT NULL,
     last_seen   TEXT NOT NULL,
     ended       INTEGER NOT NULL DEFAULT 0
   );
   CREATE INDEX idx_sessions_campaign ON play_sessions(campaign_id, game);`,
];

const THEME_MODES: ThemeMode[] = ['country', 'custom', 'classic'];
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

const BACKUP_KEEP = 10;

const CAMPAIGN_STATUSES: CampaignStatus[] = ['active', 'ready_to_convert', 'awaiting_save', 'concluded'];

const now = () => new Date().toISOString();

/** Country tags are upper-case (SWE, GER); CK3 title keys (k_denmark) keep their case. */
export function normalizeTag(tag: string | undefined | null): string {
  const t = (tag ?? '').trim();
  return /^[ekdcbh]_/i.test(t) ? t.toLowerCase() : t.toUpperCase();
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function sanitizeMods(mods: unknown): ModsByGame {
  const out: ModsByGame = {};
  if (!mods || typeof mods !== 'object') return out;
  for (const [k, v] of Object.entries(mods as Record<string, unknown>)) {
    if (!isGameId(k) || !Array.isArray(v)) continue;
    out[k] = v.filter((m): m is string => typeof m === 'string' && m.trim() !== '').map((m) => m.trim());
  }
  return out;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

function rowToCampaign(r: Row): Campaign {
  return {
    id: r.id,
    name: r.name,
    startingGame: r.starting_game,
    currentGame: r.current_game,
    countryName: r.country_name,
    countryTag: r.country_tag,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    emblemPath: r.emblem_path ?? null,
    mods: sanitizeMods(parseJson(r.mods_json, {})),
    currentSavePath: r.current_save_path ?? null,
    status: CAMPAIGN_STATUSES.includes(r.status) ? r.status : 'active',
    notes: r.notes ?? '',
    syncIdentity: !!r.sync_identity,
    autoScan: !!r.auto_scan,
    themeMode: THEME_MODES.includes(r.theme_mode) ? r.theme_mode : 'country',
    themeColor: typeof r.theme_color === 'string' && HEX_COLOR.test(r.theme_color) ? r.theme_color.toLowerCase() : null,
    titleFont: typeof r.title_font === 'string' && REALM_FONTS[r.title_font] ? r.title_font : null,
  };
}

function rowToPaths(r: Row): GamePathConfig {
  return {
    game: r.game,
    installPath: r.install_path,
    saveDir: r.save_dir,
    userDir: r.user_dir,
    launchCommand: r.launch_command,
    writeModLoad: !!r.write_mod_load,
    touchSaveOnLaunch: !!r.touch_save_on_launch,
    converterPath: r.converter_path,
    converterArgs: r.converter_args,
    converterWorkdir: r.converter_workdir,
    converterOutput: r.converter_output,
    converterId: r.converter_id ?? null,
  };
}

function rowToConverter(r: Row): ManagedConverter {
  return {
    id: r.id,
    fromGame: r.from_game,
    toGame: r.to_game,
    name: r.name,
    version: r.version,
    dir: r.dir,
    exe: r.exe,
    source: r.source,
    origin: r.origin,
    installedAt: r.installed_at,
    sizeBytes: r.size_bytes,
    overrides: parseJson<Record<string, string>>(r.overrides_json, {}),
  };
}

function rowToSnapshot(r: Row): SaveSnapshot {
  return {
    id: r.id,
    campaignId: r.campaign_id,
    game: r.game,
    savePath: r.save_path,
    stats: parseJson<SaveStats>(r.stats_json, {
      game: r.game,
      format: 'unknown',
      compressed: false,
      depth: 'metadata-only',
      kpis: {},
      extra: [],
      warnings: ['Snapshot data was unreadable'],
      fileSize: 0,
      fileModified: r.timestamp,
      parseMs: 0,
    }),
    timestamp: r.timestamp,
  };
}

function rowToTimeline(r: Row): TimelineEntry {
  return {
    id: r.id,
    campaignId: r.campaign_id,
    game: r.game,
    status: r.status === 'completed' ? 'completed' : 'active',
    startedAt: r.started_at,
    endedAt: r.ended_at ?? null,
    countryName: r.country_name,
    countryTag: r.country_tag,
    finalSavePath: r.final_save_path ?? null,
    finalStats: parseJson<SaveStats | null>(r.final_stats_json, null),
  };
}

function rowToRun(r: Row): ConversionRun {
  return {
    id: r.id,
    campaignId: r.campaign_id,
    fromGame: r.from_game,
    toGame: r.to_game,
    command: r.command,
    cwd: r.cwd,
    exitCode: r.exit_code ?? null,
    success: !!r.success,
    error: r.error ?? null,
    log: r.log ?? '',
    outputPath: r.output_path ?? null,
    startedAt: r.started_at,
    finishedAt: r.finished_at ?? null,
  };
}

export class MegaDb {
  readonly db: BetterSqlite3.Database;

  constructor(readonly file: string) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new BetterSqlite3(file);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('busy_timeout = 3000');
    this.migrate();
    this.ensureGameRows();
  }

  close() {
    this.db.close();
  }

  get schemaVersion(): number {
    return this.db.pragma('user_version', { simple: true }) as number;
  }

  get backupsDir(): string {
    return path.join(path.dirname(this.file), 'backups');
  }

  /** Consistent snapshot of the live database (VACUUM INTO works while the DB is open). */
  backup(label = 'manual'): BackupInfo {
    if (this.file === ':memory:') throw new UserError('In-memory databases cannot be backed up.');
    fs.mkdirSync(this.backupsDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const target = path.join(this.backupsDir, `megacampaign-${stamp}-${label}.db`);
    this.db.prepare('VACUUM INTO ?').run(target);
    this.pruneBackups();
    const st = fs.statSync(target);
    return { path: target, size: st.size, createdAt: st.mtime.toISOString() };
  }

  listBackups(): BackupInfo[] {
    try {
      return fs
        .readdirSync(this.backupsDir)
        .filter((f) => /^megacampaign-.*\.db$/.test(f))
        .map((f) => {
          const p = path.join(this.backupsDir, f);
          const st = fs.statSync(p);
          return { path: p, size: st.size, createdAt: st.mtime.toISOString() };
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    } catch {
      return [];
    }
  }

  /** Back up at most once per `minIntervalMs`; called at startup. Never throws. */
  backupIfStale(minIntervalMs = 24 * 3600 * 1000): BackupInfo | null {
    if (this.file === ':memory:') return null;
    try {
      const latest = this.listBackups()[0];
      if (latest && Date.now() - new Date(latest.createdAt).getTime() < minIntervalMs) return null;
      const hasData = (this.db.prepare('SELECT COUNT(*) AS n FROM campaigns').get() as { n: number }).n > 0;
      return hasData ? this.backup('daily') : null;
    } catch (e) {
      console.warn('[db] automatic backup failed:', e);
      return null;
    }
  }

  private pruneBackups() {
    for (const b of this.listBackups().slice(BACKUP_KEEP)) {
      try {
        fs.unlinkSync(b.path);
      } catch {
        /* ignore */
      }
    }
  }

  private migrate() {
    const current = this.schemaVersion;
    if (current > MIGRATIONS.length) {
      throw new Error(
        `Database schema v${current} is newer than this build supports (v${MIGRATIONS.length}). Update Mega Launcher.`,
      );
    }
    if (current > 0 && current < MIGRATIONS.length && this.file !== ':memory:') {
      this.backup(`pre-v${MIGRATIONS.length}`);
    }
    for (let v = current; v < MIGRATIONS.length; v++) {
      const tx = this.db.transaction(() => {
        this.db.exec(MIGRATIONS[v]);
        this.db.pragma(`user_version = ${v + 1}`);
      });
      tx();
    }
  }

  private ensureGameRows() {
    const ins = this.db.prepare('INSERT OR IGNORE INTO game_paths (game) VALUES (?)');
    for (const g of GAME_IDS) ins.run(g);
  }

  // ---------------- campaigns ----------------

  listCampaigns(): Campaign[] {
    return this.db
      .prepare('SELECT * FROM campaigns ORDER BY updated_at DESC')
      .all()
      .map((r) => rowToCampaign(r as Row));
  }

  getCampaign(id: number): Campaign | null {
    const r = this.db.prepare('SELECT * FROM campaigns WHERE id = ?').get(id) as Row | undefined;
    return r ? rowToCampaign(r) : null;
  }

  requireCampaign(id: number): Campaign {
    const c = this.getCampaign(id);
    if (!c) throw new UserError(`Campaign #${id} no longer exists.`);
    return c;
  }

  createCampaign(input: CampaignInput): Campaign {
    const name = input.name?.trim();
    if (!name) throw new UserError('Campaign name is required.');
    if (!isGameId(input.startingGame)) throw new UserError('Pick a valid starting game.');
    const ts = now();
    const create = this.db.transaction(() => {
      const info = this.db
        .prepare(
          `INSERT INTO campaigns
           (name, starting_game, current_game, country_name, country_tag, created_at, updated_at,
            emblem_path, mods_json, current_save_path, status, notes)
           VALUES (@name, @game, @game, @countryName, @countryTag, @ts, @ts, @emblem, @mods, @save, 'active', @notes)`,
        )
        .run({
          name,
          game: input.startingGame,
          countryName: input.countryName?.trim() ?? '',
          countryTag: normalizeTag(input.countryTag),
          ts,
          emblem: input.emblemPath || null,
          mods: JSON.stringify(sanitizeMods(input.mods ?? {})),
          save: input.currentSavePath || null,
          notes: input.notes ?? '',
        });
      const id = Number(info.lastInsertRowid);
      this.db
        .prepare(
          `INSERT INTO timeline (campaign_id, game, status, started_at, country_name, country_tag)
           VALUES (?, ?, 'active', ?, ?, ?)`,
        )
        .run(id, input.startingGame, ts, input.countryName?.trim() ?? '', normalizeTag(input.countryTag));
      this.addActivity(id, 'create', `Mega-campaign founded in ${input.startingGame.toUpperCase()}`);
      return id;
    });
    return this.requireCampaign(create());
  }

  updateCampaign(id: number, patch: CampaignPatch): Campaign {
    const existing = this.requireCampaign(id);
    const next: Campaign = { ...existing };
    if (patch.name !== undefined) {
      if (!patch.name.trim()) throw new UserError('Campaign name cannot be empty.');
      next.name = patch.name.trim();
    }
    if (patch.countryName !== undefined) next.countryName = patch.countryName.trim();
    if (patch.countryTag !== undefined) next.countryTag = normalizeTag(patch.countryTag);
    if (patch.emblemPath !== undefined) next.emblemPath = patch.emblemPath || null;
    if (patch.mods !== undefined) next.mods = sanitizeMods(patch.mods);
    if (patch.currentSavePath !== undefined) next.currentSavePath = patch.currentSavePath || null;
    if (patch.notes !== undefined) next.notes = patch.notes;
    if (patch.syncIdentity !== undefined) next.syncIdentity = !!patch.syncIdentity;
    if (patch.autoScan !== undefined) next.autoScan = !!patch.autoScan;
    if (patch.themeMode !== undefined) {
      if (!THEME_MODES.includes(patch.themeMode)) throw new UserError(`Unknown theme mode ${patch.themeMode}`);
      next.themeMode = patch.themeMode;
    }
    if (patch.titleFont !== undefined) {
      if (patch.titleFont !== null && !REALM_FONTS[patch.titleFont]) throw new UserError(`Unknown font ${patch.titleFont}`);
      next.titleFont = patch.titleFont;
    }
    if (patch.themeColor !== undefined) {
      if (patch.themeColor !== null && !HEX_COLOR.test(patch.themeColor)) throw new UserError('Theme colour must look like #1a426f.');
      next.themeColor = patch.themeColor ? patch.themeColor.toLowerCase() : null;
    }
    if (patch.status !== undefined) {
      if (!CAMPAIGN_STATUSES.includes(patch.status)) throw new UserError(`Unknown status ${patch.status}`);
      next.status = patch.status;
    }
    if (patch.currentGame !== undefined) {
      if (!isGameId(patch.currentGame)) throw new UserError('Invalid game');
      next.currentGame = patch.currentGame;
    }
    this.db
      .prepare(
        `UPDATE campaigns SET name=@name, country_name=@countryName, country_tag=@countryTag,
           emblem_path=@emblemPath, mods_json=@mods, current_save_path=@save, notes=@notes,
           sync_identity=@sync, auto_scan=@autoScan, theme_mode=@themeMode, theme_color=@themeColor, title_font=@titleFont, status=@status, current_game=@game, updated_at=@ts
         WHERE id=@id`,
      )
      .run({
        id,
        name: next.name,
        countryName: next.countryName,
        countryTag: next.countryTag,
        emblemPath: next.emblemPath,
        mods: JSON.stringify(next.mods),
        save: next.currentSavePath,
        notes: next.notes,
        sync: next.syncIdentity ? 1 : 0,
        autoScan: next.autoScan ? 1 : 0,
        themeMode: next.themeMode,
        themeColor: next.themeColor,
        titleFont: next.titleFont,
        status: next.status,
        game: next.currentGame,
        ts: now(),
      });
    // keep the active timeline entry's identity in sync
    if (patch.countryName !== undefined || patch.countryTag !== undefined) {
      this.db
        .prepare(`UPDATE timeline SET country_name=?, country_tag=? WHERE campaign_id=? AND status='active'`)
        .run(next.countryName, next.countryTag, id);
    }
    return this.requireCampaign(id);
  }

  deleteCampaign(id: number) {
    this.db.prepare('DELETE FROM campaigns WHERE id = ?').run(id);
  }

  /**
   * Atomically hand the campaign over to the next game after a successful conversion:
   * closes the active timeline entry, opens a new one, and updates the campaign row.
   */
  advanceCampaign(
    id: number,
    args: {
      toGame: GameId;
      finalSavePath: string | null;
      finalStats: SaveStats | null;
      newSavePath: string | null;
      newCountryName?: string;
      newCountryTag?: string;
      addMods?: string[];
    },
  ): Campaign {
    const c = this.requireCampaign(id);
    const ts = now();
    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE timeline SET status='completed', ended_at=?, final_save_path=?, final_stats_json=?
           WHERE campaign_id=? AND status='active'`,
        )
        .run(ts, args.finalSavePath, args.finalStats ? JSON.stringify(args.finalStats) : null, id);
      const countryName = args.newCountryName?.trim() || c.countryName;
      const countryTag = normalizeTag(args.newCountryTag?.trim() || c.countryTag);
      this.db
        .prepare(
          `INSERT INTO timeline (campaign_id, game, status, started_at, country_name, country_tag)
           VALUES (?, ?, 'active', ?, ?, ?)`,
        )
        .run(id, args.toGame, ts, countryName, countryTag);
      const mods = { ...c.mods };
      if (args.addMods?.length) {
        const list = mods[args.toGame] ?? [];
        for (const m of args.addMods) if (!list.includes(m)) list.push(m);
        mods[args.toGame] = list;
      }
      this.db
        .prepare(
          `UPDATE campaigns SET current_game=?, current_save_path=?, status=?, country_name=?, country_tag=?,
             mods_json=?, updated_at=? WHERE id=?`,
        )
        .run(
          args.toGame,
          args.newSavePath,
          args.newSavePath ? 'active' : 'awaiting_save',
          countryName,
          countryTag,
          JSON.stringify(mods),
          ts,
          id,
        );
    });
    tx();
    return this.requireCampaign(id);
  }

  // ---------------- game paths ----------------

  listGamePaths(): GamePathConfig[] {
    const rows = this.db.prepare('SELECT * FROM game_paths').all() as Row[];
    const byGame = new Map(rows.map((r) => [r.game, rowToPaths(r)]));
    return GAME_IDS.map((g) => byGame.get(g)!).filter(Boolean);
  }

  getGamePaths(game: GameId): GamePathConfig {
    const r = this.db.prepare('SELECT * FROM game_paths WHERE game = ?').get(game) as Row;
    return rowToPaths(r);
  }

  saveGamePaths(cfg: GamePathConfig): GamePathConfig {
    if (!isGameId(cfg.game)) throw new UserError('Invalid game');
    const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    this.db
      .prepare(
        `INSERT INTO game_paths (game, install_path, save_dir, user_dir, launch_command, write_mod_load,
           touch_save_on_launch, converter_path, converter_args, converter_workdir, converter_output, converter_id)
         VALUES (@game, @install, @saveDir, @userDir, @launch, @wml, @touch, @conv, @convArgs, @convCwd, @convOut, @convId)
         ON CONFLICT(game) DO UPDATE SET install_path=excluded.install_path, save_dir=excluded.save_dir,
           user_dir=excluded.user_dir, launch_command=excluded.launch_command,
           write_mod_load=excluded.write_mod_load, touch_save_on_launch=excluded.touch_save_on_launch,
           converter_path=excluded.converter_path, converter_args=excluded.converter_args,
           converter_workdir=excluded.converter_workdir, converter_output=excluded.converter_output,
           converter_id=excluded.converter_id`,
      )
      .run({
        game: cfg.game,
        install: s(cfg.installPath),
        saveDir: s(cfg.saveDir),
        userDir: s(cfg.userDir),
        launch: s(cfg.launchCommand),
        wml: cfg.writeModLoad ? 1 : 0,
        touch: cfg.touchSaveOnLaunch ? 1 : 0,
        conv: s(cfg.converterPath),
        convArgs: typeof cfg.converterArgs === 'string' ? cfg.converterArgs.trim() : '',
        convCwd: s(cfg.converterWorkdir),
        convOut: s(cfg.converterOutput),
        convId: cfg.converterId && this.getConverter(cfg.converterId) ? cfg.converterId : null,
      });
    return this.getGamePaths(cfg.game);
  }

  // ---------------- app settings ----------------

  getSetting(key: string): string | null {
    const r = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    return r?.value ?? null;
  }

  setSetting(key: string, value: string | null) {
    if (value === null || value === '') this.db.prepare('DELETE FROM settings WHERE key = ?').run(key);
    else this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  // ---------------- converter store ----------------

  addConverter(c: Omit<ManagedConverter, 'id' | 'installedAt' | 'overrides'>): ManagedConverter {
    const info = this.db
      .prepare(
        `INSERT INTO converters (from_game, to_game, name, version, dir, exe, source, origin, installed_at, size_bytes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(c.fromGame, c.toGame, c.name, c.version, c.dir, c.exe, c.source, c.origin, now(), c.sizeBytes);
    return this.getConverter(Number(info.lastInsertRowid))!;
  }

  getConverter(id: number): ManagedConverter | null {
    const r = this.db.prepare('SELECT * FROM converters WHERE id = ?').get(id) as Row | undefined;
    return r ? rowToConverter(r) : null;
  }

  listConverters(): ManagedConverter[] {
    return (this.db.prepare('SELECT * FROM converters ORDER BY from_game, id DESC').all() as Row[]).map(rowToConverter);
  }

  setConverterOverrides(id: number, overrides: Record<string, string>): ManagedConverter {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(overrides ?? {})) if (typeof v === 'string' && /^[\w.-]+$/.test(k)) clean[k] = v;
    this.db.prepare('UPDATE converters SET overrides_json = ? WHERE id = ?').run(JSON.stringify(clean), id);
    const c = this.getConverter(id);
    if (!c) throw new UserError('Converter not found.');
    return c;
  }

  deleteConverter(id: number) {
    this.db.prepare('DELETE FROM converters WHERE id = ?').run(id);
  }

  /** Choose which managed converter a source game uses (null → custom command). */
  selectConverter(game: GameId, id: number | null) {
    this.db.prepare('UPDATE game_paths SET converter_id = ? WHERE game = ?').run(id, game);
  }

  // ---------------- snapshots ----------------

  // ---------------- save archive ----------------

  addArchivedSave(a: Omit<ArchivedSave, 'id' | 'createdAt'>): ArchivedSave {
    const info = this.db
      .prepare(
        `INSERT INTO save_archive (campaign_id, game, original_path, archived_path, reason, size_bytes, game_date, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(a.campaignId, a.game, a.originalPath, a.archivedPath, a.reason, a.sizeBytes, a.gameDate, now());
    return this.listArchivedSaves(a.campaignId).find((x) => x.id === Number(info.lastInsertRowid))!;
  }

  listArchivedSaves(campaignId: number): ArchivedSave[] {
    return (this.db.prepare('SELECT * FROM save_archive WHERE campaign_id = ? ORDER BY id DESC').all(campaignId) as Row[]).map((r) => ({
      id: r.id,
      campaignId: r.campaign_id,
      game: r.game,
      originalPath: r.original_path,
      archivedPath: r.archived_path,
      reason: r.reason === 'conversion' ? 'conversion' : 'manual',
      sizeBytes: r.size_bytes,
      gameDate: r.game_date ?? null,
      createdAt: r.created_at,
    }));
  }

  // ---------------- play sessions ----------------

  startSession(campaignId: number, game: GameId, at = now()): number {
    const info = this.db
      .prepare('INSERT INTO play_sessions (campaign_id, game, started_at, last_seen) VALUES (?, ?, ?, ?)')
      .run(campaignId, game, at, at);
    return Number(info.lastInsertRowid);
  }

  touchSession(id: number, at = now()) {
    this.db.prepare('UPDATE play_sessions SET last_seen = ? WHERE id = ? AND ended = 0').run(at, id);
  }

  endSession(id: number, at = now()) {
    this.db.prepare('UPDATE play_sessions SET last_seen = ?, ended = 1 WHERE id = ? AND ended = 0').run(at, id);
  }

  /** Sessions left open by a crash or power loss end at their last heartbeat. */
  closeDanglingSessions() {
    this.db.prepare('UPDATE play_sessions SET ended = 1 WHERE ended = 0').run();
  }

  /** Seconds played per game for a campaign. */
  playtime(campaignId: number): PlaytimeByGame {
    const rows = this.db
      .prepare(
        `SELECT game, SUM(MAX(0, strftime('%s', last_seen) - strftime('%s', started_at))) AS secs
         FROM play_sessions WHERE campaign_id = ? GROUP BY game`,
      )
      .all(campaignId) as { game: GameId; secs: number }[];
    const out: PlaytimeByGame = {};
    for (const r of rows) out[r.game] = r.secs ?? 0;
    return out;
  }

  /** Everything the clock, era recaps and chronicle need, in one pass. */
  campaignSummary(campaignId: number): CampaignSummary {
    const playtime = this.playtime(campaignId);
    const rows = (this.db.prepare('SELECT * FROM save_snapshots WHERE campaign_id = ? ORDER BY id ASC').all(campaignId) as Row[]).map(rowToSnapshot);
    const dated = rows.filter((r) => r.stats.date);
    const eras: EraRecap[] = this.listTimeline(campaignId).map((t) => {
      const mine = rows.filter((r) => r.game === t.game);
      const datedMine = mine.filter((r) => r.stats.date);
      return {
        timelineId: t.id,
        game: t.game,
        firstDate: datedMine[0]?.stats.date ?? null,
        lastDate: datedMine[datedMine.length - 1]?.stats.date ?? null,
        first: mine[0]?.stats ?? null,
        last: mine[mine.length - 1]?.stats ?? null,
        seconds: playtime[t.game] ?? 0,
        scans: mine.length,
      };
    });
    const archived = this.db.prepare('SELECT COUNT(*) AS n FROM save_archive WHERE campaign_id = ?').get(campaignId) as { n: number };
    return {
      playtime,
      totalSeconds: Object.values(playtime).reduce((a, b) => a + (b ?? 0), 0),
      firstDate: dated[0]?.stats.date ?? null,
      latestDate: dated[dated.length - 1]?.stats.date ?? null,
      eras,
      archivedSaves: archived.n,
    };
  }

  addSnapshot(campaignId: number, game: GameId, savePath: string, stats: SaveStats): SaveSnapshot {
    const info = this.db
      .prepare('INSERT INTO save_snapshots (campaign_id, game, save_path, stats_json, timestamp) VALUES (?, ?, ?, ?, ?)')
      .run(campaignId, game, savePath, JSON.stringify(stats), now());
    const r = this.db.prepare('SELECT * FROM save_snapshots WHERE id = ?').get(info.lastInsertRowid) as Row;
    return rowToSnapshot(r);
  }

  listSnapshots(campaignId: number, limit = 50): SaveSnapshot[] {
    return (
      this.db
        .prepare('SELECT * FROM save_snapshots WHERE campaign_id = ? ORDER BY id DESC LIMIT ?')
        .all(campaignId, limit) as Row[]
    ).map(rowToSnapshot);
  }

  latestSnapshot(campaignId: number, game?: GameId): SaveSnapshot | null {
    const r = (
      game
        ? this.db
            .prepare('SELECT * FROM save_snapshots WHERE campaign_id = ? AND game = ? ORDER BY id DESC LIMIT 1')
            .get(campaignId, game)
        : this.db.prepare('SELECT * FROM save_snapshots WHERE campaign_id = ? ORDER BY id DESC LIMIT 1').get(campaignId)
    ) as Row | undefined;
    return r ? rowToSnapshot(r) : null;
  }

  // ---------------- timeline ----------------

  listTimeline(campaignId: number): TimelineEntry[] {
    return (this.db.prepare('SELECT * FROM timeline WHERE campaign_id = ? ORDER BY id').all(campaignId) as Row[]).map(
      rowToTimeline,
    );
  }

  // ---------------- conversions ----------------

  startConversionRun(campaignId: number, fromGame: GameId, toGame: GameId, command: string, cwd: string): number {
    const info = this.db
      .prepare(
        `INSERT INTO conversion_runs (campaign_id, from_game, to_game, command, cwd, started_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(campaignId, fromGame, toGame, command, cwd, now());
    return Number(info.lastInsertRowid);
  }

  finishConversionRun(
    runId: number,
    r: { exitCode: number | null; success: boolean; error: string | null; log: string; outputPath: string | null },
  ) {
    this.db
      .prepare(
        `UPDATE conversion_runs SET exit_code=?, success=?, error=?, log=?, output_path=?, finished_at=? WHERE id=?`,
      )
      .run(r.exitCode, r.success ? 1 : 0, r.error, r.log, r.outputPath, now(), runId);
  }

  listConversionRuns(campaignId: number): ConversionRun[] {
    return (
      this.db
        .prepare('SELECT * FROM conversion_runs WHERE campaign_id = ? ORDER BY id DESC LIMIT 50')
        .all(campaignId) as Row[]
    ).map(rowToRun);
  }

  /** Runs left "in progress" by a crash are marked failed at startup. */
  failInterruptedRuns() {
    this.db
      .prepare(
        `UPDATE conversion_runs SET finished_at=?, error='Interrupted (launcher closed during conversion)'
         WHERE finished_at IS NULL`,
      )
      .run(now());
  }

  // ---------------- activity ----------------

  addActivity(campaignId: number, kind: ActivityKind, message: string) {
    this.db
      .prepare('INSERT INTO activity (campaign_id, kind, message, timestamp) VALUES (?, ?, ?, ?)')
      .run(campaignId, kind, message, now());
  }

  listActivity(campaignId: number, limit = 30): ActivityEntry[] {
    return (
      this.db.prepare('SELECT * FROM activity WHERE campaign_id = ? ORDER BY id DESC LIMIT ?').all(campaignId, limit) as Row[]
    ).map((r) => ({
      id: r.id,
      campaignId: r.campaign_id,
      kind: r.kind,
      message: r.message,
      timestamp: r.timestamp,
    }));
  }
}
