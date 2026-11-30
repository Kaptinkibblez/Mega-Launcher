import type { CheckItem } from '../../shared/types';
import { IconCheck, IconWarn, IconX } from './Icons';

export function Checks({ checks }: { checks: CheckItem[] }) {
  return (
    <ul className="space-y-1.5">
      {checks.map((c, i) => {
        const warn = !c.ok && c.severity === 'warning';
        const color = c.ok && c.severity !== 'warning' ? 'text-emerald-400' : warn || c.severity === 'warning' ? 'text-amber-400' : 'text-red-400';
        return (
          <li key={i} className="flex gap-2.5 text-sm">
            <span className={`mt-0.5 shrink-0 ${color}`}>{c.ok && c.severity !== 'warning' ? <IconCheck size={16} /> : warn || c.severity === 'warning' ? <IconWarn size={16} /> : <IconX size={16} />}</span>
            <div className="min-w-0">
              <div className="text-slate-200">{c.label}</div>
              {c.detail && <div className="selectable break-all font-mono text-xs text-slate-500">{c.detail}</div>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
