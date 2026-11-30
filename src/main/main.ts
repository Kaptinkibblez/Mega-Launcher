import { app, BrowserWindow, dialog, Menu, screen, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { MegaDb } from './db';
import { registerIpc } from './ipc';
import { defaultStoreDir } from './converters/store';
import type { ConversionManager } from './converter';
import type { SaveWatcher } from './campaignSaves';
import type { GameMonitor } from './gameMonitor';
import { defaultArchiveRoot } from './saveArchive';

// Keep the app name stable so userData resolves to ~/.config/mega-launcher on Linux.
app.setName('mega-launcher');

let db: MegaDb | null = null;
let conversions: ConversionManager | null = null;
let watcher: SaveWatcher | null = null;
let monitor: GameMonitor | null = null;
let mainWindow: BrowserWindow | null = null;

const devServerUrl = process.env.VITE_DEV_SERVER_URL;

// ---------- window geometry persistence ----------

interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized: boolean;
}

const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');

function loadWindowState(): WindowState {
  const fallback: WindowState = { width: 1440, height: 900, maximized: false };
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(), 'utf8')) as WindowState;
    if (!(s.width >= 800 && s.height >= 600)) return fallback;
    // Drop the position if it is no longer on any connected display.
    if (s.x !== undefined && s.y !== undefined) {
      const visible = screen.getAllDisplays().some((d) => {
        const b = d.workArea;
        return s.x! + 100 > b.x && s.x! < b.x + b.width && s.y! + 50 > b.y && s.y! < b.y + b.height;
      });
      if (!visible) return { ...s, x: undefined, y: undefined };
    }
    return s;
  } catch {
    return fallback;
  }
}

function saveWindowState(win: BrowserWindow) {
  try {
    const maximized = win.isMaximized();
    const b = maximized ? win.getNormalBounds() : win.getBounds();
    fs.writeFileSync(stateFile(), JSON.stringify({ ...b, maximized }));
  } catch {
    /* non-critical */
  }
}

function createWindow() {
  const state = loadWindowState();
  mainWindow = new BrowserWindow({
    x: state.x,
    y: state.y,
    width: state.width,
    height: state.height,
    minWidth: 1080,
    minHeight: 700,
    backgroundColor: '#05070b',
    title: 'Mega Launcher',
    show: false,
    autoHideMenuBar: true,
    icon: path.join(__dirname, '../../build/icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  if (state.maximized) mainWindow.maximize();
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('close', () => mainWindow && saveWindowState(mainWindow));

  // Never navigate the app window away; open external links in the user's browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (devServerUrl && url.startsWith(devServerUrl)) return;
    e.preventDefault();
  });
  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    console.error('[main] renderer crashed:', details.reason);
    if (details.reason !== 'clean-exit') mainWindow?.reload();
  });

  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../../dist/renderer/index.html'));
  }
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

/** Command-line conveniences that print and exit without opening a window. */
function handleCli(): boolean {
  const args = process.argv.slice(app.isPackaged ? 1 : 2);
  if (args.includes('--version') || args.includes('-v')) {
    process.stdout.write(`Mega Launcher ${app.getVersion()} (Electron ${process.versions.electron})\n`);
    return true;
  }
  if (args.includes('--help') || args.includes('-h')) {
    process.stdout.write(
      [
        'Mega Launcher — Paradox mega-campaign command center',
        '',
        'Usage: mega-launcher [options]',
        '  -v, --version   print the version and exit',
        '  -h, --help      show this help and exit',
        '',
        'Environment:',
        '  MEGA_LAUNCHER_DB       use a different database file',
        '  MEGA_CONVERTER_STORE   use a different converter store folder',
        '  MEGA_ARCHIVE_DIR       use a different save archive folder',
        '',
        'Extra Electron/Chromium flags (Arch package): ~/.config/mega-launcher-flags.conf, one per line.',
        '',
      ].join('\n'),
    );
    return true;
  }
  return false;
}

const cliOnly = handleCli();
if (cliOnly) app.exit(0);

const gotLock = !cliOnly && app.requestSingleInstanceLock();
if (cliOnly) {
  // printed and exiting — nothing else to set up
} else if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    const userData = app.getPath('userData');
    const dbPath = process.env.MEGA_LAUNCHER_DB ?? path.join(userData, 'megacampaign.db');
    try {
      db = new MegaDb(dbPath);
    } catch (e) {
      dialog.showErrorBox('Mega Launcher cannot open its database', `${dbPath}\n\n${(e as Error).message}`);
      app.exit(1);
      return;
    }
    db.failInterruptedRuns();
    db.backupIfStale();
    db.closeDanglingSessions();
    ({ conversions, watcher, monitor } = registerIpc(db, {
      archive: defaultArchiveRoot(),
      userData,
      logs: path.join(userData, 'logs'),
      converterStore: defaultStoreDir(),
      // converters shipped with the launcher (electron-builder extraResources → resources/converters)
      bundledConverters: app.isPackaged ? path.join(process.resourcesPath, 'converters') : path.join(app.getAppPath(), 'converters'),
    }));
    monitor.start();
    createWindow();
  });

  app.on('window-all-closed', () => {
    app.quit();
  });

  app.on('before-quit', () => {
    watcher?.unwatch();
    monitor?.stop();
    conversions?.cancelAll();
    db?.close();
    db = null;
  });
}
