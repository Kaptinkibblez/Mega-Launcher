import { parentPort, workerData } from 'node:worker_threads';
import type { GameId } from '../../shared/games';
import { scanSaveSync } from './scan';

const { savePath, game } = workerData as { savePath: string; game?: GameId };
try {
  parentPort?.postMessage({ ok: true, stats: scanSaveSync(savePath, game) });
} catch (e) {
  parentPort?.postMessage({ ok: false, error: (e as Error).message });
}
