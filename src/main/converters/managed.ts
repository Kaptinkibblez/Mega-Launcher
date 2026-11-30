/**
 * Running a converter from the launcher's store, headlessly:
 *   1. build configuration.txt from the converter's own fronter-options.txt + campaign data
 *   2. run the backend (directly, or through Wine for Windows builds) in its folder
 *   3. move output/<name> + <name>.mod into the next game's mod folder, like the GUI frontend does
 */
import fs from 'node:fs';
import path from 'node:path';
import { GAMES, GAME_IDS, type GameId } from '../../shared/games';
import type { Campaign, CheckItem, ConverterDetails, ManagedConverter, ResolvedCommand } from '../../shared/types';
import { checkExecutable, displayCommand, expandHome } from '../commandLine';
import type { MegaDb } from '../db';
import {
  buildConfiguration,
  findConfigurationDir,
  readFronterOptions,
  safeOutputName,
  toWinePath,
  type FronterContext,
  type FronterFieldDef,
} from './fronter';
import { wineEnv, type ConverterStore } from './store';

const SHORT: Record<GameId, string> = { ck3: 'CK3', eu4: 'EU4', vic3: 'Vic3', hoi4: 'HoI4' };

/** Used when a converter ships no fronter-options.txt: the conventional configuration keys. */
function fallbackDefs(from: GameId, to: GameId): FronterFieldDef[] {
  const f = (key: string, kind: 'folder' | 'file', label: string, extra: Partial<FronterFieldDef> = {}): FronterFieldDef => ({
    key,
    kind,
    label,
    mandatory: true,
    outputtable: true,
    ...extra,
  });
  return [
    f('SaveGame', 'file', `${GAMES[from].shortName} save`, { allowedExtension: `*${GAMES[from].saveExtension}` }),
    f(`${SHORT[from]}directory`, 'folder', `${GAMES[from].name} install`, { steamGameID: String(GAMES[from].steamAppId) }),
    f(`${SHORT[from]}DocDirectory`, 'folder', `${GAMES[from].name} documents`, {
      searchPathType: 'windowsUsersFolder',
      searchPath: `Paradox Interactive/${GAMES[from].userDirName}`,
    }),
    f(`${SHORT[to]}directory`, 'folder', `${GAMES[to].name} install`, { steamGameID: String(GAMES[to].steamAppId) }),
    f('targetGameModPath', 'folder', `${GAMES[to].name} mod folder`, {
      searchPathType: 'windowsUsersFolder',
      searchPath: `Paradox Interactive/${GAMES[to].userDirName}/mod`,
    }),
  ];
}

export interface ManagedPrep {
  converter: ManagedConverter;
  checks: CheckItem[];
  resolved: ResolvedCommand | null;
  backendDir: string;
  configPath: string;
  configText: string;
  outputName: string;
  outputDir: string;
  outputMod: string;
  targetModDir: string | null;
  details: ConverterDetails;
}

function context(db: MegaDb, campaign: Campaign | null, c: ManagedConverter, windows: boolean): FronterContext {
  const installs: FronterContext['installs'] = {};
  const userDirs: FronterContext['userDirs'] = {};
  for (const g of GAME_IDS) {
    const p = db.getGamePaths(g);
    if (p.installPath) installs[g] = expandHome(p.installPath);
    if (p.userDir) userDirs[g] = expandHome(p.userDir);
  }
  return {
    fromGame: c.fromGame,
    toGame: c.toGame,
    installs,
    userDirs,
    // only the save of the game this converter reads from is relevant
    savePath: campaign?.currentSavePath && campaign.currentGame === c.fromGame ? expandHome(campaign.currentSavePath) : null,
    outputName: safeOutputName(campaign ? `${campaign.name}_${SHORT[c.toGame]}` : `MegaCampaign_${SHORT[c.toGame]}`),
    toBackendPath: windows ? toWinePath : (p) => p,
  };
}

export function prepareManaged(db: MegaDb, store: ConverterStore, campaign: Campaign | null, c: ManagedConverter): ManagedPrep {
  const checks: CheckItem[] = [];
  const warnings: string[] = [];
  const windows = c.exe.toLowerCase().endsWith('.exe');
  const backendDir = store.backendDir(c);
  const configDir = findConfigurationDir(c.dir);
  let defs = configDir ? readFronterOptions(configDir) : [];
  const hasFronterOptions = defs.length > 0;
  if (!hasFronterOptions) {
    defs = fallbackDefs(c.fromGame, c.toGame);
    warnings.push('No fronter-options.txt found — using conventional configuration keys. Check them below.');
  }
  const ctx = context(db, campaign, c, windows);
  const { fields, text } = buildConfiguration(defs, ctx, c.overrides);
  const outputName = fields.find((f) => f.key === 'output_name')?.value || ctx.outputName;
  const targetUser = ctx.userDirs[c.toGame];
  const details: ConverterDetails = { converter: c, fields, configPreview: text, hasFronterOptions, warnings };

  checks.push({ ok: true, label: `Managed converter: ${c.name}${c.version ? ` ${c.version}` : ''}`, detail: c.dir });
  if (!fs.existsSync(c.exe)) {
    checks.push({ ok: false, label: 'Converter backend present', detail: `Missing: ${c.exe} — reinstall it from the Converters page.` });
  }
  let resolved: ResolvedCommand | null = null;
  const env: Record<string, string> = {};
  if (windows) {
    const wine = store.wine();
    if (!wine) {
      checks.push({
        ok: false,
        label: 'Wine available for the Windows converter build',
        detail: 'Install wine (sudo pacman -S wine, needs [multilib]) or a Proton version in Steam, or set a wine path on the Converters page.',
      });
    } else {
      checks.push({ ok: true, label: 'Runs through Wine', detail: wine.label });
      if (!store.wineReady()) {
        checks.push({
          ok: true,
          severity: 'warning',
          label: 'Wine prefix not prepared yet',
          detail: 'The first run sets Wine up and can sit quietly for a minute. “Prepare Wine” on the Converters page does this ahead of time.',
        });
      }
      Object.assign(env, wineEnv(store.winePrefix()));
      resolved = { env, file: wine.wine, args: [c.exe], cwd: backendDir, display: displayCommand(env, wine.wine, [c.exe]) };
    }
  } else if (fs.existsSync(c.exe)) {
    checks.push(...checkExecutable(c.exe, 'Converter'));
    resolved = { env, file: c.exe, args: [], cwd: backendDir, display: displayCommand(env, c.exe, []) };
  }
  const missing = fields.filter((f) => f.mandatory && !f.value);
  if (missing.length) {
    checks.push({
      ok: false,
      label: 'Converter settings complete',
      detail: `Missing: ${missing.map((m) => m.label).join(', ')} — set game paths in Settings or override on the Converters page.`,
    });
  } else {
    checks.push({ ok: true, label: 'Converter settings complete', detail: `${fields.length} values for configuration.txt` });
  }
  for (const f of fields) {
    // mod folders are created on demand, like the game itself does
    if (f.kind === 'folder' && /[\\/]mod$/.test(f.value)) continue;
    if ((f.kind === 'folder' || f.kind === 'file') && f.value && !fs.existsSync(f.value)) {
      checks.push({ ok: false, severity: f.mandatory ? 'error' : 'warning', label: `${f.label} exists`, detail: f.value });
    }
  }
  checks.push(
    targetUser
      ? { ok: true, label: `Output mod goes to ${GAMES[c.toGame].shortName} mod folder`, detail: path.join(targetUser, 'mod', `${outputName}.mod`) }
      : {
          ok: false,
          severity: 'warning',
          label: `${GAMES[c.toGame].shortName} user-data folder`,
          detail: 'Not set — the converted mod will stay in the converter store.',
        },
  );
  return {
    converter: c,
    checks,
    resolved,
    backendDir,
    configPath: path.join(backendDir, 'configuration.txt'),
    configText: text,
    outputName,
    outputDir: path.join(backendDir, 'output', outputName),
    outputMod: path.join(backendDir, 'output', `${outputName}.mod`),
    targetModDir: targetUser ? path.join(targetUser, 'mod') : null,
    details,
  };
}

/** Write configuration.txt and clear stale output from an earlier run with the same name. */
export function stageManagedRun(prep: ManagedPrep) {
  if (prep.targetModDir) fs.mkdirSync(prep.targetModDir, { recursive: true });
  fs.writeFileSync(prep.configPath, prep.configText);
  fs.rmSync(prep.outputDir, { recursive: true, force: true });
  fs.rmSync(prep.outputMod, { force: true });
}

/**
 * Move the converted mod into the target game's mod folder and return the mod-list entry
 * ("mod/<name>.mod", or an absolute path when there is no target folder).
 */
export function installManagedOutput(prep: ManagedPrep): { entry: string; location: string } {
  const hasDir = fs.existsSync(prep.outputDir);
  const hasMod = fs.existsSync(prep.outputMod);
  if (!hasDir && !hasMod) {
    throw new Error(`Converter finished but wrote no output/${prep.outputName} — check the log above.`);
  }
  if (!prep.targetModDir) return { entry: hasMod ? prep.outputMod : prep.outputDir, location: prep.outputDir };

  fs.mkdirSync(prep.targetModDir, { recursive: true });
  const destDir = path.join(prep.targetModDir, prep.outputName);
  const destMod = path.join(prep.targetModDir, `${prep.outputName}.mod`);
  if (hasDir) {
    fs.rmSync(destDir, { recursive: true, force: true });
    fs.cpSync(prep.outputDir, destDir, { recursive: true });
  }
  let descriptor = hasMod ? fs.readFileSync(prep.outputMod, 'utf8') : `name = "${prep.outputName}"\n`;
  // Point the descriptor at the folder we just installed.
  const pathLine = `path = "mod/${prep.outputName}"`;
  descriptor = /^\s*path\s*=.*$/m.test(descriptor) ? descriptor.replace(/^\s*path\s*=.*$/m, pathLine) : `${descriptor.trimEnd()}\n${pathLine}\n`;
  fs.writeFileSync(destMod, descriptor);
  return { entry: `mod/${prep.outputName}.mod`, location: destDir };
}

export function converterDetails(db: MegaDb, store: ConverterStore, id: number, campaign: Campaign | null): ConverterDetails {
  const c = db.getConverter(id);
  if (!c) throw new Error('Converter not found');
  return prepareManaged(db, store, campaign, c).details;
}
