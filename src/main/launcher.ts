/**
 * Launching the campaign's current game.
 *
 * The user supplies the exact command (native binary, `steam -applaunch …`, a Proton
 * invocation, or a .desktop Exec line). We resolve placeholders, verify the program is
 * executable, optionally prepare mods/save, then spawn it detached under the current user.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { GAMES, type GameId } from '../shared/games';
import type { Campaign, CheckItem, GamePathConfig, LaunchResult, ResolvedCommand } from '../shared/types';
import { buildCommand, checkExecutable, CommandParseError, expandHome, type PlaceholderValues } from './commandLine';
import type { MegaDb } from './db';

export function placeholderValues(
  campaign: Campaign,
  paths: GamePathConfig,
  extra: { targetInstall?: string; output?: string } = {},
): PlaceholderValues {
  const save = campaign.currentSavePath ? expandHome(campaign.currentSavePath) : '';
  return {
    save,
    save_dir: save ? path.dirname(save) : '',
    save_name: save ? path.basename(save).replace(/\.[^.]+$/, '') : '',
    install: expandHome(paths.installPath),
    target_install: extra.targetInstall ? expandHome(extra.targetInstall) : '',
    output: extra.output ? expandHome(extra.output) : '',
    mods: campaign.mods[paths.game] ?? [],
    tag: campaign.countryTag,
    country: campaign.countryName,
    campaign: campaign.name,
    steam_app_id: String(GAMES[paths.game].steamAppId),
  };
}

export interface PreparedLaunch {
  resolved: ResolvedCommand | null;
  checks: CheckItem[];
}

export function prepareLaunch(campaign: Campaign, paths: GamePathConfig): PreparedLaunch {
  const checks: CheckItem[] = [];
  const game = GAMES[campaign.currentGame];
  if (!paths.launchCommand.trim()) {
    checks.push({
      ok: false,
      label: 'Launch command configured',
      detail: `Set a launch command for ${game.name} in Settings.`,
    });
    return { resolved: null, checks };
  }
  let resolved: ResolvedCommand;
  try {
    const cwd = paths.installPath && fs.existsSync(expandHome(paths.installPath)) ? paths.installPath : undefined;
    resolved = buildCommand(paths.launchCommand, { values: placeholderValues(campaign, paths), cwd });
  } catch (e) {
    const msg = e instanceof CommandParseError ? e.message : String(e);
    checks.push({ ok: false, label: 'Launch command parses', detail: msg });
    return { resolved: null, checks };
  }
  checks.push({ ok: true, label: 'Launch command parses', detail: resolved.display });
  checks.push(...checkExecutable(resolved.file, 'Launcher program'));

  if (campaign.currentSavePath) {
    const save = expandHome(campaign.currentSavePath);
    checks.push(
      fs.existsSync(save)
        ? { ok: true, label: 'Campaign save present', detail: save }
        : { ok: false, severity: 'warning', label: 'Campaign save present', detail: `Missing: ${save}` },
    );
  } else {
    checks.push({
      ok: false,
      severity: 'warning',
      label: 'Campaign save selected',
      detail: 'No save yet — the game will start at its main menu.',
    });
  }
  if (/\{save\}/.test(paths.launchCommand) && !campaign.currentSavePath) {
    checks.push({ ok: false, label: '{save} placeholder has a value', detail: 'The command uses {save} but no save is set.' });
  }
  return { resolved, checks };
}

export const blocking = (checks: CheckItem[]) => checks.filter((c) => !c.ok && c.severity !== 'warning');

/** Normalize a mod entry into the relative form Paradox mod-load files expect ("mod/foo.mod"). */
export function modDescriptorEntry(entry: string, userDir: string): string | null {
  const e = expandHome(entry.trim());
  if (!e) return null;
  if (path.isAbsolute(e)) {
    const rel = path.relative(expandHome(userDir), e);
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) return rel.split(path.sep).join('/');
    return e; // games accept absolute descriptor paths too
  }
  if (e.endsWith('.mod')) return e.startsWith('mod/') ? e : `mod/${e}`;
  return null;
}

/**
 * Write the campaign's mod list into the game's mod-load JSON (dlc_load.json /
 * content_load.json), keeping a one-time backup of the user's original file.
 */
export function writeModLoad(game: GameId, paths: GamePathConfig, mods: string[]): CheckItem {
  const info = GAMES[game];
  const userDir = expandHome(paths.userDir);
  if (!userDir || !fs.existsSync(userDir)) {
    return { ok: false, severity: 'warning', label: 'Write mod list', detail: `User data dir not found: ${userDir || '(unset)'}` };
  }
  const file = path.join(userDir, info.modLoadFile);
  const entries: string[] = [];
  const skipped: string[] = [];
  for (const m of mods) {
    const d = modDescriptorEntry(m, userDir);
    if (d) entries.push(d);
    else skipped.push(m);
  }
  let existing: Record<string, unknown> = {};
  try {
    if (fs.existsSync(file)) {
      existing = JSON.parse(fs.readFileSync(file, 'utf8'));
      const backup = `${file}.mega-backup`;
      if (!fs.existsSync(backup)) fs.copyFileSync(file, backup);
    }
  } catch {
    existing = {};
  }
  let next: Record<string, unknown>;
  if (info.modLoadFile === 'content_load.json') {
    next = { ...existing, enabledMods: entries.map((p) => ({ path: p })) };
  } else {
    next = { disabled_dlcs: [], ...existing, enabled_mods: entries };
  }
  try {
    const tmp = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
    fs.renameSync(tmp, file);
  } catch (e) {
    return { ok: false, severity: 'warning', label: 'Write mod list', detail: String((e as Error).message) };
  }
  return {
    ok: true,
    label: `Wrote ${entries.length} mod(s) to ${info.modLoadFile}`,
    detail: skipped.length ? `Skipped non-descriptor entries: ${skipped.join(', ')}` : file,
    severity: skipped.length ? 'warning' : undefined,
  };
}

export interface LaunchDeps {
  db: MegaDb;
  logsDir: string;
  onExit?: (info: {
    campaignId: number;
    game: GameId;
    code: number | null;
    signal: string | null;
    runtimeMs: number;
    logPath: string;
  }) => void;
}

/** Spawn and wait for either 'spawn' (success) or 'error' (ENOENT/EACCES/...) before reporting. */
function spawnDetached(resolved: ResolvedCommand, logFile: string): Promise<{ pid: number; child: ReturnType<typeof spawn> }> {
  return new Promise((resolve, reject) => {
    const fd = fs.openSync(logFile, 'a');
    fs.writeSync(fd, `\n=== ${new Date().toISOString()} ${resolved.display}\n`);
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(resolved.file, resolved.args, {
        cwd: fs.existsSync(resolved.cwd) ? resolved.cwd : undefined,
        env: { ...process.env, ...resolved.env },
        detached: true, // own process group: closing the launcher won't kill the game
        stdio: ['ignore', fd, fd],
      });
    } catch (e) {
      fs.closeSync(fd);
      reject(e);
      return;
    }
    child.once('spawn', () => {
      fs.closeSync(fd);
      resolve({ pid: child.pid ?? -1, child });
    });
    child.once('error', (err) => {
      try {
        fs.closeSync(fd);
      } catch {
        /* already closed */
      }
      reject(err);
    });
  });
}

export async function launchGame(campaignId: number, deps: LaunchDeps): Promise<LaunchResult> {
  const { db } = deps;
  const campaign = db.requireCampaign(campaignId);
  const paths = db.getGamePaths(campaign.currentGame);
  const { resolved, checks } = prepareLaunch(campaign, paths);
  if (!resolved || blocking(checks).length) {
    const err = blocking(checks)[0];
    return { ok: false, checks, error: err ? `${err.label}: ${err.detail ?? 'failed'}` : 'Cannot launch' };
  }

  if (paths.writeModLoad) checks.push(writeModLoad(campaign.currentGame, paths, campaign.mods[campaign.currentGame] ?? []));
  if (paths.touchSaveOnLaunch && campaign.currentSavePath) {
    try {
      const t = new Date();
      fs.utimesSync(expandHome(campaign.currentSavePath), t, t);
      checks.push({ ok: true, label: 'Marked campaign save as most recent' });
    } catch (e) {
      checks.push({ ok: false, severity: 'warning', label: 'Mark save as most recent', detail: (e as Error).message });
    }
  }

  fs.mkdirSync(deps.logsDir, { recursive: true });
  const logPath = path.join(deps.logsDir, `${campaign.currentGame}-launch.log`);
  try {
    const started = Date.now();
    const { pid, child } = await spawnDetached(resolved, logPath);
    child.on('exit', (code, signal) => {
      const runtimeMs = Date.now() - started;
      if (code !== 0 && code !== null && runtimeMs < 15_000) {
        db.addActivity(campaignId, 'error', `Launch command exited early with code ${code} — see ${logPath}`);
      }
      deps.onExit?.({ campaignId, game: campaign.currentGame, code, signal, runtimeMs, logPath });
    });
    child.unref();
    db.addActivity(campaignId, 'launch', `Launched ${GAMES[campaign.currentGame].name} (pid ${pid})`);
    return { ok: true, pid, command: resolved.display, checks, logPath };
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    const reason =
      err.code === 'ENOENT'
        ? `Program not found: ${resolved.file}`
        : err.code === 'EACCES'
          ? `Permission denied running ${resolved.file} — check chmod +x and that the filesystem isn't mounted noexec`
          : err.code === 'ENOEXEC'
            ? `${resolved.file} isn't a runnable binary. Scripts need a #! line.`
            : err.message;
    db.addActivity(campaignId, 'error', `Launch failed: ${reason}`);
    return { ok: false, error: reason, command: resolved.display, checks, logPath };
  }
}
