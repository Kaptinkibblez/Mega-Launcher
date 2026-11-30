import { app, BrowserWindow, Menu, shell } from 'electron';
import path from 'node:path';
import { MegaDb } from './db';
import { registerIpc } from './ipc';
import type { ConversionManager } from './converter';

// Keep the app name stable so userData resolves to ~/.config/mega-launcher on Linux.
app.setName('mega-launcher');

let db: MegaDb | null = null;
let conversions: ConversionManager | null = null;
let mainWindow: BrowserWindow | null = null;

const devServerUrl = process.env.VITE_DEV_SERVER_URL;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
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
  mainWindow.once('ready-to-show', () => mainWindow?.show());

  // Never navigate the app window away; open external links in the user's browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (devServerUrl && url.startsWith(devServerUrl)) return;
    e.preventDefault();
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

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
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
    db = new MegaDb(dbPath);
    db.failInterruptedRuns();
    conversions = registerIpc(db, { userData, logs: path.join(userData, 'logs') });
    createWindow();
  });

  app.on('window-all-closed', () => {
    app.quit();
  });

  app.on('before-quit', () => {
    conversions?.cancelAll();
    db?.close();
    db = null;
  });
}
