import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConversionManager } from '../src/main/converter';
import { MegaDb } from '../src/main/db';
import { GameMonitor, scanProcesses } from '../src/main/gameMonitor';
import { archiveSave } from '../src/main/saveArchive';
import type { ConverterFinishedEvent, GameRunState } from '../src/shared/types';
import * as fx from './fixtures/make';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mega-am-'));

function fakeProc(procs: Record<number, { comm: string; argv0?: string }>): string {
  const root = tmp();
  for (const [pid, p] of Object.entries(procs)) {
    fs.mkdirSync(path.join(root, pid));
    fs.writeFileSync(path.join(root, pid, 'comm'), `${p.comm}\n`);
    fs.writeFileSync(path.join(root, pid, 'cmdline'), `${p.argv0 ?? p.comm}\0--flag\0`);
  }
  fs.mkdirSync(path.join(root, 'self')); // non-numeric entries are ignored
  return root;
}

describe('process scan', () => {
  it('finds native and Proton games, ignores look-alikes', () => {
    const root = fakeProc({
      100: { comm: 'bash' },
      200: { comm: 'eu4' },
      300: { comm: 'wine64-preloader', argv0: 'Z:\\home\\me\\Steam\\steamapps\\common\\Victoria 3\\binaries\\victoria3.exe' },
      310: { comm: 'victoria3.exe' },
      400: { comm: 'eu4-launcher' },
      500: { comm: 'EU4ToVic3Conver', argv0: '/store/EU4ToVic3Converter' },
    });
    const found = scanProcesses(root, 1);
    expect([...found.entries()].sort()).toEqual([
      ['eu4', 200],
      ['vic3', 300],
    ]);
  });
});

describe('game monitor', () => {
  it('tracks sessions, attributes them, heartbeats and sums playtime', () => {
    const db = new MegaDb(':memory:');
    const older = db.createCampaign({ name: 'Old', startingGame: 'eu4', countryName: 'X', countryTag: 'XXX' });
    const main = db.createCampaign({ name: 'Main', startingGame: 'eu4', countryName: 'Sweden', countryTag: 'SWE' });
    let t = new Date('2026-01-01T10:00:00Z').getTime();
    const events: GameRunState[] = [];
    const procRoot = tmp();
    const mon = new GameMonitor(db, (s) => events.push(s), { procRoot, heartbeatMs: 60_000, now: () => new Date(t) });
    mon.noteLaunch(older.id, 'eu4'); // the launched campaign wins over the most recently updated one

    fs.mkdirSync(path.join(procRoot, '42'));
    fs.writeFileSync(path.join(procRoot, '42/comm'), 'eu4\n');
    fs.writeFileSync(path.join(procRoot, '42/cmdline'), 'eu4\0');
    mon.tick();
    expect(events[0]).toMatchObject({ game: 'eu4', running: true, pid: 42, campaignId: older.id });
    expect(mon.isRunning('eu4')).toBe(true);

    t += 90 * 60_000; // 1h30 later
    mon.tick(); // heartbeat
    fs.rmSync(path.join(procRoot, '42'), { recursive: true });
    t += 30 * 60_000;
    mon.tick(); // game closed at 2h
    expect(events[1]).toMatchObject({ game: 'eu4', running: false });
    expect(db.playtime(older.id).eu4).toBe(2 * 3600);
    expect(db.playtime(main.id).eu4).toBeUndefined();

    // a crash mid-session: only time up to the last heartbeat counts
    fs.mkdirSync(path.join(procRoot, '43'));
    fs.writeFileSync(path.join(procRoot, '43/comm'), 'eu4\n');
    fs.writeFileSync(path.join(procRoot, '43/cmdline'), 'eu4\0');
    t += 3600_000;
    mon.tick();
    t += 10 * 60_000;
    mon.tick(); // heartbeat at +10 min
    t += 5 * 60_000; // launcher dies here without stop()
    db.closeDanglingSessions();
    expect(db.playtime(older.id).eu4).toBe(2 * 3600 + 10 * 60);
    const sum = db.campaignSummary(older.id);
    expect(sum.totalSeconds).toBe(2 * 3600 + 10 * 60);
    expect(sum.eras).toHaveLength(1);
    expect(sum.eras[0]).toMatchObject({ game: 'eu4', seconds: 2 * 3600 + 10 * 60, scans: 0, firstDate: null });
    db.close();
  });
});

describe('save archive', () => {
  function setup() {
    const dir = tmp();
    const db = new MegaDb(':memory:');
    const save = path.join(dir, 'Sweden 1821.eu4');
    fs.writeFileSync(save, fx.EU4_GAMESTATE);
    fs.utimesSync(save, new Date('2025-05-05T05:05:05Z'), new Date('2025-05-05T05:05:05Z'));
    const c = db.createCampaign({ name: 'Nordic Ascendancy', startingGame: 'eu4', countryName: 'Sweden', countryTag: 'SWE', currentSavePath: save });
    return { dir, db, c, save };
  }

  it('copies the save with its name and timestamp, and records it', () => {
    const { dir, db, c, save } = setup();
    const a = archiveSave(db, path.join(dir, 'archive'), c, 'manual');
    expect(path.basename(a.archivedPath)).toBe('Sweden 1821.eu4');
    expect(a.archivedPath).toContain(`${c.id}-Nordic_Ascendancy/1-eu4/`);
    expect(fs.readFileSync(a.archivedPath, 'utf8')).toBe(fs.readFileSync(save, 'utf8'));
    expect(fs.statSync(a.archivedPath).mtime.toISOString()).toBe('2025-05-05T05:05:05.000Z');
    expect(db.listArchivedSaves(c.id)).toHaveLength(1);
    expect(() => archiveSave(db, dir, { ...c, currentSavePath: path.join(dir, 'gone.eu4') }, 'manual')).toThrow(/not found/);
    // archiving the unchanged file again reuses the copy instead of duplicating it
    expect(archiveSave(db, path.join(dir, 'archive'), c, 'manual').id).toBe(a.id);
    const conv = archiveSave(db, path.join(dir, 'archive'), c, 'conversion');
    expect(conv.archivedPath).toBe(a.archivedPath);
    expect(conv.reason).toBe('conversion');
    // once the save changes, a new copy is made
    fs.appendFileSync(save, '\n# more');
    expect(archiveSave(db, path.join(dir, 'archive'), c, 'manual').archivedPath).not.toBe(a.archivedPath);
  });

  it('archives before converting and hands the converter the frozen copy', async () => {
    const { dir, db, c, save } = setup();
    const conv = path.join(dir, 'conv.sh');
    fs.writeFileSync(conv, '#!/bin/sh\necho "input=$2"\nmkdir -p "$(dirname "$4")"; echo x > "$4"\n', { mode: 0o755 });
    db.saveGamePaths({ ...db.getGamePaths('eu4'), converterPath: conv, converterArgs: '--save {save} --out {output}', converterOutput: path.join(dir, 'out/new.v3') });
    let done!: (e: ConverterFinishedEvent) => void;
    const fin = new Promise<ConverterFinishedEvent>((r) => (done = r));
    const log: string[] = [];
    new ConversionManager({ db, archiveRoot: path.join(dir, 'archive'), emitOutput: (e) => log.push(e.text), emitFinished: done }).start(c.id, {});
    expect((await fin).success).toBe(true);
    const [archived] = db.listArchivedSaves(c.id);
    expect(archived.reason).toBe('conversion');
    expect(log.join('')).toContain(`input=${archived.archivedPath}`);
    expect(log.join('')).not.toContain(`input=${save}`);
    expect(db.listTimeline(c.id)[0].finalSavePath).toBe(archived.archivedPath);
  });
});

describe('chronicle export', () => {
  it('builds a self-contained, escaped, script-free page with one chapter per era', async () => {
    const { buildChronicle } = await import('../src/main/chronicle');
    const { HeraldryService } = await import('../src/main/heraldry');
    const dir = tmp();
    const db = new MegaDb(':memory:');
    const c = db.createCampaign({ name: 'Kalmar <script>alert(1)</script>', startingGame: 'eu4', countryName: 'Sweden & Norway', countryTag: 'SWE' });
    const save = path.join(dir, 'a.eu4');
    fs.writeFileSync(save, fx.EU4_GAMESTATE);
    const { scanSaveSync } = await import('../src/main/saves/scan');
    const s1 = scanSaveSync(save);
    db.addSnapshot(c.id, 'eu4', save, s1);
    const later = { ...s1, date: '1700.1.1', kpis: { ...s1.kpis, prestige: { label: 'Prestige', value: 99 } } };
    db.addSnapshot(c.id, 'eu4', save, later);
    db.advanceCampaign(c.id, { toGame: 'vic3', finalSavePath: save, finalStats: later, newSavePath: null, newCountryName: 'Scandinavia' });

    const html = buildChronicle(c.id, { db, heraldry: new HeraldryService(db), appRoot: path.resolve(__dirname, '..') });
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain('Kalmar &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('Sweden &amp; Norway');
    expect(html.match(/<section class="era"/g)).toHaveLength(2);
    expect(html).toContain('1600 – 1700');
    expect(html).toMatch(/<td>67\.3<\/td><td class="arrow">→<\/td><td class="to">99<\/td><td class="up">\+31\.7<\/td>/);
    expect(html).toContain("font-src data:");
    // EU4 Sweden → Fraktur, Vic3 Scandinavia → Didone, both embedded
    expect(html).toMatch(/@font-face\{font-family:'UnifrakturCook'.*base64,/);
    expect(html).toMatch(/@font-face\{font-family:'Playfair Display'.*base64,/);
    expect(html).not.toMatch(/url\((?!data:)/); // nothing loads from disk or network
  });
});
