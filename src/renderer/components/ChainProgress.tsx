import { GAMES, GAME_IDS, type GameId } from '../../shared/games';
import type { Campaign } from '../../shared/types';
import { IconCheck } from './Icons';

/** CK3 → EU4 → Vic3 → HOI4 strip showing completed / current / future games. */
export function ChainProgress({ campaign }: { campaign: Campaign }) {
  const start = GAME_IDS.indexOf(campaign.startingGame);
  const cur = GAME_IDS.indexOf(campaign.currentGame);
  const state = (g: GameId) => {
    const i = GAME_IDS.indexOf(g);
    if (i < start) return 'skipped';
    if (i < cur || (i === cur && campaign.status === 'concluded')) return 'done';
    if (i === cur) return 'current';
    return 'future';
  };
  return (
    <div className="flex items-center">
      {GAME_IDS.map((g, i) => {
        const s = state(g);
        return (
          <div key={g} className="flex flex-1 items-center last:flex-none">
            <div className="flex flex-col items-center gap-1.5">
              <div
                className={`flex h-9 w-9 items-center justify-center rounded-full border text-[11px] font-bold ${
                  s === 'done'
                    ? 'border-brass-500 bg-brass-500 text-ink-950'
                    : s === 'current'
                      ? 'pulse-ring border-brass-400 bg-ink-900 text-brass-300'
                      : s === 'skipped'
                        ? 'border-dashed border-ink-600 text-slate-600'
                        : 'border-ink-600 bg-ink-900 text-slate-500'
                }`}
                title={GAMES[g].name}
              >
                {s === 'done' ? <IconCheck size={16} /> : GAMES[g].shortName}
              </div>
              <div className={`text-[10px] uppercase tracking-widest ${s === 'current' ? 'text-brass-300' : 'text-slate-500'}`}>
                {GAMES[g].era}
              </div>
            </div>
            {i < GAME_IDS.length - 1 && (
              <div className="mx-2 mb-5 h-px flex-1 bg-ink-600">
                <div
                  className="h-px bg-gradient-to-r from-brass-500 to-brass-600 transition-all"
                  style={{ width: GAME_IDS.indexOf(g) < cur && GAME_IDS.indexOf(g) >= start ? '100%' : '0%' }}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
