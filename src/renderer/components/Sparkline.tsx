import { useRef, useState } from 'react';

export interface SparkPoint {
  value: number;
  /** Shown in the readout, e.g. the in-game date. */
  label: string;
}

/**
 * Stat-tile trend: up to 12 points, a quiet line in the de-emphasis ink with the current
 * point in the accent. Hover or arrow keys move a hairline to the nearest point and report
 * it through `onFocusPoint` (the tile shows the readout in its detail line).
 */
export function Sparkline({
  points,
  width = 104,
  height = 34,
  onFocusPoint,
  ariaLabel,
}: {
  points: SparkPoint[];
  width?: number;
  height?: number;
  onFocusPoint?: (p: SparkPoint | null) => void;
  ariaLabel: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  if (points.length < 2) return null;
  const pad = 4;
  const vals = points.map((p) => p.value);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max - min || 1;
  const x = (i: number) => pad + (i * (width - pad * 2)) / (points.length - 1);
  const y = (v: number) => (max === min ? height / 2 : pad + (1 - (v - min) / span) * (height - pad * 2));
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`).join(' ');
  const last = points.length - 1;

  const pick = (i: number | null) => {
    setActive(i);
    onFocusPoint?.(i === null ? null : points[i]);
  };
  const fromPointer = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const rel = ((clientX - r.left) / r.width) * width;
    pick(Math.max(0, Math.min(last, Math.round(((rel - pad) / (width - pad * 2)) * last))));
  };

  return (
    <svg
      ref={ref}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="shrink-0 cursor-crosshair overflow-visible outline-none focus-visible:ring-1 focus-visible:ring-brass-400/60"
      role="img"
      aria-label={ariaLabel}
      tabIndex={0}
      onPointerMove={(e) => fromPointer(e.clientX)}
      onPointerLeave={() => pick(null)}
      onFocus={() => pick(last)}
      onBlur={() => pick(null)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') pick(Math.max(0, (active ?? last) - 1));
        if (e.key === 'ArrowRight') pick(Math.min(last, (active ?? last) + 1));
      }}
    >
      {/* generous transparent hit area */}
      <rect x="0" y="0" width={width} height={height} fill="transparent" />
      {active !== null && <line x1={x(active)} x2={x(active)} y1="0" y2={height} stroke="rgb(148 163 184 / 0.35)" strokeWidth="1" />}
      <path d={d} fill="none" stroke="rgb(100 116 139)" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />
      {/* current point in the accent, with a surface ring */}
      <circle cx={x(last)} cy={y(points[last].value)} r="4" fill="rgb(var(--accent-400))" stroke="#0a0e15" strokeWidth="2" />
      {active !== null && active !== last && (
        <circle cx={x(active)} cy={y(points[active].value)} r="3.5" fill="rgb(203 213 225)" stroke="#0a0e15" strokeWidth="2" />
      )}
    </svg>
  );
}
