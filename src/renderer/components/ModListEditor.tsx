import { useState } from 'react';
import { GAMES, GAME_IDS, type GameId } from '../../shared/games';
import type { ModsByGame } from '../../shared/types';
import { call } from '../lib/api';
import { IconPlus, IconX } from './Icons';

export function ModListEditor({ value, onChange, fromGame }: { value: ModsByGame; onChange: (v: ModsByGame) => void; fromGame: GameId }) {
  const games = GAME_IDS.slice(GAME_IDS.indexOf(fromGame));
  const [tab, setTab] = useState<GameId>(games[0]);
  const [draft, setDraft] = useState('');
  const list = value[tab] ?? [];
  const setList = (l: string[]) => onChange({ ...value, [tab]: l });
  const add = (m: string) => {
    const t = m.trim();
    if (t && !list.includes(t)) setList([...list, t]);
  };
  const browse = async () => {
    const p = await call('dialog:open', { title: `Add ${GAMES[tab].shortName} mod descriptor`, filters: [{ name: 'Mod descriptors', extensions: ['mod'] }] });
    if (p) add(p);
  };
  return (
    <div>
      <div className="mb-3 flex gap-1">
        {games.map((g) => (
          <button
            key={g}
            type="button"
            onClick={() => setTab(g)}
            className={`rounded-md px-3 py-1.5 text-sm ${tab === g ? 'bg-ink-700 text-brass-200' : 'text-slate-400 hover:bg-ink-800'}`}
          >
            {GAMES[g].shortName}
            <span className="ml-1.5 text-xs text-slate-500">{(value[g] ?? []).length}</span>
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <input
          className="input font-mono text-[13px]"
          placeholder="mod/ugc_2217055011.mod  or an absolute path to a .mod file"
          value={draft}
          spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add(draft);
              setDraft('');
            }
          }}
        />
        <button type="button" className="btn-secondary shrink-0" onClick={() => (add(draft), setDraft(''))}>
          <IconPlus size={16} /> Add
        </button>
        <button type="button" className="btn-secondary shrink-0" onClick={browse}>
          Browse…
        </button>
      </div>
      <ul className="mt-3 space-y-1.5">
        {list.length === 0 && <li className="text-sm text-slate-500">No mods for {GAMES[tab].name}. Vanilla it is.</li>}
        {list.map((m, i) => (
          <li key={m} className="flex items-center gap-2 rounded-lg border border-ink-700 bg-ink-950/50 px-3 py-1.5">
            <span className="w-6 text-right font-mono text-xs text-slate-600">{i + 1}</span>
            <span className="selectable min-w-0 flex-1 truncate font-mono text-[13px] text-slate-200" title={m}>
              {m}
            </span>
            <button type="button" className="text-slate-500 hover:text-red-300" onClick={() => setList(list.filter((x) => x !== m))}>
              <IconX size={14} />
            </button>
          </li>
        ))}
      </ul>
      <div className="hint mt-2">Order is load order. Used for the {'{mods}'} placeholder and the optional mod-load JSON writer.</div>
    </div>
  );
}
