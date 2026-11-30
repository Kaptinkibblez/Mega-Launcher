/**
 * Resolve a realm's visual identity — colour, flag, coat of arms, house seal — from the
 * save first and the game/mod files second. Results are cached; failures degrade to nulls
 * with human-readable notes rather than errors.
 */
import fs from 'node:fs';
import { GAMES, type GameId } from '../../shared/games';
import type { CoaDefinition, HeraldryInfo, HeraldryRequest, ResolvedCoa, RGB } from '../../shared/types';
import { expandHome } from '../commandLine';
import type { MegaDb } from '../db';
import { compositeCoa, resolveColors } from './coa';
import { toHex } from './colors';
import { GameFiles, modDirectories } from './gameFiles';
import { dominantColor, resize, toDataUrl, type RgbaImage } from './image';

const CACHE_LIMIT = 64;

export class HeraldryService {
  private cache = new Map<string, HeraldryInfo>();
  private files = new Map<string, GameFiles>();

  constructor(private db: MegaDb) {}

  clear() {
    this.cache.clear();
    this.files.clear();
  }

  private gameFiles(game: GameId, roots: string[]): GameFiles {
    const key = `${game}|${roots.join('|')}`;
    let gf = this.files.get(key);
    if (!gf) {
      gf = new GameFiles(game, roots);
      this.files.set(key, gf);
    }
    return gf;
  }

  resolve(req: HeraldryRequest): HeraldryInfo {
    const campaign = this.db.getCampaign(req.campaignId);
    const paths = this.db.getGamePaths(req.game);
    const install = paths.installPath ? expandHome(paths.installPath) : '';
    // CK3 and Victoria 3 keep their script/gfx content under <install>/game; EU4 and HOI4 at the root.
    const content = install && fs.existsSync(`${install}/game/common`) ? `${install}/game` : install;
    const roots = [
      ...modDirectories(campaign?.mods[req.game] ?? [], paths.userDir),
      ...(content && fs.existsSync(content) ? [content] : []),
    ];
    const key = JSON.stringify([req.game, req.tag, req.identity ?? null, roots]);
    const hit = this.cache.get(key);
    if (hit) return hit;

    const info = this.compute(req, this.gameFiles(req.game, roots), roots.length > 0);
    if (this.cache.size >= CACHE_LIMIT) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, info);
    return info;
  }

  private compute(req: HeraldryRequest, gf: GameFiles, haveFiles: boolean): HeraldryInfo {
    const { game } = req;
    const id = req.identity ?? {};
    const tag = game === 'ck3' ? req.tag.toLowerCase() : req.tag.toUpperCase();
    const notes: string[] = [];
    const info: HeraldryInfo = {
      color: null,
      color2: null,
      colorSource: null,
      flag: null,
      coa: null,
      houseCoa: null,
      houseName: id.houseName ?? null,
      notes,
    };
    if (!haveFiles) notes.push(`Set the ${GAMES[game].name} install path to load flags, arms and colours from game files.`);

    // colour
    if (id.color) {
      info.color = toHex(id.color);
      info.color2 = id.color2 ? toHex(id.color2) : null;
      info.colorSource = 'save';
    } else if (tag && haveFiles) {
      const c = gf.countryColor(tag);
      if (c?.color) {
        info.color = toHex(c.color);
        info.color2 = c.color2 ? toHex(c.color2) : null;
        info.colorSource = 'game files';
      }
    }

    // flags (EU4 / HOI4)
    if ((game === 'eu4' || game === 'hoi4') && tag && haveFiles) {
      const img = gf.flag(tag, id.ideology ? [id.ideology] : []);
      if (img) {
        info.flag = toDataUrl(resize(img, 256));
        if (!info.color) {
          const dom = dominantColor(img);
          if (dom) {
            info.color = toHex(dom);
            info.colorSource = 'flag';
          }
        }
      }
      else notes.push(`No flag found for ${tag} in gfx/flags.`);
    }

    // coats of arms (CK3 / Vic3)
    if (game === 'ck3' || game === 'vic3') {
      const def = id.coa ?? (tag && haveFiles ? gf.coatOfArms(tag) : null);
      if (def) info.coa = this.renderCoa(def, gf, haveFiles, notes);
      if (id.houseCoa) info.houseCoa = this.renderCoa(id.houseCoa, gf, haveFiles, notes);
      // a realm without a scripted colour takes its arms' main tincture
      if (!info.color && info.coa) {
        info.color = info.coa.colors[0];
        info.color2 = info.coa.colors[1] ?? null;
        info.colorSource = id.coa ? 'save' : 'game files';
      }
    }
    return info;
  }

  private renderCoa(def: CoaDefinition, gf: GameFiles, haveFiles: boolean, notes: string[]): ResolvedCoa {
    const named = haveFiles ? gf.named() : {};
    const colors = resolveColors(def.colors, named).map(toHex);
    const emblems = def.emblems.map((e) => ({
      kind: e.kind,
      texture: e.texture,
      colors: resolveColors(e.colors, named, [def.colors[0] ?? 'yellow', def.colors[1] ?? 'red', def.colors[2] ?? 'black']).map(
        (c: RGB) => toHex(c),
      ),
      instances: e.instances,
    }));
    let image: string | null = null;
    if (haveFiles) {
      const textures = new Map<string, RgbaImage>();
      const want: [string, 'pattern' | 'colored' | 'textured'][] = [
        ...(def.pattern ? [[def.pattern, 'pattern'] as [string, 'pattern']] : []),
        ...def.emblems.map((e) => [e.texture, e.kind] as [string, 'colored' | 'textured']),
      ];
      for (const [name, kind] of want) {
        const t = gf.texture(name, kind);
        if (t) textures.set(name, resize(t, 512));
      }
      const img = compositeCoa(def, named, textures);
      if (img) image = toDataUrl(img);
      else notes.push('Some coat-of-arms textures could not be read; showing a drawn approximation.');
    }
    return { pattern: def.pattern, colors, emblems, image };
  }
}
