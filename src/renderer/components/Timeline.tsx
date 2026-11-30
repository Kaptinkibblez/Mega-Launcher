import { GAMES } from '../../shared/games';
import type { SaveIdentity, TimelineEntry } from '../../shared/types';
import { MiniCrest, useHeraldry } from './Heraldry';
import { formatDateTime } from '../lib/format';

function EraCrest({ entry, identity }: { entry: TimelineEntry; identity?: SaveIdentity | null }) {
  const h = useHeraldry(entry.campaignId, entry.game, entry.countryTag, entry.finalStats?.identity ?? identity ?? null);
  return <MiniCrest heraldry={h} letter={(entry.countryName || '?').slice(0, 1)} size={compact_size} />;
}
const compact_size = 26;

export function Timeline({
  entries,
  compact,
  activeIdentity,
}: {
  entries: TimelineEntry[];
  compact?: boolean;
  /** Identity of the newest scan, used for the in-progress era. */
  activeIdentity?: SaveIdentity | null;
}) {
  if (!entries.length) return <div className="text-sm text-slate-500">No eras recorded yet.</div>;
  return (
    <ol className="relative ml-2 border-l border-ink-600">
      {entries.map((e) => {
        const g = GAMES[e.game];
        const done = e.status === 'completed';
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
                  {g.era} · {g.years}
                </div>
                <div className="font-display text-lg text-slate-100">{g.name}</div>
              </div>
              <span className={`chip ${done ? 'text-brass-300' : 'border-brass-700 text-brass-200'}`}>{done ? 'Completed' : 'In progress'}</span>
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
              </div>
            )}
            {!compact && e.finalStats && Object.keys(e.finalStats.kpis).length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {Object.values(e.finalStats.kpis).map((k) => (
                  <span key={k!.label} className="chip">
                    {k!.label}: <span className="text-slate-100">{k!.value}</span>
                  </span>
                ))}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
