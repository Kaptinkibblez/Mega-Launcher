/**
 * Realm-name typography: the country name in the command-center header is set in lettering
 * that fits the era and the realm's culture — blackletter for a medieval German duchy,
 * uncial for Gaelic kings, Fell types for Stuart England, Didone for a Victorian empire,
 * poster grotesques for the world wars. All fonts are bundled (offline, SIL OFL).
 */
import type { GameId } from './games';

export interface RealmFont {
  id: string;
  label: string;
  /** CSS font-family stack (first entry is the bundled face). */
  family: string;
  weight: number;
  letterSpacing?: string;
  textTransform?: 'uppercase' | 'none';
  /** Visual size correction: condensed faces can run larger, wide ones smaller. */
  scale: number;
  /** A word or two on why it fits, shown in the font picker. */
  note: string;
}

const SERIF_FALLBACK = `'Cinzel', 'EB Garamond', 'DejaVu Serif', Georgia, serif`;
const SANS_FALLBACK = `'Oswald', 'DejaVu Sans Condensed', 'Noto Sans', sans-serif`;

export const REALM_FONTS: Record<string, RealmFont> = {
  textura: {
    id: 'textura',
    label: 'Textura (blackletter)',
    family: `'UnifrakturMaguntia', ${SERIF_FALLBACK}`,
    weight: 400,
    scale: 1.0,
    note: 'High-medieval Gothic book hand',
  },
  fraktur: {
    id: 'fraktur',
    label: 'Fraktur',
    family: `'UnifrakturCook', ${SERIF_FALLBACK}`,
    weight: 700,
    scale: 1.0,
    note: 'German print from the 16th century onward',
  },
  uncial: {
    id: 'uncial',
    label: 'Insular uncial',
    family: `'Uncial Antiqua', ${SERIF_FALLBACK}`,
    weight: 400,
    scale: 0.92,
    note: 'Gaelic and early-medieval manuscripts',
  },
  romanCapitals: {
    id: 'romanCapitals',
    label: 'Roman capitals',
    family: `'Cinzel Decorative', ${SERIF_FALLBACK}`,
    weight: 700,
    scale: 0.86,
    note: 'Inscriptional Latin of Rome and Byzantium',
  },
  chancery: {
    id: 'chancery',
    label: 'Medieval chancery',
    family: `'MedievalSharp', ${SERIF_FALLBACK}`,
    weight: 400,
    scale: 0.95,
    note: 'Broad-nib hand of royal charters',
  },
  ruqaa: {
    id: 'ruqaa',
    label: 'Ruqʿah calligraphic',
    family: `'Aref Ruqaa', ${SERIF_FALLBACK}`,
    weight: 700,
    scale: 0.95,
    note: 'Islamic chancery calligraphy',
  },
  slavonic: {
    id: 'slavonic',
    label: 'Old Slavonic',
    family: `'Ruslan Display', ${SERIF_FALLBACK}`,
    weight: 400,
    scale: 0.95,
    note: 'Vyaz-inspired lettering of Rus',
  },
  fell: {
    id: 'fell',
    label: 'Fell types',
    family: `'IM Fell English', ${SERIF_FALLBACK}`,
    weight: 400,
    scale: 1.02,
    note: '17th-century English printing',
  },
  garamond: {
    id: 'garamond',
    label: 'Garamond',
    family: `'Cormorant Garamond', ${SERIF_FALLBACK}`,
    weight: 600,
    scale: 1.04,
    note: 'French Renaissance humanist roman',
  },
  didone: {
    id: 'didone',
    label: 'Didone',
    family: `'Playfair Display', ${SERIF_FALLBACK}`,
    weight: 700,
    scale: 0.96,
    note: 'High-contrast type of the 19th century',
  },
  fatFace: {
    id: 'fatFace',
    label: 'Fat face',
    family: `'Abril Fatface', ${SERIF_FALLBACK}`,
    weight: 400,
    scale: 0.94,
    note: 'Bold Victorian poster lettering',
  },
  frontier: {
    id: 'frontier',
    label: 'Frontier slab',
    family: `'Rye', ${SERIF_FALLBACK}`,
    weight: 400,
    scale: 0.82,
    note: 'Wood type of the American frontier',
  },
  poster: {
    id: 'poster',
    label: 'Poster grotesque',
    family: `'Bebas Neue', ${SANS_FALLBACK}`,
    weight: 400,
    letterSpacing: '0.04em',
    textTransform: 'uppercase',
    scale: 1.22,
    note: 'Mid-century propaganda posters',
  },
  constructivist: {
    id: 'constructivist',
    label: 'Constructivist',
    family: `'Russo One', ${SANS_FALLBACK}`,
    weight: 400,
    textTransform: 'uppercase',
    scale: 0.86,
    note: 'Soviet avant-garde',
  },
  stencil: {
    id: 'stencil',
    label: 'Military stencil',
    family: `'Saira Stencil One', ${SANS_FALLBACK}`,
    weight: 400,
    textTransform: 'uppercase',
    scale: 0.9,
    note: 'Crates, vehicles and field orders',
  },
  deco: {
    id: 'deco',
    label: 'Art deco',
    family: `'Poiret One', ${SANS_FALLBACK}`,
    weight: 400,
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
    scale: 0.96,
    note: 'Interwar Paris and Rome',
  },
  dispatch: {
    id: 'dispatch',
    label: 'Dispatch gothic',
    family: `'Oswald', ${SANS_FALLBACK}`,
    weight: 600,
    letterSpacing: '0.02em',
    textTransform: 'uppercase',
    scale: 1.08,
    note: 'Newsreel and wartime headlines',
  },
  classic: {
    id: 'classic',
    label: 'Launcher classic',
    family: `'Cinzel', 'Trajan Pro', 'EB Garamond', 'DejaVu Serif', Georgia, serif`,
    weight: 600,
    scale: 1,
    note: 'The default display face',
  },
};

export type Culture =
  | 'nordic'
  | 'germanic'
  | 'british'
  | 'gaelic'
  | 'french'
  | 'italian'
  | 'iberian'
  | 'latinAmerican'
  | 'slavic'
  | 'greek'
  | 'islamic'
  | 'asian'
  | 'american'
  | 'other';

/** Country tags shared (mostly) by EU4, Vic3 and HOI4. */
const TAG_CULTURE: Record<string, Culture> = {};
const tagGroup = (c: Culture, tags: string) => tags.split(/\s+/).forEach((t) => (TAG_CULTURE[t] = c));
tagGroup('nordic', 'SWE DAN NOR FIN ICE SCA KAL');
tagGroup('germanic', 'HAB AUS PRU BRA BAV SAX PAL HAN WUR GER HRE KOL MAI TRI SWI HES MEC OLD BRU ULM WES THU LUX HUN');
tagGroup('british', 'ENG GBR NED HOL CAN AST NZL SAF');
tagGroup('gaelic', 'IRE SCO WLS BRI');
tagGroup('french', 'FRA BUR PRO SAV BEL QUE ORL');
tagGroup('italian', 'VEN GEN MLO PAP NAP TUS SIC ITA SAR LOM PIE MAN MOD FER');
tagGroup('iberian', 'CAS ARA POR SPA NAV LEO GAL SPR');
tagGroup('latinAmerican', 'MEX BRZ ARG CHL PEU GCO COL CUB VNZ BOL PRG URU ECU CAM HAI LPL');
tagGroup('slavic', 'RUS MOS NOV POL PLC LIT UKR SOV BUL SER YUG CZE SLO CRO KIE RYA PSK TVE BOH SLV MNT');
tagGroup('greek', 'BYZ GRE');
tagGroup('islamic', 'TUR MAM PER TIM MOR TUN ALG EGY AFG OMA ADE HEJ GRA QAR AKK MUG IRQ SAU YEM ARB TRP DLH BAH');
tagGroup('asian', 'JAP JAPAN MCH MNG QNG CHI PRC KOR VIE DAI SIA BHA IND MAJ ODA RYU AYU KHM BUR MCK SIK');
tagGroup('american', 'USA CSA TEX');

/** Keywords in CK3 title keys and realm names. Checked in order; first hit wins. */
const KEYWORDS: [RegExp, Culture][] = [
  [/\brum\b|seljuk|abbasid|fatimid|ayyubid|caliph|arab|persia|iran|egypt|syria|andalus|maghreb|morocc|tunis|ifriqiya|hejaz|yemen|\boman\b|turk|ottoman|khwarazm|ghazn|afghan|mughal/i, 'islamic'],
  [/byzant|roman empire|greece|hellas|epirus|nicaea|trebizond|morea/i, 'greek'],
  [/denmark|danish|sweden|swedish|norway|norwegian|iceland|finland|kalmar|scandinavia|svea|dane|norse|gotland/i, 'nordic'],
  [/scotland|alba|ireland|eire|mumu|laigin|connacht|ulaid|wales|cymru|gwynedd|brittany|breizh|cornwall|isle of man/i, 'gaelic'],
  [/england|english|wessex|mercia|northumbria|anglia|britain|british|holland|dutch|netherland|flanders|frisia/i, 'british'],
  [/germany|german|bavaria|saxony|swabia|franconia|lotharingia|austria|habsburg|prussia|brandenburg|\bhre\b|holy roman|bohemia|thuringia|hungary|magyar|swiss|switzerland/i, 'germanic'],
  [/france|francia|french|aquitaine|burgundy|normandy|provence|toulouse|champagne|anjou|savoy|belgium|occitan/i, 'french'],
  [/italy|ital|sicily|venice|venetian|lombard|papal|papacy|tuscany|genoa|milan|naples|sardinia|piedmont|rome\b/i, 'italian'],
  [/castile|\bleon\b|aragon|navarr|portugal|hispania|asturias|galicia|spain|spanish|catalonia|iberia/i, 'iberian'],
  [/mexico|brazil|argentin|chile|peru|colombia|cuba|venezuela|bolivia|ecuador|paraguay|uruguay|la plata/i, 'latinAmerican'],
  [/rus\b|ruthenia|russia|kiev|novgorod|muscovy|moscow|vladimir|poland|polish|lithuania|serbia|croatia|bulgaria|ukraine|soviet|yugoslav|czech|slovak|slovenia|bosnia/i, 'slavic'],
  [/japan|china|chinese|korea|mongol|manchu|qing|ming|vietnam|dai viet|siam|ayutthaya|\bindia\b|bengal|rajput|tibet|khmer|burma|delhi/i, 'asian'],
  [/united states|america|confedera|texas/i, 'american'],
];

export function cultureOf(tag: string | null | undefined, name: string | null | undefined): Culture {
  const t = (tag ?? '').trim();
  if (t && !/^[ekdcb]_/i.test(t)) {
    const hit = TAG_CULTURE[t.toUpperCase()];
    if (hit) return hit;
  }
  // CK3 title keys (k_denmark) and names ("Kingdom of Denmark") use keywords
  const text = `${t.replace(/^[ekdcb]_/i, '').replace(/_/g, ' ')} ${name ?? ''}`;
  for (const [re, culture] of KEYWORDS) if (re.test(text)) return culture;
  return 'other';
}

/** Era × culture → lettering. Missing cultures use the era's default. */
const TABLE: Record<GameId, Partial<Record<Culture, string>> & { default: string }> = {
  ck3: {
    default: 'chancery',
    nordic: 'textura',
    germanic: 'textura',
    british: 'textura',
    gaelic: 'uncial',
    french: 'chancery',
    italian: 'romanCapitals',
    iberian: 'chancery',
    greek: 'romanCapitals',
    slavic: 'slavonic',
    islamic: 'ruqaa',
  },
  eu4: {
    default: 'garamond',
    nordic: 'fraktur',
    germanic: 'fraktur',
    british: 'fell',
    gaelic: 'fell',
    french: 'garamond',
    italian: 'garamond',
    iberian: 'garamond',
    latinAmerican: 'garamond',
    greek: 'romanCapitals',
    slavic: 'slavonic',
    islamic: 'ruqaa',
    american: 'fell',
  },
  vic3: {
    default: 'didone',
    nordic: 'didone',
    germanic: 'fraktur',
    british: 'didone',
    gaelic: 'didone',
    french: 'didone',
    italian: 'fatFace',
    iberian: 'fatFace',
    latinAmerican: 'fatFace',
    slavic: 'slavonic',
    islamic: 'ruqaa',
    american: 'frontier',
  },
  hoi4: {
    default: 'poster',
    nordic: 'dispatch',
    germanic: 'stencil',
    british: 'dispatch',
    gaelic: 'dispatch',
    french: 'deco',
    italian: 'deco',
    iberian: 'deco',
    latinAmerican: 'deco',
    slavic: 'constructivist',
    asian: 'stencil',
    american: 'poster',
  },
};

export interface FontChoice {
  font: RealmFont;
  culture: Culture;
  automatic: boolean;
}

/** Pick the realm-name font; `override` is a REALM_FONTS id chosen by the user (or null for automatic). */
export function pickRealmFont(game: GameId, tag: string | null | undefined, name: string | null | undefined, override?: string | null): FontChoice {
  const culture = cultureOf(tag, name);
  if (override && REALM_FONTS[override]) return { font: REALM_FONTS[override], culture, automatic: false };
  const row = TABLE[game];
  return { font: REALM_FONTS[row[culture] ?? row.default] ?? REALM_FONTS.classic, culture, automatic: true };
}

export const CULTURE_LABEL: Record<Culture, string> = {
  nordic: 'Nordic',
  germanic: 'Germanic',
  british: 'British & Low Countries',
  gaelic: 'Gaelic & Celtic',
  french: 'French',
  italian: 'Italian',
  iberian: 'Iberian',
  latinAmerican: 'Latin American',
  slavic: 'Slavic',
  greek: 'Greek & Byzantine',
  islamic: 'Islamic world',
  asian: 'Asian',
  american: 'American',
  other: 'Other',
};
