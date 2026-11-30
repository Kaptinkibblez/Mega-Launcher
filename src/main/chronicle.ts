/**
 * "Chronicle" export: a single, self-contained HTML page telling the mega-campaign's story,
 * one chapter per era — arms or flag, the realm name in that era's lettering and colours,
 * in-game span, how the realm changed, and time played. Fonts and images are embedded, there
 * are no scripts, and a strict CSP keeps it inert, so it can be shared or archived as is.
 */
import fs from 'node:fs';
import path from 'node:path';
import { GAMES } from '../shared/games';
import { pickRealmFont, REALM_FONTS } from '../shared/realmFonts';
import type { HeraldryInfo, KpiKey, SaveStats } from '../shared/types';
import type { MegaDb } from './db';
import type { HeraldryService } from './heraldry';

/** Font id → bundled file (fontsource naming). */
const FONT_FILES: Record<string, string> = {
  textura: 'unifrakturmaguntia-latin-400',
  fraktur: 'unifrakturcook-latin-700',
  uncial: 'uncial-antiqua-latin-400',
  romanCapitals: 'cinzel-decorative-latin-700',
  chancery: 'medievalsharp-latin-400',
  ruqaa: 'aref-ruqaa-latin-700',
  slavonic: 'ruslan-display-latin-400',
  fell: 'im-fell-english-latin-400',
  garamond: 'cormorant-garamond-latin-600',
  didone: 'playfair-display-latin-700',
  fatFace: 'abril-fatface-latin-400',
  frontier: 'rye-latin-400',
  poster: 'bebas-neue-latin-400',
  constructivist: 'russo-one-latin-400',
  stencil: 'saira-stencil-one-latin-400',
  deco: 'poiret-one-latin-400',
  dispatch: 'oswald-latin-600',
};

const PKG: Record<string, string> = {
  textura: 'unifrakturmaguntia',
  fraktur: 'unifrakturcook',
  uncial: 'uncial-antiqua',
  romanCapitals: 'cinzel-decorative',
  chancery: 'medievalsharp',
  ruqaa: 'aref-ruqaa',
  slavonic: 'ruslan-display',
  fell: 'im-fell-english',
  garamond: 'cormorant-garamond',
  didone: 'playfair-display',
  fatFace: 'abril-fatface',
  frontier: 'rye',
  poster: 'bebas-neue',
  constructivist: 'russo-one',
  stencil: 'saira-stencil-one',
  deco: 'poiret-one',
  dispatch: 'oswald',
};

/** Find a font file: the built renderer's assets (packaged app) or node_modules (dev). */
export function findFontFile(fontId: string, appRoot: string): string | null {
  const stem = FONT_FILES[fontId];
  if (!stem) return null;
  const assets = path.join(appRoot, 'dist/renderer/assets');
  try {
    const hit = fs.readdirSync(assets).find((f) => f.startsWith(`${stem}-normal`) && f.endsWith('.woff2'));
    if (hit) return path.join(assets, hit);
  } catch {
    /* not built */
  }
  const dev = path.join(appRoot, 'node_modules/@fontsource', PKG[fontId], 'files', `${stem}-normal.woff2`);
  return fs.existsSync(dev) ? dev : null;
}

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const year = (d: string | null | undefined) => {
  const m = /^(-?\d+)\./.exec(d ?? '');
  return m ? Number(m[1]) : null;
};

const fmt = (v: number | string) =>
  typeof v === 'string' ? v : Math.abs(v) >= 10000 ? `${(v / 1000).toFixed(1)}k` : v.toLocaleString('en-US', { maximumFractionDigits: 1 });

const hours = (s: number) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} minutes` : `${(s / 3600).toFixed(s >= 36000 ? 0 : 1)} hours`);

const KPIS: KpiKey[] = ['prestige', 'development', 'military', 'economy', 'tech'];

function statRows(first: SaveStats | null, last: SaveStats | null): string {
  if (!last) return '';
  const rows = KPIS.flatMap((k) => {
    const b = last.kpis[k];
    if (!b) return [];
    const a = first?.kpis[k];
    const same = a && a.label === b.label && first !== last;
    const d = same && typeof a.value === 'number' && typeof b.value === 'number' ? b.value - a.value : null;
    return [
      `<tr><th>${esc(b.label)}</th><td>${same ? esc(fmt(a.value)) : ''}</td><td class="arrow">${same ? '→' : ''}</td><td class="to">${esc(fmt(b.value))}</td><td class="${
        d === null || d === 0 ? '' : d > 0 ? 'up' : 'down'
      }">${d === null || d === 0 ? '' : `${d > 0 ? '+' : ''}${esc(fmt(Math.round(d * 10) / 10))}`}</td></tr>`,
    ];
  });
  return rows.length ? `<table class="stats">${rows.join('')}</table>` : '';
}

function crest(h: HeraldryInfo | null, letter: string, color: string): string {
  const img = h?.coa?.image ?? h?.flag;
  if (img) return `<img class="${h?.coa?.image ? 'shield' : 'flag'}" src="${img}" alt="">`;
  return `<div class="monogram" style="background:${esc(color)}">${esc(letter)}</div>`;
}

export interface ChronicleDeps {
  db: MegaDb;
  heraldry: HeraldryService;
  appRoot: string;
}

export function buildChronicle(campaignId: number, deps: ChronicleDeps): string {
  const { db, heraldry, appRoot } = deps;
  const c = db.requireCampaign(campaignId);
  const timeline = db.listTimeline(campaignId);
  const summary = db.campaignSummary(campaignId);
  const latest = db.latestSnapshot(campaignId, c.currentGame);

  const usedFonts = new Set<string>();
  let carried: string | null = null; // a realm keeps its colours until a new era supplies its own
  const chapters = timeline.map((t, i) => {
    const recap = summary.eras.find((e) => e.timelineId === t.id);
    const done = t.status === 'completed';
    const identity = (done ? t.finalStats?.identity : latest?.stats.identity) ?? null;
    let h: HeraldryInfo | null = null;
    try {
      h = heraldry.resolve({ campaignId, game: t.game, tag: t.countryTag, identity });
    } catch {
      h = null;
    }
    const color = h?.color ?? carried ?? '#d4a53c';
    carried = color;
    const font = pickRealmFont(t.game, t.countryTag, t.countryName, i === timeline.length - 1 ? c.titleFont : null).font;
    usedFonts.add(font.id);
    const y0 = year(recap?.firstDate);
    const y1 = year(done ? (t.finalStats?.date ?? recap?.lastDate) : recap?.lastDate);
    const g = GAMES[t.game];
    const meta = [
      y0 !== null && y1 !== null ? `${y0} – ${y1}` : g.years,
      recap && recap.seconds >= 60 ? hours(recap.seconds) : null,
      recap && recap.scans ? `${recap.scans} saves` : null,
      done ? null : 'in progress',
    ].filter(Boolean);
    const last = done ? (t.finalStats ?? recap?.last ?? null) : (recap?.last ?? null);
    return `
<section class="era" style="--realm:${esc(color)}">
  <div class="era-head">
    <div class="crest">${crest(h, (t.countryName || '?').slice(0, 1), color)}</div>
    <div>
      <div class="kicker">Chapter ${i + 1} · ${esc(g.era)} · ${esc(g.name)}</div>
      <h2 style="font-family:${esc(font.family)};font-weight:${font.weight};${font.letterSpacing ? `letter-spacing:${font.letterSpacing};` : ''}${
        font.textTransform ? `text-transform:${font.textTransform};` : ''
      }font-size:${Math.round(46 * font.scale)}px">${esc(t.countryName || 'Unnamed realm')}</h2>
      <div class="meta">${meta.map(esc).join(' · ')}${t.countryTag ? ` · <code>${esc(t.countryTag)}</code>` : ''}</div>
    </div>
  </div>
  ${statRows(recap?.first ?? null, last)}
</section>`;
  });

  const fontFaces = [...usedFonts]
    .map((id) => {
      const file = findFontFile(id, appRoot);
      const f = REALM_FONTS[id];
      if (!file || !f) return '';
      const fam = f.family.split(',')[0].trim();
      return `@font-face{font-family:${fam};font-weight:${f.weight};font-display:swap;src:url(data:font/woff2;base64,${fs.readFileSync(file).toString('base64')}) format('woff2')}`;
    })
    .join('\n');

  const first = year(summary.firstDate);
  const lastY = year(summary.latestDate);
  const subtitle = [
    first !== null && lastY !== null && lastY > first ? `${first} – ${lastY} · ${lastY - first} years of history` : null,
    summary.totalSeconds >= 60 ? `${hours(summary.totalSeconds)} played` : null,
    `${timeline.length} era${timeline.length === 1 ? '' : 's'}`,
  ].filter(Boolean);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'">
<title>${esc(c.name)} — a mega-campaign chronicle</title>
<style>
${fontFaces}
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:#07090d;color:#cbd5e1;font:16px/1.6 'Noto Sans','DejaVu Sans',system-ui,sans-serif}
main{max-width:860px;margin:0 auto;padding:56px 20px 80px}
header{text-align:center;margin-bottom:48px}
header .kicker{letter-spacing:.35em;text-transform:uppercase;font-size:12px;color:#d4a53c}
header h1{font:600 44px/1.1 Georgia,'DejaVu Serif',serif;color:#f8fafc;margin:10px 0 8px}
header p{margin:0;color:#94a3b8}
.era{position:relative;border:1px solid #1b2433;border-radius:14px;padding:26px 28px;margin:0 0 22px;
  background:radial-gradient(700px 260px at 100% 0%,color-mix(in srgb,var(--realm) 22%,transparent),transparent 70%),#0b0f16;
  box-shadow:inset 3px 0 0 var(--realm)}
.era-head{display:flex;gap:24px;align-items:center}
.crest{flex:none;width:112px;display:flex;justify-content:center}
.crest .shield{width:104px;height:104px;object-fit:cover;clip-path:path('M4 4H100V48C100 76 80 96 52 102C24 96 4 76 4 48Z');filter:drop-shadow(0 8px 18px #000a)}
.crest .flag{width:112px;aspect-ratio:3/2;object-fit:cover;border-radius:6px;box-shadow:0 8px 22px #000a}
.monogram{width:92px;height:92px;border-radius:14px;display:grid;place-items:center;font:600 40px Georgia,serif;color:#fff;box-shadow:inset 0 0 0 1px #fff3}
.kicker{font-size:11px;letter-spacing:.22em;text-transform:uppercase;color:#94a3b8}
h2{margin:4px 0 2px;color:#f8fafc;line-height:1.1;text-shadow:0 0 34px color-mix(in srgb,var(--realm) 45%,transparent)}
.meta{color:#94a3b8;font-size:14px}
code{font:12px 'DejaVu Sans Mono',monospace;color:#cbd5e1;background:#121925;border-radius:4px;padding:1px 5px}
.stats{width:100%;margin-top:18px;border-collapse:collapse;font-size:14px}
.stats th{text-align:left;font-weight:500;color:#94a3b8;padding:6px 0;border-top:1px solid #151c28}
.stats td{text-align:right;font-family:'DejaVu Sans Mono',monospace;padding:6px 0 6px 10px;border-top:1px solid #151c28;color:#64748b}
.stats td.to{color:#f1f5f9}.stats td.arrow{color:#334155;width:20px}
.stats td.up{color:#4ade80}.stats td.down{color:#f87171}
footer{text-align:center;color:#475569;font-size:12px;margin-top:40px}
@media (max-width:560px){.era-head{flex-direction:column;align-items:flex-start}.crest{width:auto}}
</style>
</head>
<body>
<main>
<header>
  <div class="kicker">A mega-campaign chronicle</div>
  <h1>${esc(c.name)}</h1>
  <p>${subtitle.map(esc).join(' · ')}</p>
</header>
${chapters.join('\n')}
<footer>Exported from Mega Launcher · ${esc(new Date().toISOString().slice(0, 10))}</footer>
</main>
</body>
</html>
`;
}
