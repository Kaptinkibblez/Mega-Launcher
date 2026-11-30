/**
 * Archive of campaign saves (~/.local/share/mega-launcher/archive).
 *
 * Games recycle autosave slots, so the save an era ended on can silently disappear. Before
 * every conversion the launcher copies the final save here and hands the converter that frozen
 * copy; you can also archive any save by hand. Copies use a reflink where the filesystem
 * supports it (btrfs, XFS), which is instant and takes no extra space until the files diverge.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ArchivedSave, Campaign } from '../shared/types';
import { expandHome } from './commandLine';
import type { MegaDb } from './db';
import { UserError } from './errors';

export function defaultArchiveRoot(): string {
  const base = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share');
  return process.env.MEGA_ARCHIVE_DIR || path.join(base, 'mega-launcher', 'archive');
}

function sameMtime(file: string, mtimeMs: number): boolean {
  try {
    return Math.abs(fs.statSync(file).mtimeMs - mtimeMs) < 1000;
  } catch {
    return false; // archived copy was deleted by hand
  }
}

const safe = (s: string) => s.normalize('NFKD').replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'campaign';

export function archiveSave(db: MegaDb, root: string, campaign: Campaign, reason: ArchivedSave['reason']): ArchivedSave {
  if (!campaign.currentSavePath) throw new UserError('This campaign has no save to archive yet.');
  const src = expandHome(campaign.currentSavePath);
  let st: fs.Stats;
  try {
    st = fs.statSync(src);
  } catch {
    throw new UserError(`Save not found: ${src}`);
  }
  if (!st.isFile()) throw new UserError(`Not a file: ${src}`);

  // The same file (same path, size and modification time) archived before? Reuse that copy.
  const existing = db
    .listArchivedSaves(campaign.id)
    .find((a) => a.originalPath === src && a.sizeBytes === st.size && sameMtime(a.archivedPath, st.mtimeMs));
  if (existing) {
    if (existing.reason === reason) return existing;
    return db.addArchivedSave({ ...existing, reason });
  }

  const era = db.listTimeline(campaign.id).length;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  // keep the original file name: converters sometimes derive names from it
  const dir = path.join(root, `${campaign.id}-${safe(campaign.name)}`, `${era}-${campaign.currentGame}`, stamp);
  fs.mkdirSync(dir, { recursive: true });
  const dst = path.join(dir, path.basename(src));
  fs.copyFileSync(src, dst, fs.constants.COPYFILE_FICLONE);
  fs.utimesSync(dst, st.atime, st.mtime);
  const copied = fs.statSync(dst).size;
  if (copied !== st.size) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw new UserError(`Archiving ${path.basename(src)} produced a different size (${copied} vs ${st.size}); the save may still be being written.`);
  }
  const snap = db.listSnapshots(campaign.id, 50).find((s) => s.savePath === src && s.stats.fileModified === st.mtime.toISOString());
  return db.addArchivedSave({
    campaignId: campaign.id,
    game: campaign.currentGame,
    originalPath: src,
    archivedPath: dst,
    reason,
    sizeBytes: st.size,
    gameDate: snap?.stats.date ?? null,
  });
}
