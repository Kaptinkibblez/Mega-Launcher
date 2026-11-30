/**
 * Campaign-level save handling shared by IPC handlers and the save-folder watcher:
 * scanning a save into a campaign, and watching the current game's save folder.
 */
import fs from 'node:fs';
import path from 'node:path';
import { GAMES, gameFromSavePath, type GameId } from '../shared/games';
import type { CampaignPatch, SaveDetectedEvent, ScanResult } from '../shared/types';
import { expandHome } from './commandLine';
import { normalizeTag, type MegaDb } from './db';
import { findLatestSave, scanSave } from './saves';

/** Parse a save and record it as the campaign's newest snapshot. Never throws for bad saves. */
export async function scanIntoCampaign(db: MegaDb, campaignId: number, savePathArg?: string): Promise<ScanResult> {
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
  // The campaign may have been deleted or converted while the worker was parsing.
  const fresh = db.getCampaign(campaignId);
  if (!fresh || fresh.currentGame !== c.currentGame) return { ok: false, error: 'Campaign changed during the scan.' };

  const snapshot = db.addSnapshot(campaignId, c.currentGame, savePath, stats);
  const patch: CampaignPatch = {};
  if (fresh.currentSavePath !== savePath) patch.currentSavePath = savePath;
  if (fresh.status === 'awaiting_save') patch.status = 'active';
  let identityUpdated = false;
  if (fresh.syncIdentity) {
    if (stats.countryName && stats.countryName !== fresh.countryName) {
      patch.countryName = stats.countryName;
      identityUpdated = true;
    }
    if (stats.countryTag && normalizeTag(stats.countryTag) !== fresh.countryTag) {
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
}

export interface WatchStatus {
  watching: boolean;
  dir: string | null;
  reason?: string;
}

const SETTLE_MS = 2500;

/**
 * Watches the active campaign's save folder (inotify via fs.watch) and reports saves that
 * are newer than the last scan. Paradox games write large saves over a few seconds, so we
 * debounce and wait for the file size to settle before announcing anything.
 */
export class SaveWatcher {
  private watcher: fs.FSWatcher | null = null;
  private timer: NodeJS.Timeout | null = null;
  private target: { campaignId: number; game: GameId; dir: string } | null = null;
  private lastAnnounced = '';
  private busy = false;

  constructor(
    private db: MegaDb,
    private emit: (e: SaveDetectedEvent) => void,
  ) {}

  watch(campaignId: number): WatchStatus {
    this.unwatch();
    const c = this.db.getCampaign(campaignId);
    if (!c) return { watching: false, dir: null, reason: 'Campaign not found' };
    if (c.status === 'concluded') return { watching: false, dir: null, reason: 'Campaign concluded' };
    const cfg = this.db.getGamePaths(c.currentGame);
    if (!cfg.saveDir) return { watching: false, dir: null, reason: 'No save folder configured' };
    const dir = expandHome(cfg.saveDir);
    if (!fs.existsSync(dir)) return { watching: false, dir, reason: 'Save folder not found' };
    this.target = { campaignId, game: c.currentGame, dir };
    try {
      this.watcher = fs.watch(dir, { persistent: false }, (_evt, name) => {
        if (!name || name.toString().toLowerCase().endsWith(GAMES[c.currentGame].saveExtension)) this.schedule();
      });
      this.watcher.on('error', () => this.unwatch());
    } catch (e) {
      this.target = null;
      return { watching: false, dir, reason: (e as Error).message };
    }
    this.schedule(200); // report a save made while the launcher was closed
    return { watching: true, dir };
  }

  unwatch() {
    this.watcher?.close();
    this.watcher = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.target = null;
  }

  private schedule(delay = SETTLE_MS) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.check(), delay);
  }

  private async check() {
    const t = this.target;
    if (!t || this.busy) return;
    const latest = findLatestSave(t.dir, t.game);
    if (!latest) return;
    let st: fs.Stats;
    try {
      st = fs.statSync(latest);
      // still being written? try again shortly
      await new Promise((r) => setTimeout(r, 800));
      const again = fs.statSync(latest);
      if (again.size !== st.size || again.mtimeMs !== st.mtimeMs) return this.schedule();
    } catch {
      return;
    }
    if (this.target !== t) return;

    const key = `${latest}@${st.mtimeMs}`;
    if (key === this.lastAnnounced) return;
    const known = this.db.latestSnapshot(t.campaignId, t.game);
    if (known) {
      const knownMtime = new Date(known.stats.fileModified).getTime();
      if (Number.isFinite(knownMtime) && st.mtimeMs <= knownMtime + 1000) return;
    }
    this.lastAnnounced = key;

    const campaign = this.db.getCampaign(t.campaignId);
    if (!campaign) return;
    let autoScanned = false;
    if (campaign.autoScan) {
      this.busy = true;
      try {
        autoScanned = (await scanIntoCampaign(this.db, t.campaignId, latest)).ok;
      } finally {
        this.busy = false;
      }
    }
    this.emit({ campaignId: t.campaignId, path: latest, modified: st.mtime.toISOString(), autoScanned });
  }
}
