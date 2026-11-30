import { useState, type ReactNode } from 'react';
import type { KpiKey, SaveStats } from '../../shared/types';
import { formatNumber } from '../lib/format';
import { IconChart, IconCoins, IconCrown, IconFlask, IconSword } from './Icons';
import { Sparkline, type SparkPoint } from './Sparkline';

const SLOTS: { key: KpiKey; title: string; icon: ReactNode }[] = [
  { key: 'prestige', title: 'Prestige', icon: <IconCrown /> },
  { key: 'development', title: 'Development', icon: <IconChart /> },
  { key: 'military', title: 'Military', icon: <IconSword /> },
  { key: 'economy', title: 'Economy', icon: <IconCoins /> },
  { key: 'tech', title: 'Technology', icon: <IconFlask /> },
];

const MAX_POINTS = 12;

function delta(cur: SaveStats | null, prev: SaveStats | null, key: KpiKey): number | null {
  const a = cur?.kpis[key];
  const b = prev?.kpis[key];
  if (!a || !b || a.label !== b.label || typeof a.value !== 'number' || typeof b.value !== 'number') return null;
  const d = a.value - b.value;
  return Math.abs(d) < 0.05 ? null : d;
}

/** Numeric history of one KPI (same measure only), oldest → newest, at most 12 points. */
function series(trend: SaveStats[], key: KpiKey, label: string | undefined): SparkPoint[] {
  const pts: SparkPoint[] = [];
  for (const s of trend) {
    const k = s.kpis[key];
    if (k && k.label === label && typeof k.value === 'number') pts.push({ value: k.value, label: s.date ?? new Date(s.fileModified).toLocaleDateString() });
  }
  return pts.slice(-MAX_POINTS);
}

function Tile({ slot, stats, previous, trend }: { slot: (typeof SLOTS)[number]; stats: SaveStats | null; previous: SaveStats | null; trend: SaveStats[] }) {
  const [focus, setFocus] = useState<SparkPoint | null>(null);
  const kpi = stats?.kpis[slot.key];
  const d = delta(stats, previous, slot.key);
  const pts = kpi ? series(trend, slot.key, kpi.label) : [];
  const valueText = kpi ? formatNumber(kpi.value) : '—';
  return (
    <div className="panel scanline relative overflow-hidden px-4 py-3.5">
      <div className="flex items-center justify-between">
        <span className="panel-title">{slot.title}</span>
        <span className={kpi ? 'text-brass-400' : 'text-ink-500'}>{slot.icon}</span>
      </div>
      <div className="mt-2 flex items-end justify-between gap-2">
        <div
          className={`min-w-0 truncate font-mono font-semibold leading-[34px] ${kpi ? 'text-slate-50' : 'text-slate-700'} ${
            valueText.length > 8 || (pts.length > 1 && valueText.length > 5) ? 'text-xl' : pts.length > 1 && valueText.length > 3 ? 'text-2xl' : 'text-[28px]'
          }`}
          title={kpi ? String(kpi.value) : undefined}
        >
          {valueText}
        </div>
        {pts.length > 1 && <Sparkline points={pts} width={88} onFocusPoint={setFocus} ariaLabel={`${slot.title} over the last ${pts.length} saves`} />}
      </div>
      <div className="mt-0.5 flex items-baseline justify-between gap-2 text-xs">
        {focus ? (
          <span className="truncate font-mono text-slate-300">
            {focus.label} · {formatNumber(focus.value)}
          </span>
        ) : (
          <span className="truncate text-slate-500" title={kpi?.detail}>
            {kpi ? `${kpi.label}${kpi.detail ? ' · ' + kpi.detail : ''}` : stats ? 'Not available in this save' : 'Scan a save to populate'}
          </span>
        )}
        {d !== null && !focus && (
          <span className={`shrink-0 font-mono ${d > 0 ? 'text-emerald-400' : 'text-red-400'}`} title={previous?.date ? `Since ${previous.date}` : 'Since previous save'}>
            {d > 0 ? '▲ +' : '▼ '}
            {formatNumber(Math.round(d * 10) / 10)}
          </span>
        )}
      </div>
    </div>
  );
}

export function StatGrid({ stats, previous, trend = [] }: { stats: SaveStats | null; previous?: SaveStats | null; trend?: SaveStats[] }) {
  return (
    <div className="grid grid-cols-5 gap-3">
      {SLOTS.map((s) => (
        <Tile key={s.key} slot={s} stats={stats} previous={previous ?? null} trend={trend} />
      ))}
    </div>
  );
}
