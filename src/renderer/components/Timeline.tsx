import { GAMES } from '../../shared/games';
import type { EraRecap, KpiKey, SaveIdentity, SaveStats, TimelineEntry } from '../../shared/types';
import { call } from '../lib/api';
import { basename, formatDateTime, formatDuration, formatNumber, yearOf } from '../lib/format';
import { MiniCrest, useHeraldry } from './Heraldry';
import { IconArchive } from './Icons';

const CREST_SIZE = 26;
const KPI_ORDER: KpiKey[] = ['prestige', 'development', 'military', 'economy', 'tech'];

function EraCrest({ entry, identity }: { entry: TimelineEntry; identity?: SaveIdentity | null }) {
  const h = useHeraldry(entry.campaignId, entry.game, entry.countryTag, entry.finalStats?.identity ?? identity ?? null);
  return <MiniCrest heraldry={h} letter={(entry.countryName || '?').slice(0, 1)} size={CREST_SIZE} />;
}

/** "Prestige 12 → 81.5" for each measure present (same label) in the first and last scan of the era. */
function changes(first: SaveStats | null, last: SaveStats | null) {
  if (!first || !last) return [];
  const out: { label: string; from: number | string; to: number | string; delta: number | null }[] = [];
  for (const k of KPI_ORDER) {
    const a = first.kpis[k];
    const b = last.kpis[k];
    if (!b) continue;
    const comparable = a && a.label === b.label;
    const delta = comparable && typeof a.value === 'number' && typeof b.value === 'number' ? b.value - a.value : null;
    out.push({ label: b.label, from: comparable ? a.value : '—', to: b.value, delta });
  }
  return out;
}

export function Timeline({
  entries,
  compact,
  activeIdentity,
  recaps,
}: {
  entries: TimelineEntry[];
  compact?: boolean;
  /** Identity of the newest scan, used for the in-progress era. */
  activeIdentity?: SaveIdentity | null;
  recaps?: EraRecap[];
}) {
  if (!entries.length) return <div className="text-sm text-slate-500">No eras recorded yet.</div>;
  return (
    <ol className="relative ml-2 border-l border-ink-600">
      {entries.map((e) => {
        const g = GAMES[e.game];
        const done = e.status === 'completed';
        const recap = recaps?.find((r) => r.timelineId === e.id);
        const y0 = yearOf(recap?.firstDate);
        const y1 = yearOf(done ? (e.finalStats?.date ?? recap?.lastDate) : recap?.lastDate);
        const rows = !compact && recap && recap.scans > 1 ? changes(recap.first, recap.last) : [];
        return (
          <li key={e.id} className="mb-5 ml-5 last:mb-0">
            <span
              className={`absolute -left-[7px] mt-1.5 h-3.5 w-3.5 rounded-full border-2 ${
                done ? 'border-brass-500 bg-brass-500' : 'border-brass-400 bg-ink-950 pulse-ring'
              }`}
            />
            <div className="flex items-baseline justify-between gap-3">
              <div>
                <div className="text-[11px] uppercase tracking-[0.2em] text-slate-500">
                  {g.era} · {y0 !== null && y1 !== null && y1 > y0 ? `${y0} – ${y1} played` : g.years}
                </div>
                <div className="font-display text-lg text-slate-100">{g.name}</div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {recap && recap.seconds >= 60 && <span className="chip">{formatDuration(recap.seconds)}</span>}
                <span className={`chip ${done ? 'text-brass-300' : 'border-brass-700 text-brass-200'}`}>{done ? 'Completed' : 'In progress'}</span>
              </div>
            </div>
            <div className="mt-1.5 flex items-center gap-2 text-sm text-slate-400">
              <EraCrest entry={e} identity={e.status === 'active' ? activeIdentity : null} />
              {e.countryName || 'Unnamed realm'}
              {e.countryTag && <span className="ml-2 font-mono text-xs text-slate-500">[{e.countryTag}]</span>}
            </div>
            {!compact && (
              <div className="mt-1 text-xs text-slate-500">
                {formatDateTime(e.startedAt)} → {done ? formatDateTime(e.endedAt) : 'now'}
                {e.finalStats?.date && <> · ended in-game {e.finalStats.date}</>}
                {recap && recap.scans > 0 && <> · {recap.scans} save{recap.scans === 1 ? '' : 's'} scanned</>}
              </div>
            )}
            {rows.length > 0 && (
              <table className="mt-2 w-full text-xs">
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.label} className="border-t border-ink-800">
                      <td className="py-1 pr-2 text-slate-500">{r.label}</td>
                      <td className="whitespace-nowrap py-1 pr-2 text-right font-mono text-slate-500">{typeof r.from === 'number' ? formatNumber(r.from) : r.from}</td>
                      <td className="py-1 pr-2 text-slate-600">→</td>
                      <td className="whitespace-nowrap py-1 pr-2 text-right font-mono text-slate-200">{typeof r.to === 'number' ? formatNumber(r.to) : r.to}</td>
                      <td className={`py-1 text-right font-mono ${r.delta === null || r.delta === 0 ? 'text-slate-600' : r.delta > 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                        {r.delta === null || Math.abs(r.delta) < 0.05 ? '' : `${r.delta > 0 ? '+' : ''}${formatNumber(Math.round(r.delta * 10) / 10)}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {!compact && rows.length === 0 && e.finalStats && Object.keys(e.finalStats.kpis).length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {Object.values(e.finalStats.kpis).map((k) => (
                  <span key={k!.label} className="chip">
                    {k!.label}: <span className="text-slate-100">{k!.value}</span>
                  </span>
                ))}
              </div>
            )}
            {!compact && done && e.finalSavePath && (
              <button
                className="mt-2 inline-flex items-center gap-1.5 text-xs text-brass-400 hover:text-brass-300"
                onClick={() => call('shell:reveal', e.finalSavePath!).catch(() => {})}
                title={e.finalSavePath}
              >
                <IconArchive size={13} /> Final save: {basename(e.finalSavePath)}
              </button>
            )}
          </li>
        );
      })}
    </ol>
  );
}
