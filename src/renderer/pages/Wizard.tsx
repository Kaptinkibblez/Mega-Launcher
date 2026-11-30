import { useEffect, useState } from 'react';
import { GAMES, GAME_IDS, eraLabel, type GameId } from '../../shared/games';
import type { Campaign, GamePathConfig, ModsByGame } from '../../shared/types';
import { call } from '../lib/api';
import { useUnsavedChanges } from '../lib/unsaved';
import { GamePathForm } from '../components/GamePathForm';
import { IconCheck } from '../components/Icons';
import { ModListEditor } from '../components/ModListEditor';
import { PathInput } from '../components/PathInput';
import { useToast } from '../components/Toast';

const STEPS = ['Campaign', 'Realm', 'Mods', 'Paths', 'Review'] as const;

export function Wizard({ onCreated, onCancel, canCancel }: { onCreated: (c: Campaign) => void; onCancel: () => void; canCancel: boolean }) {
  const toast = useToast();
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [startingGame, setStartingGame] = useState<GameId>('ck3');
  const [countryName, setCountryName] = useState('');
  const [countryTag, setCountryTag] = useState('');
  const [emblemPath, setEmblemPath] = useState('');
  const [mods, setMods] = useState<ModsByGame>({});
  const [paths, setPaths] = useState<Record<string, GamePathConfig>>({});
  const [pathTab, setPathTab] = useState<GameId>('ck3');
  const [initialSave, setInitialSave] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const [list, det] = await Promise.all([call('paths:list'), call('paths:detect')]);
      const m: Record<string, GamePathConfig> = {};
      for (const c of list) {
        const d = det.games[c.game] ?? {};
        m[c.game] = {
          ...c,
          installPath: c.installPath || d.installPath || '',
          saveDir: c.saveDir || d.saveDir || '',
          userDir: c.userDir || d.userDir || '',
          launchCommand: c.launchCommand || d.launchCommand || '',
        };
      }
      setPaths(m);
    })().catch((e) => toast('error', 'Could not load paths', e.message));
  }, [toast]);

  useEffect(() => setPathTab(startingGame), [startingGame]);

  const chain = GAME_IDS.slice(GAME_IDS.indexOf(startingGame));
  useUnsavedChanges('wizard', !busy && (name.trim() !== '' || countryName.trim() !== ''));
  const canNext = step === 0 ? name.trim().length > 0 : step === 1 ? countryName.trim().length > 0 : true;

  const finish = async () => {
    setBusy(true);
    try {
      for (const g of chain) if (paths[g]) await call('paths:save', paths[g]);
      const c = await call('campaigns:create', {
        name,
        notes,
        startingGame,
        countryName,
        countryTag,
        emblemPath: emblemPath || null,
        mods,
        currentSavePath: initialSave || null,
      });
      if (initialSave) {
        const r = await call('saves:scan', c.id, initialSave);
        if (!r.ok) toast('info', 'Campaign created, but the save could not be scanned', r.error);
      }
      toast('success', `${name} founded`, eraLabel(startingGame));
      onCreated((await call('campaigns:get', c.id)) ?? c);
    } catch (e) {
      toast('error', 'Could not create campaign', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-6">
        <div className="text-sm uppercase tracking-[0.3em] text-brass-400">New mega-campaign</div>
        <h1 className="mt-1 font-display text-4xl text-slate-50">Forge a dynasty across the ages</h1>
      </div>

      <ol className="mb-6 flex items-center gap-2">
        {STEPS.map((s, i) => (
          <li key={s} className="flex flex-1 items-center gap-2">
            <button
              type="button"
              disabled={i > step}
              onClick={() => setStep(i)}
              className={`flex h-7 w-7 items-center justify-center rounded-full border text-xs ${
                i < step ? 'border-brass-500 bg-brass-500 text-ink-950' : i === step ? 'border-brass-400 text-brass-200' : 'border-ink-600 text-slate-500'
              }`}
            >
              {i < step ? <IconCheck size={14} /> : i + 1}
            </button>
            <span className={`text-sm ${i === step ? 'text-slate-100' : 'text-slate-500'}`}>{s}</span>
            {i < STEPS.length - 1 && <span className="h-px flex-1 bg-ink-700" />}
          </li>
        ))}
      </ol>

      <div className="panel p-7">
        {step === 0 && (
          <div className="space-y-5">
            <div>
              <label className="label">Mega-campaign name</label>
              <input autoFocus className="input text-lg" value={name} onChange={(e) => setName(e.target.value)} placeholder="The Long Road to Kalmar" />
            </div>
            <div>
              <label className="label">Notes (optional)</label>
              <textarea className="input min-h-[100px]" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Goals, house rules, achievements you are chasing…" />
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="space-y-6">
            <div>
              <label className="label">Starting game</label>
              <div className="grid grid-cols-4 gap-3">
                {GAME_IDS.map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setStartingGame(g)}
                    className={`rounded-xl border p-4 text-left transition ${
                      startingGame === g ? 'border-brass-500 bg-ink-800 shadow-glow' : 'border-ink-700 bg-ink-950/40 hover:border-ink-500'
                    }`}
                  >
                    <div className="text-[10px] uppercase tracking-[0.2em] text-slate-500">{GAMES[g].era}</div>
                    <div className="mt-1 font-display text-base text-slate-100">{GAMES[g].name}</div>
                    <div className="mt-1 text-xs text-slate-500">{GAMES[g].years}</div>
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-4">
              <div className="col-span-2">
                <label className="label">Country / realm name</label>
                <input className="input" value={countryName} onChange={(e) => setCountryName(e.target.value)} placeholder="Kingdom of Denmark" />
              </div>
              <div>
                <label className="label">Tag</label>
                <input className="input font-mono" value={countryTag} onChange={(e) => setCountryTag(e.target.value)} placeholder={startingGame === 'ck3' ? 'K_DENMARK' : 'DAN'} />
              </div>
            </div>
            <div>
              <label className="label">Emblem image (optional)</label>
              <PathInput value={emblemPath} onChange={setEmblemPath} filters={[{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'svg', 'gif', 'bmp'] }]} placeholder="~/Pictures/coat-of-arms.png" />
              <div className="hint">Country name and tag are refreshed from scanned saves when they can be read.</div>
            </div>
          </div>
        )}

        {step === 2 && <ModListEditor value={mods} onChange={setMods} fromGame={startingGame} />}

        {step === 3 && (
          <div>
            <div className="mb-4 flex gap-1">
              {chain.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setPathTab(g)}
                  className={`rounded-md px-3 py-1.5 text-sm ${pathTab === g ? 'bg-ink-700 text-brass-200' : 'text-slate-400 hover:bg-ink-800'}`}
                >
                  {GAMES[g].name}
                </button>
              ))}
            </div>
            {paths[pathTab] ? (
              <GamePathForm compact value={paths[pathTab]} onChange={(v) => setPaths((p) => ({ ...p, [pathTab]: v }))} />
            ) : (
              <div className="text-sm text-slate-500">Detecting installs…</div>
            )}
            <div className="hint mt-4">Paths are shared by all campaigns and can be refined later in Settings (mod-load options, validation).</div>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-5">
            <div className="rounded-xl border border-ink-700 bg-ink-950/50 p-5">
              <div className="text-sm uppercase tracking-[0.3em] text-brass-400">{eraLabel(startingGame)}</div>
              <div className="mt-1 font-display text-4xl text-slate-50">{countryName || 'Unnamed Realm'}</div>
              <div className="mt-2 text-sm text-slate-400">
                {name}
                {countryTag && <span className="chip ml-2">{countryTag.toUpperCase()}</span>}
              </div>
              <div className="mt-4 flex flex-wrap gap-2 text-xs text-slate-400">
                {chain.map((g) => (
                  <span key={g} className="chip">
                    {GAMES[g].shortName}: {(mods[g] ?? []).length} mods · {paths[g]?.launchCommand ? 'launch ✓' : 'no launch cmd'}
                    {g !== 'hoi4' && (paths[g]?.converterPath ? ' · converter ✓' : ' · no converter')}
                  </span>
                ))}
              </div>
            </div>
            <div>
              <label className="label">Current save (optional)</label>
              <PathInput
                value={initialSave}
                onChange={setInitialSave}
                filters={[{ name: `${GAMES[startingGame].shortName} saves`, extensions: [GAMES[startingGame].saveExtension.slice(1)] }]}
                placeholder={`${paths[startingGame]?.saveDir || '~/.local/share/Paradox Interactive/…/save games'}/autosave${GAMES[startingGame].saveExtension}`}
              />
              <div className="hint">If you already started playing, link the save now and it will be scanned immediately.</div>
            </div>
          </div>
        )}
      </div>

      <div className="mt-5 flex justify-between">
        <div>
          {canCancel && (
            <button className="btn-ghost" onClick={onCancel}>
              Cancel
            </button>
          )}
        </div>
        <div className="flex gap-2">
          {step > 0 && (
            <button className="btn-secondary" onClick={() => setStep(step - 1)}>
              Back
            </button>
          )}
          {step < STEPS.length - 1 ? (
            <button className="btn-primary" disabled={!canNext} onClick={() => setStep(step + 1)}>
              Continue
            </button>
          ) : (
            <button className="btn-primary" disabled={busy} onClick={finish}>
              {busy ? 'Founding…' : 'Found mega-campaign'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
