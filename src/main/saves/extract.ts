/**
 * Per-game stat extraction from plaintext saves. Every lookup is optional — save
 * layouts drift between game patches, so we take whatever is present and report
 * missing pieces as warnings instead of failing.
 */
import type { GameId } from '../../shared/games';
import type { CoaDefinition, Kpi, KpiKey, SaveIdentity, SaveStats } from '../../shared/types';
import { parseCoa } from '../heraldry/coa';
import { parseColorValue } from '../heraldry/colors';
import {
  countKey,
  findIndexed,
  findLastIndexed,
  get,
  getAll,
  getPath,
  indexBlock,
  indexChildren,
  isBlock,
  items,
  num,
  parseEntry,
  str,
  type CwBlock,
  type CwValue,
  type IndexedEntry,
} from './clausewitz';
import type { SaveContainer } from './container';

export type Extracted = Pick<
  SaveStats,
  'date' | 'countryName' | 'countryTag' | 'playerName' | 'gameVersion' | 'kpis' | 'extra' | 'warnings' | 'identity'
>;

const round = (n: number, d = 1) => {
  const f = 10 ** d;
  return Math.round(n * f) / f;
};

const fmtInt = (n: number) => Math.round(n).toLocaleString('en-US');

function emptyExtracted(): Extracted {
  return { kpis: {}, extra: [], warnings: [] };
}

function setKpi(out: Extracted, key: KpiKey, label: string, value: number | string | undefined, detail?: string) {
  if (value === undefined || value === '' || (typeof value === 'number' && !Number.isFinite(value))) return;
  const kpi: Kpi = { label, value: typeof value === 'number' ? round(value) : value };
  if (detail) kpi.detail = detail;
  out.kpis[key] = kpi;
}

function addExtra(out: Extracted, label: string, value: number | string | undefined) {
  if (value === undefined || value === '' || (typeof value === 'number' && !Number.isFinite(value))) return;
  out.extra.push({ label, value: typeof value === 'number' ? round(value, 2) : value });
}

/** Breadth-first search for the first numeric value under any of `keys`, up to `maxDepth`. */
export function numDeep(b: CwValue | undefined, keys: string[], maxDepth = 3): number | undefined {
  let frontier: CwBlock[] = isBlock(b) ? [b] : [];
  for (let d = 0; d <= maxDepth && frontier.length; d++) {
    const nextFrontier: CwBlock[] = [];
    for (const blk of frontier) {
      for (const k of keys) {
        const n = num(get(blk, k));
        if (n !== undefined) return n;
      }
      for (const e of blk.entries) if (isBlock(e.value)) nextFrontier.push(e.value);
    }
    frontier = nextFrontier;
  }
  return undefined;
}

function cleanDate(d: string | undefined): string | undefined {
  if (!d) return undefined;
  const m = /^(-?\d+)\.(\d+)\.(\d+)/.exec(d);
  return m ? `${m[1]}.${m[2]}.${m[3]}` : d;
}

interface Doc {
  text: string;
  top: IndexedEntry[];
}

function doc(text: string | undefined): Doc | null {
  if (!text) return null;
  return { text, top: indexBlock(text) };
}

function scalarOf(d: Doc | null, key: string): string | undefined {
  if (!d) return undefined;
  const e = findIndexed(d.top, key);
  return e && !e.isBlock ? e.scalar : undefined;
}

function blockOf(d: Doc | null, key: string): CwValue | undefined {
  if (!d) return undefined;
  const e = findIndexed(d.top, key);
  return e ? parseEntry(d.text, e) : undefined;
}

/** Look up one child of a big top-level block (e.g. countries → SWE) without parsing siblings. */
function childOf(d: Doc | null, path: string[], childKey: string): CwValue | undefined {
  if (!d) return undefined;
  let entries = d.top;
  let entry: IndexedEntry | undefined;
  for (const p of path) {
    entry = findIndexed(entries, p);
    if (!entry || !entry.isBlock) return undefined;
    entries = indexChildren(d.text, entry);
  }
  const child = findLastIndexed(entries, childKey);
  return child ? parseEntry(d.text, child) : undefined;
}

function versionString(v: CwValue | undefined): string | undefined {
  if (typeof v === 'string') return v;
  if (!isBlock(v)) return undefined;
  const parts = ['first', 'second', 'third', 'forth', 'fourth'].map((k) => str(get(v, k))).filter(Boolean);
  if (parts.length) return parts.join('.');
  return str(get(v, 'name'));
}

/** Coat of arms from a save block: meta_coat_of_arms, or the gamestate CoA database by id. */
function coaFrom(v: CwValue | undefined): CoaDefinition | undefined {
  try {
    return parseCoa(v) ?? undefined;
  } catch {
    return undefined;
  }
}

function identityOf(out: Extracted): SaveIdentity {
  if (!out.identity) out.identity = {};
  return out.identity;
}

// ---------------- EU4 ----------------

function extractEu4(c: SaveContainer): Extracted {
  const out = emptyExtracted();
  const game = doc(c.sections.gamestate);
  const meta = doc(c.sections.meta);
  const tag = scalarOf(game, 'player') ?? scalarOf(meta, 'player');
  out.date = cleanDate(scalarOf(meta, 'date') ?? scalarOf(game, 'date'));
  out.countryName = scalarOf(meta, 'displayed_country_name') ?? scalarOf(game, 'displayed_country_name');
  out.gameVersion = versionString(blockOf(meta, 'savegame_version') ?? blockOf(game, 'savegame_version'));
  if (!tag) {
    out.warnings.push('No player country found (observer save?)');
    return out;
  }
  out.countryTag = tag;
  const country = childOf(game, ['countries'], tag);
  if (!isBlock(country)) {
    out.warnings.push(`Country block for ${tag} not found`);
    return out;
  }
  const colors = get(country, 'colors');
  const mapColor = parseColorValue(get(colors, 'map_color')) ?? parseColorValue(get(colors, 'country_color'));
  if (mapColor) {
    identityOf(out).color = mapColor;
  }

  setKpi(out, 'prestige', 'Prestige', num(get(country, 'prestige')));

  const dev = num(get(country, 'development')) ?? num(get(country, 'raw_development'));
  const cities = num(get(country, 'num_of_cities'));
  setKpi(out, 'development', 'Development', dev, cities !== undefined ? `${fmtInt(cities)} provinces` : undefined);

  const armies = getAll(country, 'army');
  const regiments = armies.reduce<number>((s, a) => s + countKey(a, 'regiment'), 0);
  const manpower = num(get(country, 'manpower'));
  const maxManpower = num(get(country, 'max_manpower'));
  const navies = getAll(country, 'navy').reduce<number>((s, n) => s + countKey(n, 'ship'), 0);
  const milDetail = [
    manpower !== undefined ? `Manpower ${fmtInt(manpower * 1000)}${maxManpower ? ` / ${fmtInt(maxManpower * 1000)}` : ''}` : null,
    navies ? `${fmtInt(navies)} ships` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  if (armies.length) setKpi(out, 'military', 'Regiments', regiments, milDetail || undefined);
  else if (manpower !== undefined) setKpi(out, 'military', 'Manpower', fmtInt(manpower * 1000), milDetail);

  const treasury = num(get(country, 'treasury'));
  const income = num(get(country, 'estimated_monthly_income'));
  setKpi(out, 'economy', 'Treasury (ducats)', treasury, income !== undefined ? `${round(income, 2)} / month` : undefined);

  const tech = get(country, 'technology');
  const adm = num(get(tech, 'adm_tech'));
  const dip = num(get(tech, 'dip_tech'));
  const mil = num(get(tech, 'mil_tech'));
  if (adm !== undefined || dip !== undefined || mil !== undefined) {
    setKpi(out, 'tech', 'Tech (ADM / DIP / MIL)', `${adm ?? '–'} / ${dip ?? '–'} / ${mil ?? '–'}`);
  }

  addExtra(out, 'Stability', num(get(country, 'stability')));
  addExtra(out, 'Legitimacy', num(get(country, 'legitimacy')));
  addExtra(out, 'Army tradition', num(get(country, 'army_tradition')));
  addExtra(out, 'Navy tradition', num(get(country, 'navy_tradition')));
  addExtra(out, 'Inflation', num(get(country, 'inflation')));
  addExtra(out, 'Great power score', num(get(country, 'great_power_score')));
  const govRank = num(get(country, 'government_rank'));
  if (govRank !== undefined) addExtra(out, 'Rank', ['', 'Duchy', 'Kingdom', 'Empire'][govRank] || String(govRank));
  return out;
}

// ---------------- HOI4 ----------------

function extractHoi4(c: SaveContainer): Extracted {
  const out = emptyExtracted();
  const game = doc(c.sections.gamestate);
  const tag = scalarOf(game, 'player');
  out.date = cleanDate(scalarOf(game, 'date'));
  out.gameVersion = scalarOf(game, 'version');
  if (!tag) {
    out.warnings.push('No player country found');
    return out;
  }
  out.countryTag = tag;
  const country = childOf(game, ['countries'], tag);
  if (!isBlock(country)) {
    out.warnings.push(`Country block for ${tag} not found`);
    return out;
  }
  out.countryName = str(get(country, 'name')) ?? str(getPath(country, 'politics', 'name'));
  const ideology = str(getPath(country, 'politics', 'ruling_party')) ?? str(get(country, 'ruling_party'));
  if (ideology) identityOf(out).ideology = ideology.replace(/"/g, '');
  const hoiColor = parseColorValue(get(country, 'color'));
  if (hoiColor) identityOf(out).color = hoiColor;

  const pp = num(get(country, 'political_power'));
  setKpi(out, 'prestige', 'Political power', pp);

  // States owned + factories (walks the states block once, light per-state indexing)
  let states = 0;
  let civ = 0;
  let mil = 0;
  let dock = 0;
  const stateEntry = game ? findIndexed(game.top, 'states') : undefined;
  if (game && stateEntry?.isBlock) {
    for (const s of indexChildren(game.text, stateEntry)) {
      if (!s.isBlock) continue;
      const kids = indexChildren(game.text, s);
      const owner = kids.find((k) => k.key === 'owner')?.scalar;
      if (owner !== tag) continue;
      states++;
      const buildings = kids.find((k) => k.key === 'buildings');
      if (buildings?.isBlock) {
        const b = parseEntry(game.text, buildings);
        civ += numDeep(get(b, 'industrial_complex'), ['level'], 2) ?? 0;
        mil += numDeep(get(b, 'arms_factory'), ['level'], 2) ?? 0;
        dock += numDeep(get(b, 'dockyard'), ['level'], 2) ?? 0;
      }
    }
  }
  if (states) setKpi(out, 'development', 'States', states);
  if (civ || mil) setKpi(out, 'economy', 'Factories (civ / mil)', `${civ} / ${mil}`, dock ? `${dock} dockyards` : undefined);

  const units = get(country, 'units');
  const divisions = countKey(units, 'division');
  const manpower = numDeep(country, ['manpower_pool', 'manpower'], 1);
  if (divisions) setKpi(out, 'military', 'Divisions', divisions, manpower !== undefined ? `Manpower ${fmtInt(manpower)}` : undefined);
  else if (manpower !== undefined) setKpi(out, 'military', 'Manpower', fmtInt(manpower));

  const tech = get(country, 'technology');
  if (isBlock(tech)) {
    const researched = tech.entries.filter((e) => e.key && isBlock(e.value) && get(e.value, 'level') !== undefined).length;
    if (researched) setKpi(out, 'tech', 'Technologies', researched);
  }
  const stab = num(get(country, 'stability'));
  const ws = num(get(country, 'war_support'));
  addExtra(out, 'Stability', stab !== undefined ? `${round(stab * 100)}%` : undefined);
  addExtra(out, 'War support', ws !== undefined ? `${round(ws * 100)}%` : undefined);
  addExtra(out, 'Research slots', num(get(country, 'research_slot')));
  addExtra(out, 'Command power', num(get(country, 'command_power')));
  return out;
}

// ---------------- CK3 ----------------

const CK3_SKILLS = ['Diplomacy', 'Martial', 'Stewardship', 'Intrigue', 'Learning', 'Prowess'];

function extractCk3(c: SaveContainer): Extracted {
  const out = emptyExtracted();
  const game = doc(c.sections.gamestate);
  const metaDoc = doc(c.sections.meta);
  const meta = blockOf(metaDoc, 'meta_data') ?? blockOf(game, 'meta_data');

  out.playerName = str(get(meta, 'meta_player_name'));
  out.countryName = str(get(meta, 'meta_title_name'));
  out.date = cleanDate(str(get(meta, 'meta_date')) ?? scalarOf(game, 'date'));
  out.gameVersion = str(get(meta, 'version')) ?? scalarOf(game, 'version');
  const house = str(get(meta, 'meta_house_name'));
  if (house) {
    addExtra(out, 'House', house);
    identityOf(out).houseName = house;
  }
  const metaCoa = coaFrom(get(meta, 'meta_coat_of_arms') ?? get(meta, 'meta_title_coat_of_arms'));
  if (metaCoa) identityOf(out).coa = metaCoa;
  const houseCoa = coaFrom(get(meta, 'meta_house_coat_of_arms') ?? get(meta, 'meta_dynasty_coat_of_arms'));
  if (houseCoa) identityOf(out).houseCoa = houseCoa;

  const played = blockOf(game, 'played_character');
  const charId = str(get(played, 'character'));
  if (!charId) {
    out.warnings.push('Played character not found in gamestate');
    return out;
  }
  const ch = childOf(game, ['living'], charId);
  if (!isBlock(ch)) {
    out.warnings.push(`Character ${charId} not found among living characters`);
    return out;
  }
  const first = str(get(ch, 'first_name'));
  if (first && !out.playerName) out.playerName = first;

  const alive = get(ch, 'alive_data');
  const prestige = num(get(alive, 'prestige'));
  const prestigeLevel = num(get(get(alive, 'prestige'), 'level'), []);
  setKpi(out, 'prestige', 'Prestige', prestige, prestigeLevel !== undefined ? `Level ${prestigeLevel}` : undefined);

  const domain = items(getPath(ch, 'landed_data', 'domain'));
  if (domain.length) setKpi(out, 'development', 'Titles held', domain.length);

  const skills = items(get(ch, 'skill')).map(Number);
  if (skills.length >= 6) {
    setKpi(out, 'military', 'Martial skill', skills[1], `Prowess ${skills[5]}`);
    setKpi(out, 'tech', 'Learning skill', skills[4], `Stewardship ${skills[2]}`);
    skills.forEach((v, i) => addExtra(out, CK3_SKILLS[i], v));
  }
  setKpi(out, 'economy', 'Gold', num(get(alive, 'gold')));
  const piety = num(get(alive, 'piety'));
  addExtra(out, 'Piety', piety);

  // Primary title key (k_france, e_hre …) as the "tag"
  if (domain.length && game) {
    const title = childOf(game, ['landed_titles', 'landed_titles'], domain[0]);
    const key = str(get(title, 'key'));
    if (key) out.countryTag = key;
    if (!out.countryName) out.countryName = str(get(title, 'name'));
    const titleColor = parseColorValue(get(title, 'color'));
    if (titleColor) identityOf(out).color = titleColor;
    // arms stored in the save's CoA database (covers dynamic and custom titles)
    const coaId = str(get(title, 'coat_of_arms_id'));
    if (coaId && !out.identity?.coa) {
      const coa = coaFrom(childOf(game, ['coat_of_arms', 'coat_of_arms_manager_database'], coaId));
      if (coa) identityOf(out).coa = coa;
    }
  }
  return out;
}

// ---------------- Vic3 ----------------

function extractVic3(c: SaveContainer): Extracted {
  const out = emptyExtracted();
  const game = doc(c.sections.gamestate);
  const metaDoc = doc(c.sections.meta);
  const meta = blockOf(metaDoc, 'meta_data') ?? blockOf(game, 'meta_data');
  out.date = cleanDate(str(get(meta, 'game_date')) ?? scalarOf(game, 'date'));
  out.gameVersion = str(get(meta, 'version'));

  // Player country id lives in different places across patches.
  let countryId: string | undefined =
    scalarOf(game, 'player_country') ?? scalarOf(game, 'played_country') ?? str(get(meta, 'player_country'));
  if (!countryId) {
    const prev = blockOf(game, 'previous_played');
    const firstPlayed = isBlock(prev) ? prev.entries.find((e) => isBlock(e.value))?.value : undefined;
    countryId = str(get(firstPlayed, 'country')) ?? str(get(firstPlayed, 'idtype'));
  }
  const metaFlag = get(meta, 'flag');
  if (isBlock(metaFlag)) {
    const coa = coaFrom(metaFlag);
    if (coa) identityOf(out).coa = coa;
  }
  const metaTag = str(metaFlag) ?? str(get(meta, 'player_country_tag'));
  if (metaTag) out.countryTag = metaTag;
  out.countryName = str(get(meta, 'player_country_name')) ?? str(get(meta, 'name'));

  if (!countryId) {
    out.warnings.push('Player country not found');
    return out;
  }
  const country = childOf(game, ['country_manager', 'database'], countryId) ?? childOf(game, ['countries', 'database'], countryId);
  if (!isBlock(country)) {
    out.warnings.push(`Country ${countryId} not found`);
    return out;
  }
  out.countryTag = str(get(country, 'definition')) ?? out.countryTag;
  const v3Color = parseColorValue(get(country, 'map_color')) ?? parseColorValue(get(country, 'color'));
  if (v3Color) identityOf(out).color = v3Color;
  setKpi(out, 'prestige', 'Prestige', numDeep(country, ['prestige'], 1));
  setKpi(out, 'economy', 'GDP', numDeep(country, ['gdp'], 2));
  setKpi(out, 'development', 'Literacy', numDeep(country, ['literacy'], 2));
  setKpi(out, 'military', 'Army power', numDeep(country, ['army_power_projection', 'military_power'], 2));
  setKpi(out, 'tech', 'Innovation', numDeep(country, ['innovation'], 2));
  addExtra(out, 'Legitimacy', numDeep(country, ['legitimacy'], 1));
  return out;
}

const EXTRACTORS: Record<GameId, (c: SaveContainer) => Extracted> = {
  ck3: extractCk3,
  eu4: extractEu4,
  vic3: extractVic3,
  hoi4: extractHoi4,
};

export function extractStats(container: SaveContainer, game: GameId): Extracted {
  if (container.format !== 'text' || Object.keys(container.sections).length === 0) {
    const out = emptyExtracted();
    // Partially-text saves (e.g. plaintext meta + binary gamestate) still give us metadata.
    if (container.sections.meta) {
      try {
        Object.assign(out, EXTRACTORS[game]({ ...container, sections: { meta: container.sections.meta } }));
        out.warnings = [];
      } catch {
        /* ignore */
      }
    }
    return out;
  }
  try {
    return EXTRACTORS[game](container);
  } catch (e) {
    const out = emptyExtracted();
    out.warnings.push(`Parser error: ${(e as Error).message}`);
    return out;
  }
}
