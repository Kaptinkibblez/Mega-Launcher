import { useEffect, useId, useState, type ReactNode } from 'react';
import type { GameId } from '../../shared/games';
import type { HeraldryInfo, ResolvedCoa, SaveIdentity } from '../../shared/types';
import { call } from '../lib/api';

// ---------------- data hook ----------------

const cache = new Map<string, HeraldryInfo>();

export function useHeraldry(
  campaignId: number | null | undefined,
  game: GameId | null | undefined,
  tag: string | null | undefined,
  identity: SaveIdentity | null | undefined,
  refreshKey?: unknown,
): HeraldryInfo | null {
  const key = campaignId && game ? JSON.stringify([campaignId, game, tag ?? '', identity ?? null, refreshKey ?? null]) : null;
  const [info, setInfo] = useState<HeraldryInfo | null>(key ? (cache.get(key) ?? null) : null);
  useEffect(() => {
    if (!key || !campaignId || !game) {
      setInfo(null);
      return;
    }
    const hit = cache.get(key);
    if (hit) {
      setInfo(hit);
      return;
    }
    let alive = true;
    call('heraldry:resolve', { campaignId, game, tag: tag ?? '', identity: identity ?? null })
      .then((r) => {
        if (cache.size > 100) cache.clear();
        cache.set(key, r);
        if (alive) setInfo(r);
      })
      .catch(() => alive && setInfo(null));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return info;
}

export const clearHeraldryCache = () => cache.clear();

// ---------------- procedural heraldry (when game textures are unavailable) ----------------

const SHIELD = 'M4 4 H96 V46 C96 74 76 92 50 98 C24 92 4 74 4 46 Z';

function PatternShapes({ pattern, c }: { pattern: string | null; c: string[] }) {
  const p = (pattern ?? '').toLowerCase();
  const [c1, c2 = c1, c3 = c2] = c;
  const has = (...k: string[]) => k.some((x) => p.includes(x));
  const bg = <rect x="0" y="0" width="100" height="100" fill={c1} />;
  if (has('quarter')) {
    return (
      <>
        {bg}
        <rect x="50" y="0" width="50" height="50" fill={c2} />
        <rect x="0" y="50" width="50" height="50" fill={c2} />
      </>
    );
  }
  if (has('saltire')) {
    return (
      <>
        {bg}
        <path d="M0 0 L14 0 L100 86 L100 100 L86 100 L0 14Z M100 0 L100 14 L14 100 L0 100 L0 86 L86 0Z" fill={c2} />
      </>
    );
  }
  if (has('cross')) {
    return (
      <>
        {bg}
        <rect x="42" y="0" width="16" height="100" fill={c2} />
        <rect x="0" y="36" width="100" height="16" fill={c2} />
      </>
    );
  }
  if (has('checker', 'chequy', 'checkered')) {
    const cells = [];
    for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) if ((x + y) % 2) cells.push(<rect key={`${x}-${y}`} x={x * 16.7} y={y * 16.7} width="16.7" height="16.7" fill={c2} />);
    return (
      <>
        {bg}
        {cells}
      </>
    );
  }
  if (has('horizontal_stripes', 'barry', 'horizontal_bars')) {
    return (
      <>
        {bg}
        {[1, 3, 5].map((i) => (
          <rect key={i} x="0" y={i * 14.3} width="100" height="14.3" fill={c2} />
        ))}
      </>
    );
  }
  if (has('vertical_stripes', 'paly', 'vertical_bars')) {
    return (
      <>
        {bg}
        {[1, 3, 5].map((i) => (
          <rect key={i} x={i * 14.3} y="0" width="14.3" height="100" fill={c2} />
        ))}
      </>
    );
  }
  if (has('vertical_split', 'per_pale', 'pale')) {
    return (
      <>
        {bg}
        <rect x="50" y="0" width="50" height="100" fill={c2} />
      </>
    );
  }
  if (has('horizontal_split', 'per_fess', 'fess')) {
    return (
      <>
        {bg}
        <rect x="0" y="50" width="100" height="50" fill={c2} />
      </>
    );
  }
  if (has('diagonal', 'bend')) {
    return (
      <>
        {bg}
        <path d="M100 0 L100 100 L0 100Z" fill={c2} />
      </>
    );
  }
  if (has('chevron')) {
    return (
      <>
        {bg}
        <path d="M0 78 L50 38 L100 78 L100 96 L50 56 L0 96Z" fill={c2} />
      </>
    );
  }
  if (has('bordure', 'border')) {
    return (
      <>
        <rect x="0" y="0" width="100" height="100" fill={c2} />
        <path d="M14 14 H86 V46 C86 66 72 80 50 86 C28 80 14 66 14 46Z" fill={c1} />
      </>
    );
  }
  if (has('tri', 'third')) {
    return (
      <>
        {bg}
        <rect x="33" y="0" width="34" height="100" fill={c2} />
        <rect x="67" y="0" width="33" height="100" fill={c3} />
      </>
    );
  }
  return bg;
}

/** Simple heraldic charges keyed off the texture name; unknown charges become a roundel. */
function Charge({ texture, color, color2 }: { texture: string; color: string; color2: string }) {
  const t = texture.toLowerCase();
  if (t.includes('cross')) return <path d="M-9 -40 H9 V-9 H40 V9 H9 V40 H-9 V9 H-40 V-9 H-9Z" fill={color} />;
  if (t.includes('star') || t.includes('mullet'))
    return <path d="M0 -40 L11 -12 L40 -12 L17 6 L25 36 L0 18 L-25 36 L-17 6 L-40 -12 L-11 -12Z" fill={color} />;
  if (t.includes('crescent') || t.includes('moon')) return <path d="M-30 -10 A34 34 0 1 0 30 -10 A26 26 0 1 1 -30 -10Z" fill={color} />;
  if (t.includes('crown') || t.includes('coronet'))
    return (
      <g fill={color}>
        <path d="M-34 14 L-30 -22 L-14 -2 L0 -30 L14 -2 L30 -22 L34 14Z" />
        <rect x="-34" y="18" width="68" height="9" rx="2" />
      </g>
    );
  if (t.includes('fleur') || t.includes('lily'))
    return (
      <g fill={color}>
        <path d="M0 -40 C12 -24 12 -6 0 8 C-12 -6 -12 -24 0 -40Z" />
        <path d="M-6 6 C-20 -16 -44 -6 -34 10 C-30 18 -18 14 -10 10Z" />
        <path d="M6 6 C20 -16 44 -6 34 10 C30 18 18 14 10 10Z" />
        <rect x="-18" y="10" width="36" height="7" rx="2" />
        <path d="M-5 17 L5 17 L3 34 L-3 34Z" />
      </g>
    );
  if (t.includes('tower') || t.includes('castle'))
    return (
      <path
        d="M-22 36 V-14 H-26 V-34 H-16 V-26 H-6 V-34 H6 V-26 H16 V-34 H26 V-14 H22 V36Z M-6 36 V18 A6 6 0 0 1 6 18 V36Z"
        fill={color}
        fillRule="evenodd"
      />
    );
  return (
    <g>
      <circle r="28" fill={color} />
      <circle r="28" fill="none" stroke={color2} strokeOpacity="0.35" strokeWidth="3" />
    </g>
  );
}

function ProceduralCoa({ coa }: { coa: ResolvedCoa }) {
  return (
    <>
      <PatternShapes pattern={coa.pattern} c={coa.colors} />
      {coa.emblems.flatMap((em, i) =>
        em.instances.map((inst, j) => (
          <g
            key={`${i}-${j}`}
            transform={`translate(${inst.position[0] * 100} ${inst.position[1] * 100}) rotate(${inst.rotation}) scale(${inst.scale[0]} ${inst.scale[1]})`}
          >
            <Charge texture={em.texture} color={em.colors[0]} color2={em.colors[1] ?? em.colors[0]} />
          </g>
        )),
      )}
    </>
  );
}

// ---------------- display components ----------------

/** Heater shield with the coat of arms, bevel lighting and an accent rim. */
export function Shield({ coa, size = 144, className = '' }: { coa: ResolvedCoa; size?: number; className?: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg viewBox="0 0 100 102" width={size} height={size * 1.02} className={`drop-shadow-[0_10px_24px_rgba(0,0,0,0.6)] ${className}`}>
      <defs>
        <clipPath id={`s${id}`}>
          <path d={SHIELD} />
        </clipPath>
        <linearGradient id={`l${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.28" />
          <stop offset="0.45" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.35" />
        </linearGradient>
      </defs>
      <g clipPath={`url(#s${id})`}>
        {coa.image ? <image href={coa.image} x="0" y="0" width="100" height="100" preserveAspectRatio="xMidYMid slice" /> : <ProceduralCoa coa={coa} />}
        <rect width="100" height="102" fill={`url(#l${id})`} />
      </g>
      <path d={SHIELD} fill="none" stroke="rgb(var(--accent-400))" strokeWidth="2.4" />
      <path d={SHIELD} fill="none" stroke="#000" strokeOpacity="0.5" strokeWidth="0.8" transform="translate(50 51) scale(0.94) translate(-50 -51)" />
    </svg>
  );
}

/** A flag with a subtle cloth sheen. */
export function Flag({ src, width = 168, className = '' }: { src: string; width?: number; className?: string }) {
  return (
    <div className={`relative overflow-hidden rounded-md border border-black/50 shadow-[0_10px_28px_rgba(0,0,0,0.6)] ${className}`} style={{ width, aspectRatio: '3 / 2' }}>
      <img src={src} alt="" className="h-full w-full object-cover" />
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'linear-gradient(100deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.18) 18%, rgba(0,0,0,0.18) 38%, rgba(255,255,255,0.12) 58%, rgba(0,0,0,0.2) 80%, rgba(255,255,255,0.08) 100%)',
        }}
      />
      <div className="pointer-events-none absolute inset-0 rounded-md ring-1 ring-inset ring-white/10" />
    </div>
  );
}

/** Round wax-style seal holding the house/dynasty arms. */
export function HouseSeal({ coa, name, size = 64 }: { coa: ResolvedCoa; name?: string | null; size?: number }) {
  const id = useId().replace(/:/g, '');
  return (
    <div className="flex flex-col items-center gap-1" title={name ? `House ${name}` : 'House arms'}>
      <svg viewBox="0 0 100 100" width={size} height={size} className="drop-shadow-[0_6px_14px_rgba(0,0,0,0.7)]">
        <defs>
          <clipPath id={`c${id}`}>
            <circle cx="50" cy="50" r="36" />
          </clipPath>
          <radialGradient id={`w${id}`} cx="0.35" cy="0.3" r="0.9">
            <stop offset="0" stopColor="rgb(var(--accent-400))" />
            <stop offset="1" stopColor="rgb(var(--accent-700))" />
          </radialGradient>
        </defs>
        {/* wax blob */}
        <path
          d="M50 2 C62 3 66 9 76 10 C86 12 90 22 94 30 C99 40 96 48 98 58 C99 70 90 76 86 84 C80 94 68 94 58 98 C46 101 38 95 28 92 C16 88 10 80 6 70 C1 60 4 50 2 40 C2 28 10 20 18 13 C28 5 38 2 50 2Z"
          fill={`url(#w${id})`}
        />
        <circle cx="50" cy="50" r="40" fill="none" stroke="#000" strokeOpacity="0.3" strokeWidth="1.5" />
        <g clipPath={`url(#c${id})`} opacity="0.95">
          {coa.image ? <image href={coa.image} x="14" y="14" width="72" height="72" /> : <g transform="translate(14 14) scale(0.72)"><ProceduralCoa coa={coa} /></g>}
        </g>
        <circle cx="50" cy="50" r="36" fill="none" stroke="rgb(var(--accent-300))" strokeOpacity="0.8" strokeWidth="1.5" />
      </svg>
      {name && <span className="max-w-[90px] truncate text-[10px] uppercase tracking-[0.18em] text-slate-400">{name}</span>}
    </div>
  );
}

/** The realm's main emblem: custom image › coat of arms › flag › monogram. */
export function RealmEmblem({
  heraldry,
  custom,
  fallbackLetter,
  size = 144,
}: {
  heraldry: HeraldryInfo | null;
  custom?: string | null;
  fallbackLetter: string;
  size?: number;
}): ReactNode {
  if (custom) {
    return (
      <div className="overflow-hidden rounded-xl border border-brass-700/60 bg-ink-950 shadow-glow" style={{ width: size, height: size }}>
        <img src={custom} alt="" className="h-full w-full object-cover" />
      </div>
    );
  }
  if (heraldry?.coa) return <Shield coa={heraldry.coa} size={size} />;
  if (heraldry?.flag) return <Flag src={heraldry.flag} width={size * 1.2} />;
  return (
    <div
      className="flex items-center justify-center rounded-xl border border-brass-700/60 shadow-glow"
      style={{
        width: size,
        height: size,
        background: `linear-gradient(160deg, ${heraldry?.color ?? 'rgb(var(--realm-1))'}, #05070b 140%)`,
      }}
    >
      <span className="font-display text-brass-300/90" style={{ fontSize: size * 0.36 }}>
        {fallbackLetter}
      </span>
    </div>
  );
}

/** Tiny crest for lists (timeline, sidebar). */
export function MiniCrest({ heraldry, letter, size = 28 }: { heraldry: HeraldryInfo | null; letter: string; size?: number }) {
  if (heraldry?.coa) return <Shield coa={heraldry.coa} size={size} className="drop-shadow-none" />;
  if (heraldry?.flag)
    return <img src={heraldry.flag} alt="" className="rounded-sm border border-black/50 object-cover" style={{ width: size * 1.3, height: size * 0.87 }} />;
  return (
    <span
      className="inline-flex items-center justify-center rounded-md font-display text-xs text-white/90"
      style={{ width: size, height: size, background: heraldry?.color ?? 'rgb(var(--accent-700))' }}
    >
      {letter}
    </span>
  );
}
