/**
 * Manual conversion handoff: run the user's converter on the current save, stream its
 * output live, then — only if it clearly succeeded — advance the campaign to the next game.
 *
 * Community converters (CK3ToEU4, EU4ToVic3, Vic3ToHoI4 …) usually produce a *mod*, not a
 * save: you enable the mod and start a new game. So the configured output may be:
 *   - a save file for the next game  → becomes the campaign's current save
 *   - a .mod descriptor or a mod dir → added to the next game's mod list, campaign waits for a save
 *   - nothing configured             → exit code 0 is trusted, campaign waits for a save
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { GAMES, nextGame, type GameId } from '../shared/games';
import type {
  ArchivedSave,
  CheckItem,
  ConversionPreflight,
  ConversionStartOptions,
  ConverterFinishedEvent,
  ConverterOutputEvent,
  ResolvedCommand,
} from '../shared/types';
import { buildCommand, checkExecutable, CommandParseError, expandHome, shellQuote, tokenize } from './commandLine';
import type { MegaDb } from './db';
import { UserError } from './errors';
import { blocking, placeholderValues } from './launcher';
import { installManagedOutput, prepareManaged, stageManagedRun, type ManagedPrep } from './converters/managed';
import type { ConverterStore } from './converters/store';
import { archiveSave } from './saveArchive';

const MAX_LOG_CHARS = 2_000_000;

interface Prepared {
  pre: ConversionPreflight;
  resolved: ResolvedCommand | null;
  outputPath: string | null;
  managed?: ManagedPrep;
}

function prepare(db: MegaDb, campaignId: number, store?: ConverterStore, saveOverride?: string): Prepared {
  const stored = db.requireCampaign(campaignId);
  // During a run the converter reads the archived (frozen) copy of the final save.
  const campaign = saveOverride ? { ...stored, currentSavePath: saveOverride } : stored;
  const from = campaign.currentGame;
  const to = nextGame(from);
  const checks: CheckItem[] = [];
  if (!to) {
    return {
      pre: {
        fromGame: from,
        toGame: from,
        checks: [{ ok: false, label: 'Next game in chain', detail: `${GAMES[from].name} is the final game.` }],
        command: null,
        cwd: null,
        canRun: false,
      },
      resolved: null,
      outputPath: null,
    };
  }
  const paths = db.getGamePaths(from);
  const target = db.getGamePaths(to);
  const usesSave = /\{save(_dir|_name)?\}/.test(paths.converterArgs);

  if (campaign.currentSavePath) {
    const save = expandHome(campaign.currentSavePath);
    if (fs.existsSync(save)) checks.push({ ok: true, label: 'Final save exists', detail: save });
    else checks.push({ ok: false, label: 'Final save exists', detail: `Missing: ${save}`, severity: usesSave ? 'error' : 'warning' });
  } else {
    checks.push({
      ok: false,
      label: 'Final save selected',
      detail: 'Pick or scan the save you want to convert on the dashboard.',
      severity: usesSave ? 'error' : 'warning',
    });
  }

  // A converter installed in the launcher's own store takes precedence over a custom command.
  const managedConverter = paths.converterId != null && store ? db.getConverter(paths.converterId) : null;
  if (managedConverter && store) {
    const m = prepareManaged(db, store, campaign, managedConverter);
    checks.push(...m.checks);
    return {
      pre: {
        fromGame: from,
        toGame: to,
        checks,
        command: m.resolved?.display ?? null,
        cwd: m.backendDir,
        canRun: !!m.resolved && blocking(checks).length === 0,
        configPreview: m.configText,
        managedName: `${managedConverter.name}${managedConverter.version ? ` ${managedConverter.version}` : ''}`,
      },
      resolved: m.resolved,
      outputPath: m.outputDir,
      managed: m,
    };
  }

  if (!paths.converterPath) {
    checks.push({
      ok: false,
      label: `${GAMES[from].shortName} → ${GAMES[to].shortName} converter configured`,
      detail: 'Install one on the Converters page, or set a custom converter command in Settings.',
    });
    return { pre: { fromGame: from, toGame: to, checks, command: null, cwd: null, canRun: false }, resolved: null, outputPath: null };
  }

  const outputPath = paths.converterOutput
    ? expandHome(
        paths.converterOutput.replace(/\{(tag|campaign|country)\}/g, (_m, k: string) =>
          k === 'tag' ? campaign.countryTag : k === 'campaign' ? campaign.name : campaign.countryName,
        ),
      )
    : null;
  const converterAbs = expandHome(paths.converterPath);
  const cwd = paths.converterWorkdir ? expandHome(paths.converterWorkdir) : path.dirname(path.resolve(converterAbs));

  let resolved: ResolvedCommand | null = null;
  try {
    // Converter path is taken verbatim (no tokenizing), args follow shell-quoting rules.
    const argLine = paths.converterArgs.trim();
    tokenize(argLine); // validate quoting early for a clean error message
    resolved = buildCommand(`${shellQuote(converterAbs)} ${argLine}`, {
      values: placeholderValues(campaign, paths, { targetInstall: target.installPath, output: outputPath ?? '' }),
      cwd,
    });
    checks.push({ ok: true, label: 'Converter command parses' });
  } catch (e) {
    checks.push({ ok: false, label: 'Converter command parses', detail: e instanceof CommandParseError ? e.message : String(e) });
  }
  checks.push(...checkExecutable(converterAbs, 'Converter'));
  checks.push(
    fs.existsSync(cwd)
      ? { ok: true, label: 'Working directory exists', detail: cwd }
      : { ok: false, label: 'Working directory exists', detail: cwd },
  );
  if (outputPath) {
    checks.push({ ok: true, label: 'Output location', detail: outputPath });
  } else {
    checks.push({
      ok: false,
      severity: 'warning',
      label: 'Output location configured',
      detail: 'Without it, success is judged by exit code alone.',
    });
  }
  if (!target.installPath) {
    checks.push({ ok: false, severity: 'warning', label: `${GAMES[to].shortName} install path`, detail: 'Not set — many converters need it.' });
  }

  const canRun = !!resolved && blocking(checks).length === 0;
  return {
    pre: { fromGame: from, toGame: to, checks, command: resolved?.display ?? null, cwd, canRun },
    resolved,
    outputPath,
  };
}

export function conversionPreflight(db: MegaDb, campaignId: number, store?: ConverterStore): ConversionPreflight {
  return prepare(db, campaignId, store).pre;
}

/** Newest mtime of a path; for directories, looks two levels deep. */
function newestMtime(p: string, depth = 2): number {
  let st: fs.Stats;
  try {
    st = fs.statSync(p);
  } catch {
    return 0;
  }
  let t = st.mtimeMs;
  if (st.isDirectory() && depth > 0) {
    try {
      for (const e of fs.readdirSync(p)) t = Math.max(t, newestMtime(path.join(p, e), depth - 1));
    } catch {
      /* unreadable */
    }
  }
  return t;
}

interface Running {
  child: ChildProcess;
  campaignId: number;
  cancelled: boolean;
}

export interface ConverterDeps {
  db: MegaDb;
  emitOutput: (e: ConverterOutputEvent) => void;
  emitFinished: (e: ConverterFinishedEvent) => void;
  store?: ConverterStore;
  /** Where final saves are archived before conversion; unset disables archiving (tests). */
  archiveRoot?: string;
}

export class ConversionManager {
  private running = new Map<number, Running>();

  constructor(private deps: ConverterDeps) {}

  isRunning(campaignId: number) {
    for (const r of this.running.values()) if (r.campaignId === campaignId) return true;
    return false;
  }

  start(campaignId: number, opts: ConversionStartOptions): { runId: number } {
    const { db } = this.deps;
    if (this.isRunning(campaignId)) throw new UserError('A conversion is already running for this campaign.');
    const notReady = (p: Prepared) => {
      const first = blocking(p.pre.checks)[0];
      return new UserError(first ? `${first.label}: ${first.detail ?? 'failed'}` : 'Conversion is not ready.');
    };
    let prepared = prepare(db, campaignId, this.deps.store);
    if (!prepared.pre.canRun || !prepared.resolved) throw notReady(prepared);

    // Freeze the final save: games recycle autosave slots, and the converter should read
    // exactly the file the era ended on.
    let archived: ArchivedSave | null = null;
    const current = db.requireCampaign(campaignId);
    if (this.deps.archiveRoot && current.currentSavePath && fs.existsSync(expandHome(current.currentSavePath))) {
      try {
        archived = archiveSave(db, this.deps.archiveRoot, current, 'conversion');
      } catch (e) {
        throw new UserError(`Could not archive the final save before converting: ${(e as Error).message}`);
      }
      prepared = prepare(db, campaignId, this.deps.store, archived.archivedPath);
      if (!prepared.pre.canRun || !prepared.resolved) throw notReady(prepared);
    }
    const { pre, managed, outputPath } = prepared;
    const resolved = prepared.resolved!;
    const from = pre.fromGame;
    const to = pre.toGame;
    const runId = db.startConversionRun(campaignId, from, to, resolved.display, resolved.cwd);
    const startedAt = Date.now();
    let log = '';
    let errors = 0;
    let warnings = 0;
    const append = (stream: ConverterOutputEvent['stream'], text: string) => {
      if (stream !== 'system') {
        errors += (text.match(/\[ERROR\]|\bERROR\b/g) ?? []).length;
        warnings += (text.match(/\[WARNING\]|\bWARN(ING)?\b/g) ?? []).length;
      }
      log += stream === 'stderr' ? text.replace(/^(?=.)/gm, '! ') : text;
      if (log.length > MAX_LOG_CHARS) log = '…(truncated)…\n' + log.slice(log.length - MAX_LOG_CHARS);
      this.deps.emitOutput({ runId, stream, text });
    };

    if (managed) {
      try {
        stageManagedRun(managed);
      } catch (e) {
        db.finishConversionRun(runId, { exitCode: null, success: false, error: (e as Error).message, log: '', outputPath: null });
        throw new UserError(`Could not prepare the converter: ${(e as Error).message}`);
      }
      append('system', `# ${managed.configPath}\n${managed.configText.replace(/^/gm, '#   ')}\n`);
    }
    if (archived) append('system', `# final save archived → ${archived.archivedPath}\n`);
    append('system', `$ ${resolved.display}\n  (cwd: ${resolved.cwd})\n\n`);
    db.addActivity(campaignId, 'convert', `Conversion ${GAMES[from].shortName} → ${GAMES[to].shortName} started`);

    let child: ChildProcess;
    try {
      child = spawn(resolved.file, resolved.args, {
        cwd: resolved.cwd,
        env: { ...process.env, ...resolved.env },
        detached: true, // own process group so Cancel can stop helper processes too
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      this.finish(runId, campaignId, { from, to, code: null, error: (e as Error).message, log, outputPath, startedAt, opts, errors, warnings, managed, archived });
      return { runId };
    }
    const entry: Running = { child, campaignId, cancelled: false };
    this.running.set(runId, entry);
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (d: string) => append('stdout', d));
    child.stderr?.on('data', (d: string) => append('stderr', d));

    let spawnError: string | null = null;
    child.on('error', (err: NodeJS.ErrnoException) => {
      spawnError =
        err.code === 'ENOENT'
          ? `Converter not found: ${resolved.file}`
          : err.code === 'EACCES'
            ? `Permission denied: ${resolved.file} (chmod +x, or the filesystem is mounted noexec)`
            : err.code === 'ENOEXEC'
              ? `${resolved.file} is not executable as-is — scripts need a #! line`
              : err.message;
      append('system', `\n✖ ${spawnError}\n`);
    });
    child.on('close', (code, signal) => {
      this.running.delete(runId);
      const error = spawnError
        ? spawnError
        : entry.cancelled
          ? 'Cancelled by user'
          : signal
            ? `Converter was killed by ${signal}`
            : code !== 0
              ? `Converter exited with code ${code}`
              : null;
      this.finish(runId, campaignId, { from, to, code, error, log, outputPath, startedAt, opts, errors, warnings, managed, archived });
    });
    return { runId };
  }

  cancel(runId: number): boolean {
    const r = this.running.get(runId);
    if (!r || !r.child.pid) return false;
    r.cancelled = true;
    const pid = r.child.pid;
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      r.child.kill('SIGTERM');
    }
    setTimeout(() => {
      if (this.running.has(runId)) {
        try {
          process.kill(-pid, 'SIGKILL');
        } catch {
          /* already gone */
        }
      }
    }, 5000).unref();
    return true;
  }

  cancelAll() {
    for (const id of [...this.running.keys()]) this.cancel(id);
  }

  private finish(
    runId: number,
    campaignId: number,
    r: {
      from: GameId;
      to: GameId;
      code: number | null;
      error: string | null;
      log: string;
      outputPath: string | null;
      startedAt: number;
      opts: ConversionStartOptions;
      errors: number;
      warnings: number;
      managed?: ManagedPrep;
      archived?: ArchivedSave | null;
    },
  ) {
    const { db } = this.deps;
    let error = r.error;
    let newSavePath: string | null = null;
    const addMods: string[] = [];

    if (!error && r.managed) {
      // Managed converters: move output/<name> into the next game's mod folder.
      try {
        const out = installManagedOutput(r.managed);
        addMods.push(out.entry);
        this.deps.emitOutput({ runId, stream: 'system', text: `\n→ Installed converted mod to ${out.location}\n` });
      } catch (e) {
        error = (e as Error).message;
      }
    } else if (!error && r.outputPath) {
      // Verify the output really was produced by this run.
      if (!fs.existsSync(r.outputPath)) {
        error = `Converter exited cleanly but no output was found at ${r.outputPath}`;
      } else if (newestMtime(r.outputPath) + 2000 < r.startedAt) {
        error = `Output at ${r.outputPath} was not updated by this run — check the converter log above`;
      } else {
        const st = fs.statSync(r.outputPath);
        if (st.isFile() && r.outputPath.toLowerCase().endsWith(GAMES[r.to].saveExtension)) {
          newSavePath = r.outputPath;
        } else if (st.isFile() && r.outputPath.endsWith('.mod')) {
          addMods.push(r.outputPath);
        } else if (st.isDirectory()) {
          const descriptor = `${r.outputPath.replace(/\/+$/, '')}.mod`;
          addMods.push(fs.existsSync(descriptor) ? descriptor : r.outputPath);
        } else {
          addMods.push(r.outputPath);
        }
      }
    }

    const success = !error;
    const summary = success
      ? `Converted ${GAMES[r.from].shortName} → ${GAMES[r.to].shortName}` +
        (newSavePath ? ' (new save ready)' : addMods.length ? ` (mod added: ${path.basename(addMods[0])})` : '') +
        (r.warnings || r.errors ? ` — ${r.errors} error line(s), ${r.warnings} warning line(s) in log` : '')
      : `Conversion failed: ${error}`;

    const tail = `\n${success ? '✔' : '✖'} ${summary}\n`;
    this.deps.emitOutput({ runId, stream: 'system', text: tail });
    db.finishConversionRun(runId, { exitCode: r.code, success, error, log: r.log + tail, outputPath: r.outputPath });

    let advanced = false;
    if (success) {
      try {
        const campaign = db.requireCampaign(campaignId);
        const last = db.latestSnapshot(campaignId, r.from);
        db.advanceCampaign(campaignId, {
          toGame: r.to,
          finalSavePath: r.archived?.archivedPath ?? campaign.currentSavePath,
          finalStats: last?.stats ?? null,
          newSavePath,
          newCountryName: r.opts.newCountryName,
          newCountryTag: r.opts.newCountryTag,
          addMods,
        });
        advanced = true;
        db.addActivity(campaignId, 'convert', summary);
      } catch (e) {
        error = `Converted, but updating the campaign failed: ${(e as Error).message}`;
        db.addActivity(campaignId, 'error', error);
      }
    } else {
      db.addActivity(campaignId, 'error', summary);
    }
    this.deps.emitFinished({
      runId,
      campaignId,
      success: success && advanced,
      exitCode: r.code,
      error,
      outputPath: r.outputPath,
      advanced,
      summary,
    });
  }
}
