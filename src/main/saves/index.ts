import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { GAMES, type GameId } from '../../shared/games';
import type { SaveStats } from '../../shared/types';
import { scanSaveSync } from './scan';

const SCAN_TIMEOUT_MS = 120_000;

// Electron's worker threads can load scripts straight out of app.asar.
const workerScript = () => path.join(__dirname, 'worker.js');

/** Scan a save in a worker thread; falls back to in-process parsing if workers are unavailable. */
export function scanSave(savePath: string, game?: GameId): Promise<SaveStats> {
  const script = workerScript();
  if (!fs.existsSync(script)) return Promise.resolve().then(() => scanSaveSync(savePath, game));
  return new Promise((resolve, reject) => {
    let settled = false;
    let worker: Worker;
    try {
      worker = new Worker(script, { workerData: { savePath, game }, resourceLimits: { maxOldGenerationSizeMb: 4096 } });
    } catch {
      resolve(scanSaveSync(savePath, game));
      return;
    }
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      void worker.terminate();
      reject(new Error(`Save parsing timed out after ${SCAN_TIMEOUT_MS / 1000}s`));
    }, SCAN_TIMEOUT_MS);
    worker.once('message', (msg: { ok: boolean; stats?: SaveStats; error?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      if (msg.ok && msg.stats) resolve(msg.stats);
      else reject(new Error(msg.error ?? 'Save parsing failed'));
    });
    worker.once('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // If the worker itself could not start, parse in-process rather than failing the scan.
      if (/Cannot find module|ERR_WORKER/.test(`${(err as NodeJS.ErrnoException).code ?? ''} ${err.message}`)) {
        try {
          resolve(scanSaveSync(savePath, game));
        } catch (e) {
          reject(e);
        }
        return;
      }
      reject(err);
    });
    worker.once('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`Save parser exited unexpectedly (code ${code})`));
    });
  });
}

/** Newest save file (by mtime) with the game's extension in `dir`, searched one level deep. */
export function findLatestSave(dir: string, game: GameId): string | null {
  const ext = GAMES[game].saveExtension;
  let best: { p: string; t: number } | null = null;
  const visit = (d: string, depth: number) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory() && depth < 1) visit(p, depth + 1);
      else if (e.isFile() && e.name.toLowerCase().endsWith(ext)) {
        try {
          const t = fs.statSync(p).mtimeMs;
          if (!best || t > best.t) best = { p, t };
        } catch {
          /* vanished */
        }
      }
    }
  };
  visit(dir, 0);
  return best ? (best as { p: string }).p : null;
}
