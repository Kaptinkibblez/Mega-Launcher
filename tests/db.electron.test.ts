import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import BetterSqlite3 from 'better-sqlite3';
import { MegaDb, MIGRATIONS } from '../src/main/db';
import { ConversionManager, conversionPreflight } from '../src/main/converter';
import type { ConverterFinishedEvent } from '../src/shared/types';
import { scanSaveSync } from '../src/main/saves/scan';
import * as fx from './fixtures/make';

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'mega-db-'));
}

describe('MegaDb', () => {
  it('migrates, seeds game rows and round-trips campaigns', () => {
    const dir = tmp();
    const db = new MegaDb(path.join(dir, 'x.db'));
    expect(db.schemaVersion).toBe(MIGRATIONS.length);
    expect(db.listGamePaths().map((g) => g.game)).toEqual(['ck3', 'eu4', 'vic3', 'hoi4']);
    const c = db.createCampaign({
      name: 'Nordic Ascendancy',
      startingGame: 'ck3',
      countryName: 'Denmark',
      countryTag: 'k_denmark',
      mods: { ck3: ['mod/ugc_1.mod'], eu4: ['mod/ugc_2.mod', ''] },
    });
    expect(c.currentGame).toBe('ck3');
    expect(c.countryTag).toBe('k_denmark');
    expect(c.mods.eu4).toEqual(['mod/ugc_2.mod']);
    expect(db.listTimeline(c.id)).toHaveLength(1);
    const u = db.updateCampaign(c.id, { status: 'ready_to_convert', notes: 'hi' });
    expect(u.status).toBe('ready_to_convert');
    db.close();
    // reopen: data persists and migrations are idempotent
    const db2 = new MegaDb(path.join(dir, 'x.db'));
    expect(db2.listCampaigns()).toHaveLength(1);
    expect(() => db2.createCampaign({ name: ' ', startingGame: 'eu4', countryName: '', countryTag: '' })).toThrow();
    db2.deleteCampaign(c.id);
    expect(db2.listTimeline(c.id)).toHaveLength(0); // cascade
    db2.close();
  });

  it('validates theme settings', () => {
    const db = new MegaDb(':memory:');
    const c = db.createCampaign({ name: 'T', startingGame: 'ck3', countryName: 'X', countryTag: 'k_x' });
    expect(c.themeMode).toBe('country');
    expect(db.updateCampaign(c.id, { themeMode: 'custom', themeColor: '#1A426F' }).themeColor).toBe('#1a426f');
    expect(() => db.updateCampaign(c.id, { themeColor: 'blue' })).toThrow(/#1a426f/);
    expect(() => db.updateCampaign(c.id, { themeMode: 'neon' as never })).toThrow();
    expect(db.updateCampaign(c.id, { titleFont: 'uncial' }).titleFont).toBe('uncial');
    expect(db.updateCampaign(c.id, { titleFont: null }).titleFont).toBeNull();
    expect(() => db.updateCampaign(c.id, { titleFont: 'comic-sans' })).toThrow(/Unknown font/);
    db.close();
  });

  it('stores snapshots and game paths', () => {
    const db = new MegaDb(':memory:');
    const c = db.createCampaign({ name: 'A', startingGame: 'eu4', countryName: 'Sweden', countryTag: 'SWE' });
    db.saveGamePaths({ ...db.getGamePaths('eu4'), launchCommand: ' steam -applaunch 236850 ', writeModLoad: true });
    expect(db.getGamePaths('eu4').launchCommand).toBe('steam -applaunch 236850');
    expect(db.getGamePaths('eu4').writeModLoad).toBe(true);
    const dir = tmp();
    const p = path.join(dir, 's.eu4');
    fs.writeFileSync(p, fx.EU4_GAMESTATE);
    db.addSnapshot(c.id, 'eu4', p, scanSaveSync(p));
    expect(db.latestSnapshot(c.id)?.stats.countryTag).toBe('SWE');
    db.close();
  });
});

function waitFinished(): { promise: Promise<ConverterFinishedEvent>; emit: (e: ConverterFinishedEvent) => void } {
  let emit!: (e: ConverterFinishedEvent) => void;
  const promise = new Promise<ConverterFinishedEvent>((r) => (emit = r));
  return { promise, emit };
}

describe('conversion flow', () => {
  function setup(script: string, mode = 0o755, output = '') {
    const dir = tmp();
    const db = new MegaDb(':memory:');
    const save = path.join(dir, 'final.eu4');
    fs.writeFileSync(save, fx.EU4_GAMESTATE);
    const conv = path.join(dir, 'convert.sh');
    fs.writeFileSync(conv, script, { mode });
    fs.chmodSync(conv, mode);
    db.saveGamePaths({
      ...db.getGamePaths('eu4'),
      converterPath: conv,
      converterArgs: '--save {save} --out "{output}" --tag {tag}',
      converterOutput: output ? path.join(dir, output) : '',
    });
    const c = db.createCampaign({ name: 'Run', startingGame: 'eu4', countryName: 'Sweden', countryTag: 'SWE', currentSavePath: save });
    db.addSnapshot(c.id, 'eu4', save, scanSaveSync(save));
    return { dir, db, c };
  }

  it('runs the converter, captures output and advances on success (mod output)', async () => {
    const { db, c, dir } = setup(
      '#!/bin/sh\necho "converting $2 for $6"\necho "warn" 1>&2\nmkdir -p "$4"\necho name=x > "$4.mod"\nexit 0\n',
      0o755,
      'mod/Converted_SWE',
    );
    const out: string[] = [];
    const fin = waitFinished();
    const mgr = new ConversionManager({ db, emitOutput: (e) => out.push(`${e.stream}:${e.text}`), emitFinished: fin.emit });
    expect(conversionPreflight(db, c.id).canRun).toBe(true);
    mgr.start(c.id, { newCountryName: 'Scandinavia', newCountryTag: 'scn' });
    const res = await fin.promise;
    expect(res.success).toBe(true);
    expect(out.join('')).toContain('converting');
    expect(out.some((l) => l.startsWith('stderr:warn'))).toBe(true);
    const after = db.requireCampaign(c.id);
    expect(after.currentGame).toBe('vic3');
    expect(after.status).toBe('awaiting_save');
    expect(after.countryName).toBe('Scandinavia');
    expect(after.mods.vic3).toEqual([path.join(dir, 'mod/Converted_SWE.mod')]);
    const tl = db.listTimeline(c.id);
    expect(tl.map((t) => [t.game, t.status])).toEqual([
      ['eu4', 'completed'],
      ['vic3', 'active'],
    ]);
    expect(tl[0].finalStats?.countryTag).toBe('SWE');
    const runs = db.listConversionRuns(c.id);
    expect(runs[0].success).toBe(true);
    expect(runs[0].log).toContain('! warn');
  });

  it('fails gracefully on non-zero exit and leaves the campaign untouched', async () => {
    const { db, c } = setup('#!/bin/sh\necho "[ERROR] Could not find EU4 install" \nexit 3\n');
    const fin = waitFinished();
    const mgr = new ConversionManager({ db, emitOutput: () => {}, emitFinished: fin.emit });
    mgr.start(c.id, {});
    const res = await fin.promise;
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/code 3/);
    expect(db.requireCampaign(c.id).currentGame).toBe('eu4');
  });

  it('fails when the expected output is missing even with exit 0', async () => {
    const { db, c } = setup('#!/bin/sh\nexit 0\n', 0o755, 'out/never.v3');
    const fin = waitFinished();
    new ConversionManager({ db, emitOutput: () => {}, emitFinished: fin.emit }).start(c.id, {});
    const res = await fin.promise;
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/no output/);
  });

  it('sets the new save when the converter outputs a save for the next game', async () => {
    const { db, c, dir } = setup('#!/bin/sh\nmkdir -p "$(dirname "$4")"\necho x > "$4"\n', 0o755, 'out/converted.v3');
    const fin = waitFinished();
    new ConversionManager({ db, emitOutput: () => {}, emitFinished: fin.emit }).start(c.id, {});
    expect((await fin.promise).success).toBe(true);
    const after = db.requireCampaign(c.id);
    expect(after.currentSavePath).toBe(path.join(dir, 'out/converted.v3'));
    expect(after.status).toBe('active');
  });

  it('blocks non-executable converters in preflight with a chmod hint', () => {
    const { db, c } = setup('#!/bin/sh\nexit 0\n', 0o644);
    const pre = conversionPreflight(db, c.id);
    expect(pre.canRun).toBe(false);
    expect(pre.checks.find((k) => !k.ok)?.detail).toMatch(/chmod \+x/);
  });

  it('can cancel a long-running converter', async () => {
    const { db, c } = setup('#!/bin/sh\nsleep 30\n');
    const fin = waitFinished();
    const mgr = new ConversionManager({ db, emitOutput: () => {}, emitFinished: fin.emit });
    const { runId } = mgr.start(c.id, {});
    await new Promise((r) => setTimeout(r, 200));
    expect(mgr.cancel(runId)).toBe(true);
    const res = await fin.promise;
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/Cancelled/);
  });
});

describe('backups and migrations', () => {
  it('upgrades a v1 database, taking a backup first', () => {
    const dir = tmp();
    const file = path.join(dir, 'm.db');
    // a database exactly as schema v1 left it
    const raw = new BetterSqlite3(file);
    raw.exec(MIGRATIONS[0]);
    raw.pragma('user_version = 1');
    raw
      .prepare(
        `INSERT INTO campaigns (name, starting_game, current_game, country_name, country_tag, created_at, updated_at)
         VALUES ('Old', 'ck3', 'ck3', 'Leon', 'k_leon', '2026-01-01', '2026-01-01')`,
      )
      .run();
    raw.close();

    const db2 = new MegaDb(file);
    expect(db2.schemaVersion).toBe(MIGRATIONS.length);
    expect(db2.listCampaigns()[0].autoScan).toBe(false);
    expect(db2.listCampaigns()[0].themeMode).toBe('country');
    expect(db2.updateCampaign(db2.listCampaigns()[0].id, { autoScan: true }).autoScan).toBe(true);
    const backups = db2.listBackups();
    expect(backups).toHaveLength(1);
    expect(backups[0].path).toMatch(new RegExp(`pre-v${MIGRATIONS.length}\\.db$`));
    // the backup is a complete, openable copy of the pre-upgrade data
    const old = new BetterSqlite3(backups[0].path, { readonly: true });
    expect(old.pragma('user_version', { simple: true })).toBe(1);
    expect((old.prepare('SELECT name FROM campaigns').get() as { name: string }).name).toBe('Old');
    old.close();
    db2.close();
  });

  it('refuses databases from a newer build', () => {
    const file = path.join(tmp(), 'n.db');
    const db = new MegaDb(file);
    db.db.pragma('user_version = 99');
    db.close();
    expect(() => new MegaDb(file)).toThrow(/newer than this build/);
  });

  it('backs up daily and keeps only the newest 10', () => {
    const db = new MegaDb(path.join(tmp(), 'b.db'));
    expect(db.backupIfStale()).toBeNull(); // nothing worth backing up yet
    db.createCampaign({ name: 'A', startingGame: 'eu4', countryName: 'X', countryTag: 'XXX' });
    expect(db.backupIfStale()).not.toBeNull();
    expect(db.backupIfStale()).toBeNull(); // already backed up today
    for (let i = 0; i < 12; i++) db.backup(`t${i}`);
    expect(db.listBackups()).toHaveLength(10);
    db.close();
  });
});

describe('save folder watcher', () => {
  it('announces new saves and auto-scans when enabled', async () => {
    const { SaveWatcher } = await import('../src/main/campaignSaves');
    const dir = tmp();
    const saves = path.join(dir, 'save games');
    fs.mkdirSync(saves);
    const db = new MegaDb(':memory:');
    db.saveGamePaths({ ...db.getGamePaths('eu4'), saveDir: saves });
    const c = db.createCampaign({ name: 'W', startingGame: 'eu4', countryName: 'Sweden', countryTag: 'SWE' });
    fs.writeFileSync(path.join(saves, 'first.eu4'), fx.EU4_GAMESTATE);

    const events: { path: string; autoScanned: boolean }[] = [];
    const watcher = new SaveWatcher(db, (e) => events.push(e));
    expect(watcher.watch(c.id).watching).toBe(true);
    await new Promise((r) => setTimeout(r, 1500));
    expect(events.map((e) => path.basename(e.path))).toEqual(['first.eu4']);
    expect(events[0].autoScanned).toBe(false);

    db.updateCampaign(c.id, { autoScan: true });
    fs.writeFileSync(path.join(saves, 'second.eu4'), fx.EU4_GAMESTATE);
    await new Promise((r) => setTimeout(r, 4500));
    expect(events).toHaveLength(2);
    expect(events[1].autoScanned).toBe(true);
    expect(db.requireCampaign(c.id).currentSavePath).toBe(path.join(saves, 'second.eu4'));
    expect(db.latestSnapshot(c.id)?.stats.countryTag).toBe('SWE');
    watcher.unwatch();
    db.close();
  }, 15000);
});
