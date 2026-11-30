import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { strToU8 } from 'fflate';
import { openSave } from '../src/main/saves/container';
import { scanSaveSync } from '../src/main/saves/scan';
import { findLatestSave } from '../src/main/saves';
import * as fx from './fixtures/make';

let dir: string;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mega-saves-'));
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

function write(name: string, data: Uint8Array | string) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, data);
  return p;
}

describe('save containers', () => {
  it('detects zipped EU4 saves', () => {
    const c = openSave(fx.eu4Zip(), 'eu4');
    expect(c.compressed).toBe(true);
    expect(c.format).toBe('text');
    expect(Object.keys(c.sections).sort()).toEqual(['ai', 'gamestate', 'meta']);
  });
  it('detects CK3 SAV header + zip', () => {
    const c = openSave(fx.ck3Compressed(), 'ck3');
    expect(c.header).toMatch(/^SAV/);
    expect(c.compressed).toBe(true);
    expect(c.sections.meta).toContain('meta_title_name');
    expect(c.sections.gamestate).toContain('played_character');
  });
  it('flags binary saves', () => {
    expect(openSave(fx.binaryEu4(), 'eu4').format).toBe('binary');
  });
});

describe('scanSaveSync', () => {
  it('extracts EU4 stats from plaintext', () => {
    const s = scanSaveSync(write('sweden.eu4', fx.EU4_GAMESTATE));
    expect(s.countryTag).toBe('SWE');
    expect(s.countryName).toBe('Sweden');
    expect(s.date).toBe('1600.3.14');
    expect(s.gameVersion).toBe('1.37.2.0');
    expect(s.kpis.prestige?.value).toBe(67.3);
    expect(s.kpis.development?.value).toBe(612);
    expect(s.kpis.military?.value).toBe(3);
    expect(s.kpis.economy?.value).toBe(812.4);
    expect(s.kpis.tech?.value).toBe('17 / 16 / 18');
    expect(s.depth).toBe('full');
    expect(s.extra.find((e) => e.label === 'Rank')?.value).toBe('Kingdom');
  });

  it('extracts EU4 stats from a compressed save', () => {
    const s = scanSaveSync(write('sweden_zip.eu4', fx.eu4Zip()));
    expect(s.compressed).toBe(true);
    expect(s.countryTag).toBe('SWE');
    expect(s.kpis.tech?.value).toBe('17 / 16 / 18');
  });

  it('extracts CK3 stats (compressed and plain)', () => {
    for (const data of [fx.ck3Compressed(), fx.ck3Plain()]) {
      const s = scanSaveSync(write('denmark.ck3', data));
      expect(s.countryName).toBe('Kingdom of Denmark');
      expect(s.countryTag).toBe('k_denmark');
      expect(s.playerName).toBe('Valdemar');
      expect(s.date).toBe('1180.6.2');
      expect(s.kpis.prestige?.value).toBe(1203.5);
      expect(s.kpis.prestige?.detail).toBe('Level 3');
      expect(s.kpis.economy?.value).toBe(354.2);
      expect(s.kpis.development?.value).toBe(2);
      expect(s.kpis.military?.value).toBe(14);
    }
  });

  it('extracts HOI4 stats', () => {
    const s = scanSaveSync(write('germany.hoi4', fx.HOI4_GAMESTATE));
    expect(s.countryTag).toBe('GER');
    expect(s.date).toBe('1939.9.1');
    expect(s.kpis.prestige?.value).toBe(187.5);
    expect(s.kpis.development?.value).toBe(2);
    expect(s.kpis.economy?.value).toBe('8 / 4');
    expect(s.kpis.military?.value).toBe(3);
    expect(s.kpis.tech?.value).toBe(3);
  });

  it('degrades gracefully on binary saves', () => {
    const s = scanSaveSync(write('ironman.eu4', fx.binaryEu4()));
    expect(s.format).toBe('binary');
    expect(s.depth).toBe('metadata-only');
    expect(s.warnings.join(' ')).toMatch(/Binary/);
    expect(s.fileSize).toBe(8192);
  });

  it('degrades gracefully on garbage text', () => {
    const s = scanSaveSync(write('junk.v3', strToU8('this is { not = a save')));
    expect(s.game).toBe('vic3');
    expect(s.depth).toBe('metadata-only');
    expect(s.warnings.length).toBeGreaterThan(0);
  });

  it('rejects unknown extensions', () => {
    expect(() => scanSaveSync(write('notes.txt', 'x'))).toThrow(/extension/);
  });

  it('finds the newest save in a folder', () => {
    const sub = path.join(dir, 'latest');
    fs.mkdirSync(sub);
    const a = path.join(sub, 'old.eu4');
    const b = path.join(sub, 'new.eu4');
    fs.writeFileSync(a, 'x');
    fs.writeFileSync(b, 'x');
    fs.writeFileSync(path.join(sub, 'other.ck3'), 'x');
    fs.utimesSync(a, new Date(2000, 1, 1), new Date(2000, 1, 1));
    expect(findLatestSave(sub, 'eu4')).toBe(b);
  });
});
