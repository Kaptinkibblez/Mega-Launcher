import { BrowserWindow, dialog, ipcMain, net, Notification, shell, app } from 'electron';
import { archiveKind } from './converters/archive';
import { converterDetails } from './converters/managed';
import { ConverterStore, detectWine } from './converters/store';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GAMES, isGameId } from '../shared/games';
import type { IpcArgs, IpcChannel, IpcEventName, IpcEvents, IpcResult } from '../shared/ipc';
import type { CheckItem } from '../shared/types';
import { buildCommand, checkExecutable, CommandParseError, expandHome } from './commandLine';
import { ConversionManager, conversionPreflight } from './converter';
import type { MegaDb } from './db';
import { detectAll } from './detect';
import { toIpcError, UserError } from './errors';
import { launchGame, prepareLaunch } from './launcher';
import { findLatestSave } from './saves';
import { SaveWatcher, scanIntoCampaign } from './campaignSaves';
import { HeraldryService } from './heraldry';
import { GameMonitor } from './gameMonitor';
import { archiveSave } from './saveArchive';
import { buildChronicle } from './chronicle';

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

/** Desktop notification, only when the launcher isn't the focused window (e.g. you're in-game). */
function notifyIfAway(title: string, body: string) {
  if (BrowserWindow.getFocusedWindow() || !Notification.isSupported()) return;
  const n = new Notification({ title: `Mega Launcher — ${title}`, body, silent: false });
  n.on('click', () => {
    const w = BrowserWindow.getAllWindows()[0];
    if (w) {
      if (w.isMinimized()) w.restore();
      w.focus();
    }
  });
  n.show();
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

export function registerIpc(
  db: MegaDb,
  dirs: { userData: string; logs: string; converterStore: string; bundledConverters: string | null; archive: string; procRoot?: string },
): { conversions: ConversionManager; watcher: SaveWatcher; monitor: GameMonitor } {
  const monitor = new GameMonitor(db, (s) => broadcast('game:status', s), { procRoot: dirs.procRoot });
  const store = new ConverterStore({
    db,
    storeDir: dirs.converterStore,
    bundledDir: dirs.bundledConverters,
    fetch: (input, init) => net.fetch(input as string, init),
  });
  const progress = (p: { stage: string; received?: number; total?: number }) => broadcast('converters:progress', p);
  const wineInfo = () => ({ configured: db.getSetting('wine_path'), detected: detectWine(null)?.label ?? null, ready: store.wineReady() });
  const watcher = new SaveWatcher(db, (e) => {
    broadcast('saves:detected', e);
    notifyIfAway(e.autoScanned ? 'Save scanned' : 'New save detected', path.basename(e.path));
  });
  const heraldry = new HeraldryService(db);
  const conversions = new ConversionManager({
    db,
    emitOutput: (e) => broadcast('convert:output', e),
    store,
    archiveRoot: dirs.archive,
    emitFinished: (e) => {
      broadcast('convert:finished', e);
      notifyIfAway(e.success ? 'Conversion complete' : 'Conversion failed', e.summary);
      // the campaign may now be in a different game with a different save folder
      if (e.advanced) {
        watcher.unwatch();
        heraldry.clear(); // the converter may have generated new flags/arms
      }
    },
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
  handle('paths:save', (cfg) => {
    heraldry.clear();
    return db.saveGamePaths(cfg);
  });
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
  handle('launch:game', async (campaignId) => {
    const res = await launchGame(campaignId, {
      db,
      logsDir: dirs.logs,
      onExit: (info) => broadcast('game:exited', info),
    });
    if (res.ok) monitor.noteLaunch(campaignId, db.requireCampaign(campaignId).currentGame);
    return res;
  });
  handle('games:status', () => monitor.status());
  handle('campaigns:playtime', (id) => db.playtime(id));
  handle('campaigns:summary', (id) => db.campaignSummary(id));
  handle('campaigns:exportChronicle', async (id) => {
    const c = db.requireCampaign(id);
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const safeName = c.name.replace(/[^\w .-]+/g, '').trim() || 'campaign';
    const docs = app.getPath('documents');
    const res = await dialog.showSaveDialog(win, {
      title: 'Export chronicle',
      defaultPath: path.join(fs.existsSync(docs) ? docs : os.homedir(), `${safeName} — chronicle.html`),
      filters: [{ name: 'Web page', extensions: ['html'] }],
    });
    if (res.canceled || !res.filePath) return null;
    const file = res.filePath.endsWith('.html') ? res.filePath : `${res.filePath}.html`;
    fs.writeFileSync(file, buildChronicle(id, { db, heraldry, appRoot: app.getAppPath() }));
    db.addActivity(id, 'status', `Exported chronicle to ${path.basename(file)}`);
    void shell.openPath(file);
    return file;
  });

  // ---------- conversion ----------
  handle('convert:preflight', (campaignId) => {
    const pre = conversionPreflight(db, campaignId, store);
    if (monitor.isRunning(pre.fromGame)) {
      pre.checks.unshift({
        ok: false,
        severity: 'warning',
        label: `${GAMES[pre.fromGame].name} is still running`,
        detail: 'Save and quit first, so the converter gets your final save. (The save is archived before converting either way.)',
      });
    }
    return pre;
  });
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
  handle('saves:scan', (campaignId, savePathArg) => scanIntoCampaign(db, campaignId, savePathArg));
  handle('saves:watch', (campaignId) => watcher.watch(campaignId));
  handle('saves:unwatch', () => watcher.unwatch());
  handle('saves:archive', (campaignId) => {
    const c = db.requireCampaign(campaignId);
    const a = archiveSave(db, dirs.archive, c, 'manual');
    db.addActivity(campaignId, 'scan', `Archived ${path.basename(a.originalPath)}${a.gameDate ? ` (${a.gameDate})` : ''}`);
    return a;
  });
  handle('saves:archived', (campaignId) => db.listArchivedSaves(campaignId));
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
    backupsDir: db.backupsDir,
    installKind: !app.isPackaged
      ? 'development'
      : process.env.APPIMAGE
        ? 'appimage'
        : process.execPath.startsWith('/opt/mega-launcher/')
          ? 'arch-package'
          : 'packaged',
    executable: process.env.APPIMAGE ?? process.execPath,
    appVersion: app.getVersion(),
    electronVersion: process.versions.electron ?? '',
    home: os.homedir(),
  }));

  handle('heraldry:resolve', (req) => {
    if (!isGameId(req.game)) throw new UserError('Unknown game');
    return heraldry.resolve(req);
  });
  // ---------- converter store ----------
  handle('converters:info', () => store.info());
  handle('converters:import', async (source) => {
    const abs = expandHome(source);
    const isDir = fs.existsSync(abs) && fs.statSync(abs).isDirectory();
    if (!isDir && !archiveKind(abs)) throw new UserError('Choose a converter release archive (.zip, .tar.gz, .7z) or an extracted converter folder.');
    const c = await store.install(abs, 'imported', abs, progress);
    return c;
  });
  handle('converters:installBundled', (name) => store.installBundled(name, progress));
  handle('converters:download', (fromGame) => {
    if (!isGameId(fromGame)) throw new UserError('Unknown game');
    return store.downloadLatest(fromGame, progress);
  });
  handle('converters:remove', (id) => {
    for (const c of db.listCampaigns()) if (conversions.isRunning(c.id)) throw new UserError('Wait for the running conversion to finish first.');
    store.remove(id);
  });
  handle('converters:select', (game, id) => {
    if (!isGameId(game)) throw new UserError('Unknown game');
    if (id !== null) {
      const c = db.getConverter(id);
      if (!c || c.fromGame !== game) throw new UserError('That converter does not convert from this game.');
    }
    db.selectConverter(game, id);
  });
  handle('converters:details', (id, campaignId) => converterDetails(db, store, id, campaignId ? db.getCampaign(campaignId) : null));
  handle('converters:overrides', (id, overrides, campaignId) => {
    db.setConverterOverrides(id, overrides);
    return converterDetails(db, store, id, campaignId ? db.getCampaign(campaignId) : null);
  });
  handle('converters:wine', () => wineInfo());
  handle('converters:prepareWine', () => store.prepareWine(progress));
  handle('converters:setWine', (winePath) => {
    if (winePath && !fs.existsSync(expandHome(winePath))) throw new UserError(`Not found: ${winePath}`);
    db.setSetting('wine_path', winePath ? expandHome(winePath) : null);
    return wineInfo();
  });

  handle('system:backup', () => db.backup('manual'));
  handle('system:backups', () => db.listBackups());

  return { conversions, watcher, monitor };
}
