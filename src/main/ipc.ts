import { BrowserWindow, dialog, ipcMain, shell, app } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GAMES, gameFromSavePath, isGameId } from '../shared/games';
import type { IpcArgs, IpcChannel, IpcEventName, IpcEvents, IpcResult } from '../shared/ipc';
import type { CheckItem } from '../shared/types';
import { buildCommand, checkExecutable, CommandParseError, expandHome } from './commandLine';
import { ConversionManager, conversionPreflight } from './converter';
import type { MegaDb } from './db';
import { detectAll } from './detect';
import { toIpcError, UserError } from './errors';
import { launchGame, prepareLaunch } from './launcher';
import { findLatestSave, scanSave } from './saves';

type Handler<C extends IpcChannel> = (...args: IpcArgs<C>) => IpcResult<C> | Promise<IpcResult<C>>;

function handle<C extends IpcChannel>(channel: C, fn: Handler<C>) {
  ipcMain.handle(channel, async (_event, ...args) => {
    try {
      return await fn(...(args as IpcArgs<C>));
    } catch (err) {
      if (!(err instanceof UserError)) console.error(`[ipc] ${channel} failed:`, err);
      throw toIpcError(err);
    }
  });
}

function broadcast<E extends IpcEventName>(event: E, payload: IpcEvents[E]) {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(event, payload);
}

const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
};

export function registerIpc(db: MegaDb, dirs: { userData: string; logs: string }): ConversionManager {
  const conversions = new ConversionManager({
    db,
    emitOutput: (e) => broadcast('convert:output', e),
    emitFinished: (e) => broadcast('convert:finished', e),
  });

  // ---------- campaigns ----------
  handle('campaigns:list', () => db.listCampaigns());
  handle('campaigns:get', (id) => db.getCampaign(id));
  handle('campaigns:create', (input) => db.createCampaign(input));
  handle('campaigns:update', (id, patch) => {
    const before = db.requireCampaign(id);
    const after = db.updateCampaign(id, patch);
    if (patch.status && patch.status !== before.status) db.addActivity(id, 'status', `Status changed to ${patch.status.replace(/_/g, ' ')}`);
    return after;
  });
  handle('campaigns:delete', (id) => {
    if (conversions.isRunning(id)) throw new UserError('Cancel the running conversion first.');
    db.deleteCampaign(id);
  });
  handle('campaigns:emblem', (id) => {
    const c = db.requireCampaign(id);
    if (!c.emblemPath) return null;
    const p = expandHome(c.emblemPath);
    const mime = IMAGE_MIME[path.extname(p).toLowerCase()];
    if (!mime) return null;
    try {
      const st = fs.statSync(p);
      if (!st.isFile() || st.size > 8 * 1024 * 1024) return null;
      return `data:${mime};base64,${fs.readFileSync(p).toString('base64')}`;
    } catch {
      return null;
    }
  });
  handle('campaigns:timeline', (id) => db.listTimeline(id));
  handle('campaigns:activity', (id, limit) => db.listActivity(id, limit ?? 30));

  // ---------- paths ----------
  handle('paths:list', () => db.listGamePaths());
  handle('paths:save', (cfg) => db.saveGamePaths(cfg));
  handle('paths:detect', () => detectAll());
  handle('paths:validate', (game) => {
    if (!isGameId(game)) throw new UserError('Unknown game');
    const p = db.getGamePaths(game);
    const checks: CheckItem[] = [];
    const dirCheck = (label: string, v: string, optional = true) => {
      if (!v) {
        checks.push({ ok: optional, severity: optional ? 'warning' : undefined, label, detail: 'Not set' });
        return;
      }
      const abs = expandHome(v);
      let ok = false;
      try {
        ok = fs.statSync(abs).isDirectory();
      } catch {
        /* missing */
      }
      checks.push({ ok, label, detail: ok ? abs : `Directory not found: ${abs}` });
    };
    dirCheck('Install path', p.installPath);
    dirCheck('Save folder', p.saveDir);
    dirCheck('User data folder', p.userDir);
    if (p.launchCommand) {
      try {
        const r = buildCommand(p.launchCommand, { values: { install: expandHome(p.installPath) } });
        checks.push({ ok: true, label: 'Launch command parses', detail: r.display });
        checks.push(...checkExecutable(r.file, 'Launcher program'));
      } catch (e) {
        checks.push({ ok: false, label: 'Launch command parses', detail: e instanceof CommandParseError ? e.message : String(e) });
      }
    } else {
      checks.push({ ok: false, label: 'Launch command', detail: 'Not set' });
    }
    if (p.converterPath) checks.push(...checkExecutable(expandHome(p.converterPath), 'Converter'));
    return checks;
  });

  // ---------- launch ----------
  handle('launch:preview', (campaignId) => {
    const c = db.requireCampaign(campaignId);
    const { resolved, checks } = prepareLaunch(c, db.getGamePaths(c.currentGame));
    return { command: resolved?.display ?? null, checks };
  });
  handle('launch:game', (campaignId) =>
    launchGame(campaignId, {
      db,
      logsDir: dirs.logs,
      onExit: (info) => broadcast('game:exited', info),
    }),
  );

  // ---------- conversion ----------
  handle('convert:preflight', (campaignId) => conversionPreflight(db, campaignId));
  handle('convert:start', (campaignId, opts) => conversions.start(campaignId, opts ?? {}));
  handle('convert:cancel', (runId) => conversions.cancel(runId));
  handle('convert:runs', (campaignId) => db.listConversionRuns(campaignId));

  // ---------- saves ----------
  handle('saves:latest', (campaignId) => {
    const c = db.requireCampaign(campaignId);
    const p = db.getGamePaths(c.currentGame);
    if (!p.saveDir) throw new UserError(`Set the ${GAMES[c.currentGame].name} save folder in Settings first.`);
    const dir = expandHome(p.saveDir);
    if (!fs.existsSync(dir)) throw new UserError(`Save folder not found: ${dir}`);
    return findLatestSave(dir, c.currentGame);
  });
  handle('saves:scan', async (campaignId, savePathArg) => {
    const c = db.requireCampaign(campaignId);
    const savePath = expandHome(savePathArg || c.currentSavePath || '');
    if (!savePath) return { ok: false, error: 'No save selected.' };
    if (!fs.existsSync(savePath)) return { ok: false, error: `Save not found: ${savePath}` };
    const saveGame = gameFromSavePath(savePath);
    if (saveGame && saveGame !== c.currentGame) {
      return {
        ok: false,
        error: `That is a ${GAMES[saveGame].name} save, but this campaign is currently in ${GAMES[c.currentGame].name}.`,
      };
    }
    let stats;
    try {
      stats = await scanSave(savePath, c.currentGame);
    } catch (e) {
      db.addActivity(campaignId, 'error', `Save scan failed: ${(e as Error).message}`);
      return { ok: false, error: `Could not read save: ${(e as Error).message}` };
    }
    const snapshot = db.addSnapshot(campaignId, c.currentGame, savePath, stats);
    const patch: Parameters<MegaDb['updateCampaign']>[1] = {};
    if (c.currentSavePath !== savePath) patch.currentSavePath = savePath;
    if (c.status === 'awaiting_save') patch.status = 'active';
    let identityUpdated = false;
    if (c.syncIdentity) {
      if (stats.countryName && stats.countryName !== c.countryName) {
        patch.countryName = stats.countryName;
        identityUpdated = true;
      }
      if (stats.countryTag && stats.countryTag.toUpperCase() !== c.countryTag) {
        patch.countryTag = stats.countryTag;
        identityUpdated = true;
      }
    }
    if (Object.keys(patch).length) db.updateCampaign(campaignId, patch);
    db.addActivity(
      campaignId,
      'scan',
      `Scanned ${path.basename(savePath)}${stats.date ? ` (${stats.date})` : ''} — ${stats.depth.replace('-', ' ')}`,
    );
    return { ok: true, snapshot, identityUpdated };
  });
  handle('saves:snapshots', (campaignId, limit) => db.listSnapshots(campaignId, limit ?? 50));

  // ---------- dialogs / system ----------
  handle('dialog:open', async (opts) => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const props: ('openFile' | 'openDirectory' | 'showHiddenFiles')[] = [opts.directory ? 'openDirectory' : 'openFile', 'showHiddenFiles'];
    const defaultPath = opts.defaultPath ? expandHome(opts.defaultPath) : os.homedir();
    const res = await dialog.showOpenDialog(win, {
      title: opts.title,
      defaultPath: fs.existsSync(defaultPath) ? defaultPath : os.homedir(),
      filters: opts.filters,
      properties: props,
    });
    return res.canceled || !res.filePaths[0] ? null : res.filePaths[0];
  });
  handle('shell:reveal', (p) => {
    const abs = expandHome(p);
    if (fs.existsSync(abs)) shell.showItemInFolder(abs);
    else throw new UserError(`Not found: ${abs}`);
  });
  handle('system:info', () => ({
    platform: process.platform,
    arch: process.arch,
    userDataDir: dirs.userData,
    dbPath: db.file,
    logsDir: dirs.logs,
    appVersion: app.getVersion(),
    electronVersion: process.versions.electron ?? '',
    home: os.homedir(),
  }));

  return conversions;
}
