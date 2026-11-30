/**
 * Synchronous save scan: read → unwrap container → extract stats.
 * Runs inside a worker thread (see worker.ts) so huge saves never block the UI,
 * but is also callable directly as a fallback and from tests.
 */
import fs from 'node:fs';
import { GAMES, gameFromSavePath, type GameId } from '../../shared/games';
import type { SaveStats } from '../../shared/types';
import { openSave } from './container';
import { extractStats } from './extract';

/** Refuse absurd inputs rather than exhausting memory. */
export const MAX_SAVE_BYTES = 1024 * 1024 * 1024;

export function scanSaveSync(savePath: string, gameHint?: GameId): SaveStats {
  const started = Date.now();
  const st = fs.statSync(savePath);
  if (!st.isFile()) throw new Error(`${savePath} is not a file`);
  const game = gameFromSavePath(savePath) ?? gameHint;
  if (!game) throw new Error('Unrecognised save extension (expected .ck3, .eu4, .v3 or .hoi4)');

  const base: SaveStats = {
    game,
    format: 'unknown',
    compressed: false,
    depth: 'metadata-only',
    kpis: {},
    extra: [],
    warnings: [],
    fileSize: st.size,
    fileModified: st.mtime.toISOString(),
    parseMs: 0,
  };
  if (gameHint && game !== gameHint) {
    base.warnings.push(`This is a ${GAMES[game].shortName} save, but the campaign is in ${GAMES[gameHint].shortName}.`);
  }
  if (st.size > MAX_SAVE_BYTES) {
    base.warnings.push('Save is larger than 1 GB — skipped parsing.');
    base.parseMs = Date.now() - started;
    return base;
  }

  const bytes = new Uint8Array(fs.readFileSync(savePath));
  const container = openSave(bytes, game);
  base.format = container.format;
  base.compressed = container.compressed;
  base.warnings.push(...container.warnings);

  const ex = extractStats(container, game);
  Object.assign(base, {
    date: ex.date,
    countryName: ex.countryName,
    countryTag: ex.countryTag,
    playerName: ex.playerName,
    gameVersion: ex.gameVersion,
    kpis: ex.kpis,
    extra: ex.extra,
    identity: ex.identity && Object.keys(ex.identity).length ? ex.identity : undefined,
  });
  base.warnings.push(...ex.warnings);

  if (container.format === 'binary') {
    base.warnings.push(
      'Binary (ironman) save: the token format is undocumented, so only file metadata is shown. ' +
        'Non-ironman saves with compression disabled give full stats.',
    );
  }
  const kpiCount = Object.keys(base.kpis).length;
  base.depth = kpiCount >= 3 ? 'full' : kpiCount > 0 || base.countryTag || base.date ? 'partial' : 'metadata-only';
  base.parseMs = Date.now() - started;
  return base;
}
