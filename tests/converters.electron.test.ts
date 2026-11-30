import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { ConversionManager, conversionPreflight } from '../src/main/converter';
import { readFronterOptions, findConfigurationDir, safeOutputName, toWinePath } from '../src/main/converters/fronter';
import { ConverterStore, gamesFromName, inspectConverter } from '../src/main/converters/store';
import { MegaDb } from '../src/main/db';
import type { ConverterFinishedEvent } from '../src/shared/types';
import * as fx from './fixtures/make';

const tmp = (p = 'mega-conv-') => fs.mkdtempSync(path.join(os.tmpdir(), p));

const FRONTER_CONFIG = `name = EU4ToVic3
converterFolder = EU4ToVic3
backendExePath = EU4ToVic3Converter
displayName = EU4TOVIC3DISPLAYNAME
sourceGame = EU4GAME
targetGame = VIC3GAME
copyToTargetGameModDirectory = true
`;

const FRONTER_OPTIONS = `requiredFolder = {
	name = EU4directory
	displayName = EU4FOLDER
	mandatory = true
	searchPathType = storeFolder
	steamGameID = 236850
}
requiredFolder = {
	name = EU4DocDirectory
	displayName = EU4DOCFOLDER
	mandatory = true
	searchPathType = windowsUsersFolder
	searchPath = "Paradox Interactive\\Europa Universalis IV"
}
requiredFolder = {
	name = Vic3directory
	displayName = VIC3FOLDER
	mandatory = true
	searchPathType = storeFolder
	steamGameID = 529340
}
requiredFolder = {
	name = targetGameModPath
	displayName = VIC3MODFOLDER
	mandatory = true
	searchPathType = windowsUsersFolder
	searchPath = "Paradox Interactive\\Victoria 3\\mod"
}
requiredFile = {
	name = SaveGame
	displayName = EU4SAVE
	mandatory = true
	outputtable = true
	searchPathType = windowsUsersFolder
	allowedExtension = "*.eu4"
}
option = {
	name = output_name
	displayName = MODNAME
	textSelector = { value = "" editable = true }
}
option = {
	name = euro_centrism
	displayName = EUROCENTRISM
	radioSelector = {
		radioOption = { name = vanilla displayName = VANILLA default = true }
		radioOption = { name = eurocentric displayName = EUROCENTRIC }
	}
}
`;

/** A stand-in backend: reads configuration.txt and writes output/<name> + <name>.mod like the real ones. */
const BACKEND = `#!/bin/sh
echo "[INFO] Fake EU4ToVic3 backend"
name=$(sed -n 's/^output_name = "\\(.*\\)"$/\\1/p' configuration.txt)
save=$(sed -n 's/^SaveGame = "\\(.*\\)"$/\\1/p' configuration.txt)
echo "[INFO] save: $save"
mkdir -p "output/$name/common"
echo "converted" > "output/$name/common/marker.txt"
printf 'name = "%s"\\npath = "mod/%s"\\n' "$name" "$name" > "output/$name.mod"
echo "[INFO] * Conversion complete *"
`;

function releaseZip(exeName: string): Uint8Array {
  return zipSync({
    'EU4ToVic3-0.9Iasi/Configuration/fronter-configuration.txt': strToU8(FRONTER_CONFIG),
    'EU4ToVic3-0.9Iasi/Configuration/fronter-options.txt': strToU8(FRONTER_OPTIONS),
    'EU4ToVic3-0.9Iasi/Configuration/converter_l_english.yml': strToU8('l_english:\n EU4FOLDER: "EU4 install directory"\n EU4SAVE: "EU4 save game"\n'),
    [`EU4ToVic3-0.9Iasi/EU4ToVic3/${exeName}`]: strToU8(BACKEND),
    'EU4ToVic3-0.9Iasi/EU4ToVic3/configurables/version.txt': strToU8('version = "0.9"\nname = "Iasi"\n'),
    'EU4ToVic3-0.9Iasi/ConverterFrontend.exe': strToU8('MZ not really'),
  });
}

function setup() {
  const dir = tmp();
  const home = path.join(dir, 'home');
  const eu4User = path.join(home, 'Paradox Interactive/Europa Universalis IV');
  const vic3User = path.join(home, 'Paradox Interactive/Victoria 3');
  const eu4Install = path.join(dir, 'steam/Europa Universalis IV');
  const vic3Install = path.join(dir, 'steam/Victoria 3');
  for (const d of [eu4User, vic3User, eu4Install, vic3Install]) fs.mkdirSync(d, { recursive: true });
  const save = path.join(eu4User, 'Sweden 1821.eu4');
  fs.writeFileSync(save, fx.EU4_GAMESTATE);

  const db = new MegaDb(':memory:');
  db.saveGamePaths({ ...db.getGamePaths('eu4'), installPath: eu4Install, userDir: eu4User });
  db.saveGamePaths({ ...db.getGamePaths('vic3'), installPath: vic3Install, userDir: vic3User });
  const campaign = db.createCampaign({ name: 'Nordic Ascendancy', startingGame: 'eu4', countryName: 'Sweden', countryTag: 'SWE', currentSavePath: save });
  const store = new ConverterStore({ db, storeDir: path.join(dir, 'store'), bundledDir: path.join(dir, 'bundled') });
  return { dir, db, campaign, store, vic3User, save };
}

async function convert(db: MegaDb, store: ConverterStore, campaignId: number) {
  let done!: (e: ConverterFinishedEvent) => void;
  const fin = new Promise<ConverterFinishedEvent>((r) => (done = r));
  const out: string[] = [];
  const mgr = new ConversionManager({ db, store, emitOutput: (e) => out.push(e.text), emitFinished: done });
  mgr.start(campaignId, {});
  return { result: await fin, log: out.join('') };
}

describe('fronter parsing', () => {
  it('reads required folders/files/options with Windows search paths and localisation', () => {
    const dir = tmp();
    fs.mkdirSync(path.join(dir, 'x/Configuration'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'x/Configuration/fronter-options.txt'), FRONTER_OPTIONS);
    fs.writeFileSync(path.join(dir, 'x/Configuration/en_l_english.yml'), 'l_english:\n EU4FOLDER: "EU4 install directory"\n');
    const conf = findConfigurationDir(dir)!;
    const defs = readFronterOptions(conf);
    expect(defs.map((d) => d.key)).toEqual(['EU4directory', 'EU4DocDirectory', 'Vic3directory', 'targetGameModPath', 'SaveGame', 'output_name', 'euro_centrism']);
    expect(defs[0].label).toBe('EU4 install directory');
    expect(defs[3].searchPath).toBe('Paradox Interactive/Victoria 3/mod');
    expect(defs[6].defaultValue).toBe('vanilla');
    expect(defs[6].choices).toEqual(['vanilla', 'eurocentric']);
  });

  it('helpers', () => {
    expect(gamesFromName('EU4ToVic3-0.9Iasi-win-x64.zip')).toEqual(['eu4', 'vic3']);
    expect(gamesFromName('Vic3ToHoI4-1.0-win-x64')).toEqual(['vic3', 'hoi4']);
    expect(gamesFromName('CK3ToVic3')).toBeNull(); // not a step in our chain
    expect(toWinePath('/home/me/a b/x.eu4')).toBe('Z:\\home\\me\\a b\\x.eu4');
    expect(safeOutputName('Nordiska Väldet: 1821!')).toBe('Nordiska_Valdet_1821');
  });
});

describe('converter store', () => {
  it('imports a release zip, fixes exec bits, and runs it natively end-to-end', async () => {
    const { dir, db, campaign, store, vic3User } = setup();
    const zip = path.join(dir, 'EU4ToVic3-0.9Iasi-win-x64.zip');
    fs.writeFileSync(zip, releaseZip('EU4ToVic3Converter'));

    const c = await store.install(zip, 'imported');
    expect([c.fromGame, c.toGame, c.name, c.version]).toEqual(['eu4', 'vic3', 'EU4ToVic3', '0.9 Iasi']);
    expect(fs.statSync(c.exe).mode & 0o100).toBeTruthy(); // zip lost +x, store restored it
    expect(c.dir.startsWith(store.dir)).toBe(true);
    expect(db.getGamePaths('eu4').converterId).toBe(c.id); // auto-selected
    expect(fs.readdirSync(store.dir).filter((n) => n.startsWith('.incoming'))).toEqual([]);

    const pre = conversionPreflight(db, campaign.id, store);
    expect(pre.canRun).toBe(true);
    expect(pre.managedName).toBe('EU4ToVic3 0.9 Iasi');
    expect(pre.configPreview).toContain('output_name = "Nordic_Ascendancy_Vic3"');
    expect(pre.configPreview).toContain(`targetGameModPath = "${path.join(vic3User, 'mod')}"`);
    expect(pre.configPreview).toContain('euro_centrism = "vanilla"');

    const { result, log } = await convert(db, store, campaign.id);
    expect(result.error).toBeNull();
    expect(result.success).toBe(true);
    expect(log).toContain('Fake EU4ToVic3 backend');
    expect(log).toContain('Sweden 1821.eu4');
    const modFile = path.join(vic3User, 'mod/Nordic_Ascendancy_Vic3.mod');
    expect(fs.readFileSync(modFile, 'utf8')).toContain('path = "mod/Nordic_Ascendancy_Vic3"');
    expect(fs.existsSync(path.join(vic3User, 'mod/Nordic_Ascendancy_Vic3/common/marker.txt'))).toBe(true);
    const after = db.requireCampaign(campaign.id);
    expect(after.currentGame).toBe('vic3');
    expect(after.mods.vic3).toEqual(['mod/Nordic_Ascendancy_Vic3.mod']);
  });

  it('runs Windows builds through wine with Z:\\ paths, and honours overrides', async () => {
    const { dir, db, campaign, store, save } = setup();
    const zip = path.join(dir, 'EU4ToVic3-0.9Iasi-win-x64.zip');
    fs.writeFileSync(zip, releaseZip('EU4ToVic3Converter.exe'));
    // stand-in wine: runs the "exe" (a shell script) and records the environment
    const wine = path.join(dir, 'fakewine');
    fs.writeFileSync(wine, '#!/bin/sh\necho "WINEPREFIX=$WINEPREFIX"\nexec sh "$1"\n', { mode: 0o755 });
    db.setSetting('wine_path', wine);

    const c = await store.install(zip, 'imported');
    db.setConverterOverrides(c.id, { euro_centrism: 'eurocentric', output_name: 'Kalmar' });
    const pre = conversionPreflight(db, campaign.id, store);
    expect(pre.canRun).toBe(true);
    expect(pre.command).toContain('fakewine');
    expect(pre.configPreview).toContain(`SaveGame = "${toWinePath(save).replace(/\\/g, '\\\\')}"`);
    expect(pre.configPreview).toContain('euro_centrism = "eurocentric"');

    const { result, log } = await convert(db, store, campaign.id);
    expect(result.success).toBe(true);
    expect(log).toContain(`WINEPREFIX=${path.join(store.dir, '.wineprefix')}`);
    expect(db.requireCampaign(campaign.id).mods.vic3).toEqual(['mod/Kalmar.mod']);
  });

  it('prepares the private Wine prefix once and stops warning about it', async () => {
    const { dir, db, campaign, store } = setup();
    const zip = path.join(dir, 'EU4ToVic3-0.9Iasi-win-x64.zip');
    fs.writeFileSync(zip, releaseZip('EU4ToVic3Converter.exe'));
    const wine = path.join(dir, 'fakewine');
    fs.writeFileSync(
      wine,
      '#!/bin/sh\nif [ "$1" = wineboot ]; then echo "overrides=$WINEDLLOVERRIDES"; mkdir -p "$WINEPREFIX"; touch "$WINEPREFIX/system.reg"; exit 0; fi\nexec sh "$1"\n',
      { mode: 0o755 },
    );
    db.setSetting('wine_path', wine);
    await store.install(zip, 'imported');
    expect(store.wineReady()).toBe(false);
    expect(conversionPreflight(db, campaign.id, store).checks.some((c) => /not prepared/.test(c.label))).toBe(true);
    const stages: string[] = [];
    const r = await store.prepareWine((p) => stages.push(p.stage));
    expect(r.ok).toBe(true);
    expect(r.log).toContain('overrides=mscoree,mshtml=;winemenubuilder.exe=d'); // no Mono/Gecko pop-ups
    expect(stages[0]).toMatch(/Initialising/);
    expect(store.wineReady()).toBe(true);
    expect(conversionPreflight(db, campaign.id, store).checks.some((c) => /not prepared/.test(c.label))).toBe(false);
  });

  it('blocks Windows builds when no wine is available', async () => {
    const { dir, db, campaign, store } = setup();
    const zip = path.join(dir, 'EU4ToVic3-win-x64.zip');
    fs.writeFileSync(zip, releaseZip('EU4ToVic3Converter.exe'));
    db.setSetting('wine_path', path.join(dir, 'no-such-wine'));
    await store.install(zip, 'imported');
    const pre = conversionPreflight(db, campaign.id, store);
    expect(pre.canRun).toBe(false);
    expect(pre.checks.find((k) => !k.ok)?.detail).toMatch(/pacman -S wine/);
  });

  it('fails cleanly when the backend writes no output, leaving the campaign alone', async () => {
    const { dir, db, campaign, store } = setup();
    const folder = path.join(dir, 'EU4ToVic3');
    fs.mkdirSync(path.join(folder, 'EU4ToVic3'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'EU4ToVic3/EU4ToVic3Converter'), '#!/bin/sh\necho nothing to see\n', { mode: 0o755 });
    const c = await store.install(folder, 'imported');
    const pre = conversionPreflight(db, campaign.id, store);
    expect(pre.configPreview).toContain('EU4directory'); // fallback keys without fronter-options
    const { result } = await convert(db, store, campaign.id);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/wrote no output/);
    expect(db.requireCampaign(campaign.id).currentGame).toBe('eu4');
    store.remove(c.id);
    expect(fs.existsSync(c.dir)).toBe(false);
    expect(db.getGamePaths('eu4').converterId).toBeNull();
  });

  it('rejects archives that are not converters and lists bundled ones', async () => {
    const { dir, store, db } = setup();
    const junk = path.join(dir, 'source-code.zip');
    fs.writeFileSync(junk, zipSync({ 'README.md': strToU8('hi') }));
    await expect(store.install(junk, 'imported')).rejects.toThrow(/No converter backend found/);
    fs.mkdirSync(path.join(dir, 'bundled'));
    fs.writeFileSync(path.join(dir, 'bundled/CK3ToEU4-0.17Quanzhen-win-x64.zip'), releaseZip('X').subarray(0, 10));
    expect(store.listBundled().map((b) => [b.name, b.fromGame, b.toGame])).toEqual([['CK3ToEU4-0.17Quanzhen-win-x64.zip', 'ck3', 'eu4']]);
    expect(db.listConverters()).toHaveLength(0);
  });

  it('downloads the latest release asset (win-x64 zip) from a GitHub-like API', async () => {
    const { db, store: _unused, dir } = setup();
    const zipBytes = Buffer.from(releaseZip('EU4ToVic3Converter'));
    const server = http.createServer((req, res) => {
      if (req.url === '/repos/ParadoxGameConverters/EU4ToVic3/releases/latest') {
        const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            tag_name: '0.9I',
            assets: [
              { name: 'EU4ToVic3-0.9Iasi-win-x64.exe', browser_download_url: `${base}/dl/x.exe`, size: 1 },
              { name: 'EU4ToVic3-0.9Iasi-win-x64.zip', browser_download_url: `${base}/dl/EU4ToVic3-0.9Iasi-win-x64.zip`, size: zipBytes.length },
            ],
          }),
        );
      } else if (req.url === '/dl/EU4ToVic3-0.9Iasi-win-x64.zip') {
        res.setHeader('content-length', String(zipBytes.length));
        res.end(zipBytes);
      } else {
        res.statusCode = 404;
        res.end();
      }
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    try {
      const api = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      const store = new ConverterStore({ db, storeDir: path.join(dir, 'store2'), bundledDir: null, githubApi: api });
      const stages: string[] = [];
      const c = await store.downloadLatest('eu4', (p) => stages.push(p.stage));
      expect(c.source).toBe('downloaded');
      expect(c.origin).toMatch(/win-x64\.zip$/);
      expect(stages.some((s) => s.startsWith('Downloading'))).toBe(true);
      await expect(store.downloadLatest('hoi4')).rejects.toThrow(/No community converter/);
    } finally {
      server.close();
    }
  });

  it('managed conversions read the archived copy of the final save', async () => {
    const { dir, db, campaign, store, save } = setup();
    const zip = path.join(dir, 'EU4ToVic3-0.9Iasi-win-x64.zip');
    fs.writeFileSync(zip, releaseZip('EU4ToVic3Converter'));
    await store.install(zip, 'imported');
    let done!: (e: ConverterFinishedEvent) => void;
    const fin = new Promise<ConverterFinishedEvent>((r) => (done = r));
    const out: string[] = [];
    new ConversionManager({ db, store, archiveRoot: path.join(dir, 'archive'), emitOutput: (e) => out.push(e.text), emitFinished: done }).start(campaign.id, {});
    expect((await fin).success).toBe(true);
    const [arch] = db.listArchivedSaves(campaign.id);
    expect(arch.originalPath).toBe(save);
    expect(out.join('')).toContain(`[INFO] save: ${arch.archivedPath}`);
    expect(fs.readFileSync(path.join(store.backendDir(db.listConverters()[0]), 'configuration.txt'), 'utf8')).toContain(arch.archivedPath);
  });

  it('never offers a save from another game to a converter', async () => {
    const { dir, db, campaign, store } = setup(); // campaign is in EU4
    const folder = path.join(dir, 'CK3ToEU4');
    fs.mkdirSync(path.join(folder, 'CK3ToEU4'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'CK3ToEU4/CK3ToEU4Converter'), '#!/bin/sh\n', { mode: 0o755 });
    const c = await store.install(folder, 'imported');
    const { converterDetails } = await import('../src/main/converters/managed');
    const d = converterDetails(db, store, c.id, db.requireCampaign(campaign.id));
    expect(d.fields.find((f) => f.key === 'SaveGame')).toMatchObject({ value: '', source: 'missing' });
  });

  it('inspects layouts without fronter files', () => {
    const dir = tmp();
    fs.mkdirSync(path.join(dir, 'Vic3ToHoI4/bin'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'Vic3ToHoI4/bin/Vic3ToHoI4Converter.exe'), 'MZ');
    const i = inspectConverter(path.join(dir, 'Vic3ToHoI4'), 'Vic3ToHoI4-1.0-win-x64.zip');
    expect([i.fromGame, i.toGame, i.windows, i.version]).toEqual(['vic3', 'hoi4', true, '1.0']);
  });
});
