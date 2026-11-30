import type { ReactNode } from 'react';
import type { KpiKey, SaveStats } from '../../shared/types';
import { formatNumber } from '../lib/format';
import { IconChart, IconCoins, IconCrown, IconFlask, IconSword } from './Icons';

const SLOTS: { key: KpiKey; title: string; icon: ReactNode }[] = [
  { key: 'prestige', title: 'Prestige', icon: <IconCrown /> },
  { key: 'development', title: 'Development', icon: <IconChart /> },
  { key: 'military', title: 'Military', icon: <IconSword /> },
  { key: 'economy', title: 'Economy', icon: <IconCoins /> },
  { key: 'tech', title: 'Technology', icon: <IconFlask /> },
];

function delta(cur: SaveStats | null, prev: SaveStats | null, key: KpiKey): number | null {
  const a = cur?.kpis[key];
  const b = prev?.kpis[key];
  if (!a || !b || a.label !== b.label || typeof a.value !== 'number' || typeof b.value !== 'number') return null;
  const d = a.value - b.value;
  return Math.abs(d) < 0.05 ? null : d;
}

export function StatGrid({ stats, previous }: { stats: SaveStats | null; previous?: SaveStats | null }) {
  return (
    <div className="grid grid-cols-5 gap-3">
      {SLOTS.map((s) => {
        const kpi = stats?.kpis[s.key];
        const d = delta(stats, previous ?? null, s.key);
        return (
          <div key={s.key} className="panel scanline relative overflow-hidden px-4 py-3.5">
            <div className="flex items-center justify-between">
              <span className="panel-title">{s.title}</span>
              <span className={kpi ? 'text-brass-400' : 'text-ink-500'}>{s.icon}</span>
            </div>
            <div
              className={`mt-2 truncate font-mono font-semibold leading-[34px] ${kpi ? 'text-slate-50' : 'text-slate-700'} ${
                kpi && formatNumber(kpi.value).length > 8 ? 'text-xl' : 'text-[28px]'
              }`}
              title={kpi ? String(kpi.value) : undefined}
            >
              {kpi ? formatNumber(kpi.value) : '—'}
            </div>
            {d !== null && (
              <div
                className={`absolute right-4 top-[46px] font-mono text-xs ${d > 0 ? 'text-emerald-400' : 'text-red-400'}`}
                title={previous?.date ? `Since ${previous.date}` : 'Since previous scan'}
              >
                {d > 0 ? '▲ +' : '▼ '}
                {formatNumber(Math.round(d * 10) / 10)}
              </div>
            )}
            <div className="mt-0.5 truncate text-xs text-slate-500" title={kpi?.detail}>
              {kpi ? `${kpi.label}${kpi.detail ? ' · ' + kpi.detail : ''}` : stats ? 'Not available in this save' : 'Scan a save to populate'}
            </div>
          </div>
        );
      })}
    </div>
  );
}
