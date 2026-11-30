import { useEffect, useState } from 'react';
import { GAMES } from '../../shared/games';
import type { ActivityEntry, Campaign, ConversionRun, SaveSnapshot, TimelineEntry } from '../../shared/types';
import { call } from '../lib/api';
import { basename, formatDateTime, formatNumber } from '../lib/format';
import { Timeline } from '../components/Timeline';
import { useToast } from '../components/Toast';

export function History({ campaign }: { campaign: Campaign }) {
  const toast = useToast();
  const [timeline, setTimeline] = useState<TimelineEntry[]>([]);
  const [runs, setRuns] = useState<ConversionRun[]>([]);
  const [snaps, setSnaps] = useState<SaveSnapshot[]>([]);
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [openRun, setOpenRun] = useState<number | null>(null);

  useEffect(() => {
    Promise.all([
      call('campaigns:timeline', campaign.id),
      call('convert:runs', campaign.id),
      call('saves:snapshots', campaign.id, 100),
      call('campaigns:activity', campaign.id, 100),
    ])
      .then(([t, r, s, a]) => {
        setTimeline(t);
        setRuns(r);
        setSnaps(s);
        setActivity(a);
      })
      .catch((e) => toast('error', 'Could not load history', e.message));
  }, [campaign.id, campaign.updatedAt, toast]);

  return (
    <div className="space-y-5">
      <div>
        <div className="text-sm uppercase tracking-[0.3em] text-brass-400">{campaign.name}</div>
        <h1 className="mt-1 font-display text-4xl text-slate-50">Chronicle</h1>
      </div>

      <div className="grid grid-cols-12 gap-5">
        <section className="panel col-span-5 p-6">
          <h3 className="panel-title mb-5">Eras</h3>
          <Timeline entries={timeline} />
        </section>

        <section className="col-span-7 space-y-5">
          <div className="panel p-5">
            <h3 className="panel-title mb-3">Conversions</h3>
            {runs.length === 0 ? (
              <div className="text-sm text-slate-500">No conversions run yet.</div>
            ) : (
              <ul className="divide-y divide-ink-700">
                {runs.map((r) => (
                  <li key={r.id} className="py-2.5">
                    <button className="flex w-full items-center gap-3 text-left" onClick={() => setOpenRun(openRun === r.id ? null : r.id)}>
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${r.finishedAt == null ? 'bg-amber-400' : r.success ? 'bg-emerald-400' : 'bg-red-400'}`}
                      />
                      <span className="font-medium text-slate-200">
                        {GAMES[r.fromGame].shortName} → {GAMES[r.toGame].shortName}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-sm text-slate-500">
                        {r.success ? 'Succeeded' : (r.error ?? 'Running…')}
                      </span>
                      <span className="text-xs text-slate-500">{formatDateTime(r.startedAt)}</span>
                    </button>
                    {openRun === r.id && (
                      <div className="mt-2 space-y-2">
                        <div className="selectable font-mono text-xs text-slate-400">
                          $ {r.command} <span className="text-slate-600">(cwd {r.cwd}, exit {r.exitCode ?? '—'})</span>
                        </div>
                        <pre className="selectable max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-ink-700 bg-black/80 p-3 font-mono text-[11px] text-slate-300">
                          {r.log || '(no output)'}
                        </pre>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="panel p-5">
            <h3 className="panel-title mb-3">Save snapshots</h3>
            {snaps.length === 0 ? (
              <div className="text-sm text-slate-500">No saves scanned yet.</div>
            ) : (
              <div className="max-h-96 overflow-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-ink-900 text-left text-[11px] uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="py-2 pr-3 font-medium">Game</th>
                      <th className="py-2 pr-3 font-medium">Save</th>
                      <th className="py-2 pr-3 font-medium">In-game</th>
                      <th className="py-2 pr-3 font-medium">Country</th>
                      <th className="py-2 pr-3 font-medium">Prestige</th>
                      <th className="py-2 pr-3 font-medium">Dev.</th>
                      <th className="py-2 font-medium">Scanned</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ink-800">
                    {snaps.map((s) => (
                      <tr key={s.id} className="text-slate-300">
                        <td className="py-1.5 pr-3">{GAMES[s.game].shortName}</td>
                        <td className="max-w-[180px] truncate py-1.5 pr-3 font-mono text-xs" title={s.savePath}>
                          {basename(s.savePath)}
                        </td>
                        <td className="py-1.5 pr-3 font-mono text-xs">{s.stats.date ?? '—'}</td>
                        <td className="py-1.5 pr-3">{s.stats.countryTag ?? '—'}</td>
                        <td className="py-1.5 pr-3 font-mono text-xs">{s.stats.kpis.prestige ? formatNumber(s.stats.kpis.prestige.value) : '—'}</td>
                        <td className="py-1.5 pr-3 font-mono text-xs">{s.stats.kpis.development ? formatNumber(s.stats.kpis.development.value) : '—'}</td>
                        <td className="py-1.5 text-xs text-slate-500">{formatDateTime(s.timestamp)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="panel p-5">
            <h3 className="panel-title mb-3">Activity log</h3>
            <ul className="max-h-72 space-y-1.5 overflow-auto text-sm">
              {activity.map((a) => (
                <li key={a.id} className="flex gap-3">
                  <span className="w-40 shrink-0 text-xs text-slate-500">{formatDateTime(a.timestamp)}</span>
                  <span className={`w-16 shrink-0 text-xs uppercase tracking-wider ${a.kind === 'error' ? 'text-red-400' : 'text-slate-500'}`}>{a.kind}</span>
                  <span className="selectable text-slate-300">{a.message}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </div>
    </div>
  );
}
