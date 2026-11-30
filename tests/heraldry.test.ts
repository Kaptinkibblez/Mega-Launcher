import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { compositeCoa, parseCoa } from '../src/main/heraldry/coa';
import { hsvToRgb, parseColorValue, readNamedColors, toHex } from '../src/main/heraldry/colors';
import { GameFiles, modDirectories } from '../src/main/heraldry/gameFiles';
import { decodeDds, decodeTga, dominantColor, encodePng, type RgbaImage } from '../src/main/heraldry/image';
import { parse, parseAt } from '../src/main/saves/clausewitz';
import { scanSaveSync } from '../src/main/saves/scan';
import * as fx from './fixtures/make';
import { makeDds, makeSolidDxt, makeTga } from './fixtures/images';

const px = (img: RgbaImage, x: number, y: number) => Array.from(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));

/** Decode our own PNGs (filter 0 only) to verify the encoder round-trips. */
function decodePng(buf: Buffer): RgbaImage {
  expect(buf.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  let o = 8;
  let w = 0;
  let h = 0;
  const idat: Buffer[] = [];
  while (o < buf.length) {
    const len = buf.readUInt32BE(o);
    const type = buf.toString('latin1', o + 4, o + 8);
    const data = buf.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
    } else if (type === 'IDAT') idat.push(data);
    o += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) out.set(raw.subarray(y * (w * 4 + 1) + 1, (y + 1) * (w * 4 + 1)), y * w * 4);
  return { width: w, height: h, data: out };
}

describe('image codecs', () => {
  const pattern = (x: number, y: number): [number, number, number, number] => [x * 80, y * 80, 10, 200 + x];

  it('decodes TGA with bottom-left and top-left origins, raw and RLE', () => {
    for (const opts of [{}, { topLeft: true }, { rle: true }, { rle: true, topLeft: true }]) {
      const img = decodeTga(makeTga(3, 2, pattern, opts));
      expect([img.width, img.height]).toEqual([3, 2]);
      expect(px(img, 0, 0)).toEqual([0, 0, 10, 200]);
      expect(px(img, 2, 1)).toEqual([160, 80, 10, 202]);
    }
  });

  it('decodes uncompressed and DXT1/DXT5 DDS', () => {
    const img = decodeDds(makeDds(3, 2, pattern));
    expect(px(img, 2, 1)).toEqual([160, 80, 10, 202]);
    const red565 = 0xf800;
    expect(px(decodeDds(makeSolidDxt(red565, 'DXT1')), 1, 1)).toEqual([255, 0, 0, 255]);
    expect(px(decodeDds(makeSolidDxt(0x07e0, 'DXT5', 128)), 3, 3)).toEqual([0, 255, 0, 128]);
    expect(() => decodeDds(new Uint8Array(10))).toThrow();
  });

  it('finds the dominant flag colour, ignoring white and black', () => {
    // Swedish-style flag: blue field with a narrower yellow cross and a white border
    const flag = decodeTga(makeTga(30, 20, (x, y) => (x === 0 || y === 0 ? [255, 255, 255, 255] : (x >= 9 && x < 13) || (y >= 8 && y < 12) ? [254, 204, 0, 255] : [0, 82, 147, 255])));
    expect(dominantColor(flag)).toEqual([0, 82, 147]);
    expect(dominantColor(decodeTga(makeTga(4, 4, () => [255, 255, 255, 255])))).toBeNull();
  });

  it('round-trips PNG encoding', () => {
    const img = decodeTga(makeTga(5, 4, pattern));
    const back = decodePng(encodePng(img));
    expect(back.width).toBe(5);
    expect(Array.from(back.data)).toEqual(Array.from(img.data));
  });
});

describe('colours', () => {
  it('parses every Paradox colour syntax', () => {
    expect(parseColorValue(parseAt('{ 26 66 111 }'))).toEqual([26, 66, 111]);
    expect(parseColorValue(parseAt('rgb { 0.5 0.25 1.0 }'))).toEqual([128, 64, 255]);
    expect(parseColorValue(parseAt('hsv { 0 1 1 }'))).toEqual([255, 0, 0]);
    expect(parseColorValue(parseAt('hsv360 { 120 100 100 }'))).toEqual([0, 255, 0]);
    expect(parseColorValue(parseAt('hex { 1a426f }'))).toEqual([26, 66, 111]);
    expect(toHex(hsvToRgb(0.6, 0.5, 0.5))).toMatch(/^#[0-9a-f]{6}$/);
    expect(readNamedColors(parse('colors = { red = hsv { 0 1 0.5 } gold = { 200 160 40 } }'))).toEqual({ red: [128, 0, 0], gold: [200, 160, 40] });
  });
});

describe('coat of arms', () => {
  const def = parseCoa(
    parseAt(`{
      pattern = "pattern_split.dds"
      color1 = "red"
      color2 = rgb { 0 0 255 }
      colored_emblem = {
        texture = "ce_square.dds"
        color1 = yellow
        instance = { position = { @cx 0.5 } scale = { 0.5 0.5 } }
      }
    }`),
    { cx: '0.25' },
  )!;

  it('parses definitions, including @variables', () => {
    expect(def.pattern).toBe('pattern_split.dds');
    expect(def.colors[0]).toBe('red');
    expect(def.colors[1]).toEqual({ rgb: [0, 0, 255] });
    expect(def.emblems[0].instances[0].position).toEqual([0.25, 0.5]);
  });

  it('composites pattern channels and emblems', () => {
    const textures = new Map<string, RgbaImage>([
      // left half red channel (colour1), right half green channel (colour2)
      ['pattern_split.dds', decodeDds(makeDds(16, 16, (x) => (x < 8 ? [255, 0, 0, 255] : [0, 255, 0, 255])))],
      // opaque square, red channel → emblem colour1
      ['ce_square.dds', decodeDds(makeDds(16, 16, () => [255, 0, 0, 255]))],
    ]);
    const named = { red: [200, 0, 0] as [number, number, number], yellow: [250, 200, 0] as [number, number, number] };
    const img = compositeCoa(def, named, textures)!;
    expect(px(img, 230, 20)).toEqual([0, 0, 255, 255]); // right half = colour2
    expect(px(img, 10, 10)).toEqual([200, 0, 0, 255]); // left half outside emblem = colour1
    expect(px(img, 64, 128)).toEqual([250, 200, 0, 255]); // emblem centre at (0.25, 0.5)
    expect(compositeCoa(def, named, new Map())).toBeNull(); // missing textures → caller falls back
  });
});

describe('save identity', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mega-id-'));
  it('reads EU4 map colour, CK3 arms + house seal and HOI4 ideology', () => {
    fs.writeFileSync(path.join(dir, 'a.eu4'), fx.EU4_GAMESTATE);
    expect(scanSaveSync(path.join(dir, 'a.eu4')).identity?.color).toEqual([26, 66, 111]);
    fs.writeFileSync(path.join(dir, 'a.ck3'), fx.ck3Compressed());
    const ck = scanSaveSync(path.join(dir, 'a.ck3')).identity!;
    expect(ck.coa?.pattern).toBe('pattern_vertical_split_01.dds');
    expect(ck.coa?.emblems[0].texture).toBe('ce_lion.dds');
    expect(ck.houseCoa?.emblems[0].texture).toBe('ce_crown.dds');
    expect(ck.houseName).toBe('Estridsen');
    fs.writeFileSync(path.join(dir, 'a.hoi4'), fx.HOI4_GAMESTATE);
    expect(scanSaveSync(path.join(dir, 'a.hoi4')).identity?.ideology).toBe('fascism');
  });
});

describe('game files', () => {
  function tree(files: Record<string, string | Uint8Array>): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mega-gf-'));
    for (const [rel, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), content);
    }
    return root;
  }
  const flag = makeTga(4, 4, () => [0, 80, 160, 255]);

  it('EU4: tag → country file colour, flags, mod override', () => {
    const install = tree({
      'common/country_tags/00_countries.txt': 'SWE = "countries/Sweden.txt"\nDAN = "countries/Denmark.txt"',
      'common/countries/Sweden.txt': 'graphical_culture = scandinaviangfx\ncolor = { 8 82 165 }',
      'gfx/flags/SWE.tga': flag,
    });
    const mod = tree({
      'common/country_tags/zz_converted.txt': 'Z01 = "countries/Converted.txt"',
      'common/countries/Converted.txt': 'color = { 200 30 30 }',
      'gfx/flags/Z01.tga': flag,
    });
    const gf = new GameFiles('eu4', [mod, install]);
    expect(gf.countryColor('SWE')).toEqual({ color: [8, 82, 165] });
    expect(gf.countryColor('Z01')).toEqual({ color: [200, 30, 30] });
    expect(gf.countryColor('XXX')).toBeNull();
    expect(gf.flag('Z01')?.width).toBe(4);
    expect(gf.flag('NOPE')).toBeNull();
  });

  it('HOI4: colors.txt and ideology flag variants', () => {
    const install = tree({
      'common/countries/colors.txt': 'GER = { color = rgb { 66 66 66 } color_ui = rgb { 120 120 120 } }',
      'gfx/flags/GER_fascism.tga': makeTga(2, 2, () => [200, 0, 0, 255]),
      'gfx/flags/GER.tga': flag,
    });
    const gf = new GameFiles('hoi4', [install]);
    expect(gf.countryColor('GER')).toEqual({ color: [66, 66, 66], color2: [120, 120, 120] });
    expect(gf.flag('GER', ['fascism'])?.width).toBe(2);
    expect(gf.flag('GER', ['communism'])?.width).toBe(4);
  });

  it('CK3: nested title colours, coat-of-arms definitions, named colours, textures', () => {
    const install = tree({
      'common/landed_titles/00_landed_titles.txt': `
        e_scandinavia = { color = { 100 100 160 }
          k_denmark = { color = hsv { 0 0.8 0.6 } color2 = { 255 255 255 }
            d_sjaelland = { color = { 1 2 3 } c_roskilde = { b_roskilde = { } } }
          }
        }`,
      'common/coat_of_arms/coat_of_arms/01_landed_titles.txt': `
        @mid = 0.5
        k_denmark = { pattern = "pattern_solid.dds" color1 = "gold_custom"
          colored_emblem = { texture = "ce_lion.dds" color1 = "red" instance = { position = { @mid @mid } } } }`,
      'common/named_colors/default_colors.txt': 'colors = { gold_custom = { 230 190 40 } }',
      'gfx/coat_of_arms/patterns/pattern_solid.dds': makeDds(4, 4, () => [255, 0, 0, 255]),
      'gfx/coat_of_arms/colored_emblems/ce_lion.dds': makeSolidDxt(0xf800, 'DXT5', 255),
    });
    const gf = new GameFiles('ck3', [install]);
    expect(gf.countryColor('k_denmark')?.color2).toEqual([255, 255, 255]);
    expect(gf.countryColor('d_sjaelland')).toEqual({ color: [1, 2, 3] });
    const coa = gf.coatOfArms('k_denmark')!;
    expect(coa.emblems[0].instances[0].position).toEqual([0.5, 0.5]);
    expect(gf.named().gold_custom).toEqual([230, 190, 40]);
    expect(gf.texture('pattern_solid.dds', 'pattern')?.width).toBe(4);
    expect(gf.texture('missing.dds', 'colored')).toBeNull();
  });

  it('Vic3: country definitions', () => {
    const install = tree({ 'common/country_definitions/00_countries.txt': 'SWE = { color = { 8 82 165 } country_type = recognized }' });
    expect(new GameFiles('vic3', [install]).countryColor('SWE')).toEqual({ color: [8, 82, 165] });
  });

  it('resolves mod entries to content directories', () => {
    const user = tree({
      'mod/ugc_1.mod': 'name="A"\npath="mod/a_dir"',
      'mod/a_dir/descriptor.mod': 'name="A"',
      'mod/Converted_SWE.mod': 'name="Converted"',
      'mod/Converted_SWE/common/x.txt': 'x=1',
    });
    const dirs = modDirectories(['mod/ugc_1.mod', 'mod/Converted_SWE.mod', 'mod/missing.mod'], user);
    expect(dirs).toEqual([path.join(user, 'mod/a_dir'), path.join(user, 'mod/Converted_SWE')]);
  });
});
