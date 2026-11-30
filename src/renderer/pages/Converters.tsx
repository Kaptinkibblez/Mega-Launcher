import { useCallback, useEffect, useState } from 'react';
import { GAMES, nextGame, type GameId } from '../../shared/games';
import type { ConverterDetails, ConverterStoreInfo, ManagedConverter } from '../../shared/types';
import { call, on } from '../lib/api';
import { formatBytes, formatDateTime, tildify } from '../lib/format';
import { IconConvert, IconFile, IconFolder, IconReveal, IconTrash, IconWarn } from '../components/Icons';
import { Modal } from '../components/Modal';
import { PathInput } from '../components/PathInput';
import { useToast } from '../components/Toast';

const STEPS: GameId[] = ['ck3', 'eu4', 'vic3'];
const SOURCE_LABEL: Record<ManagedConverter['source'], string> = { bundled: 'Bundled', imported: 'Imported', downloaded: 'Downloaded' };

export function Converters({ campaignId, home, onOpenSettings }: { campaignId: number | null; home: string; onOpenSettings: () => void }) {
  const toast = useToast();
  const [info, setInfo] = useState<ConverterStoreInfo | null>(null);
  const [wine, setWine] = useState<{ configured: string | null; detected: string | null; ready: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [wineDraft, setWineDraft] = useState('');
  const [busy, setBusy] = useState<{ stage: string; received?: number; total?: number } | null>(null);
  const [details, setDetails] = useState<ConverterDetails | null>(null);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [confirmDownload, setConfirmDownload] = useState<GameId | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<ManagedConverter | null>(null);

  const load = useCallback(async () => {
    const [i, w] = await Promise.all([call('converters:info'), call('converters:wine')]);
    setInfo(i);
    setWine(w);
    setWineDraft(w.configured ?? '');
  }, []);

  useEffect(() => {
    load().catch((e) => toast('error', 'Could not load converters', e.message));
    return on('converters:progress', (p) => setBusy((b) => (b ? p : b)));
  }, [load, toast]);

  const run = async (label: string, fn: () => Promise<ManagedConverter>) => {
    setBusy({ stage: label });
    try {
      const c = await fn();
      toast('success', `Installed ${c.name}${c.version ? ` ${c.version}` : ''}`, `${GAMES[c.fromGame].shortName} → ${GAMES[c.toGame].shortName}`);
      await load();
    } catch (e) {
      toast('error', 'Install failed', (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const importArchive = async () => {
    const p = await call('dialog:open', {
      title: 'Choose a converter release archive',
      filters: [{ name: 'Converter archives', extensions: ['zip', 'gz', 'tgz', 'xz', '7z', 'zst', 'bz2'] }],
    });
    if (p) await run('Importing archive', () => call('converters:import', p));
  };
  const importFolder = async () => {
    const p = await call('dialog:open', { title: 'Choose an extracted converter folder', directory: true });
    if (p) await run('Copying converter folder', () => call('converters:import', p));
  };

  const openDetails = async (c: ManagedConverter) => {
    try {
      const d = await call('converters:details', c.id, campaignId);
      setDetails(d);
      setOverrides({ ...c.overrides });
    } catch (e) {
      toast('error', 'Could not read converter', (e as Error).message);
    }
  };

  const saveOverrides = async () => {
    if (!details) return;
    try {
      const d = await call('converters:overrides', details.converter.id, overrides, campaignId);
      setDetails(d);
      toast('success', 'Converter settings saved');
      await load();
    } catch (e) {
      toast('error', 'Could not save', (e as Error).message);
    }
  };

  const select = async (game: GameId, id: number | null) => {
    try {
      await call('converters:select', game, id);
      await load();
    } catch (e) {
      toast('error', 'Could not select converter', (e as Error).message);
    }
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (busy) return;
    const files = Array.from(e.dataTransfer.files);
    if (!files.length) return;
    for (const f of files) {
      const p = window.mega?.pathForFile(f) ?? '';
      if (!p) {
        toast('error', 'Could not read the dropped item', f.name);
        continue;
      }
      await run(`Importing ${f.name}`, () => call('converters:import', p));
    }
  };

  const prepareWine = async () => {
    setPreparing(true);
    setBusy({ stage: 'Initialising the Wine prefix…' });
    try {
      const r = await call('converters:prepareWine');
      if (r.ok) toast('success', 'Wine is ready', 'Conversions will start immediately now.');
      else toast('error', 'Wine setup failed', r.log.split('\n').filter(Boolean).slice(-3).join(' · ') || 'See the terminal output.');
      setWine(await call('converters:wine'));
    } catch (e) {
      toast('error', 'Wine setup failed', (e as Error).message);
    } finally {
      setPreparing(false);
      setBusy(null);
    }
  };

  if (!info) return <div className="text-sm text-slate-500">Loading converter store…</div>;
  const anyWindows = info.converters.some((c) => c.exe.toLowerCase().endsWith('.exe'));

  return (
    <div
      className="relative space-y-5"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={onDrop}
    >
      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-ink-950/80 backdrop-blur-sm">
          <div className="rounded-2xl border-2 border-dashed border-brass-400 px-16 py-12 text-center">
            <div className="font-display text-2xl text-brass-200">Drop to install</div>
            <div className="mt-1 text-sm text-slate-400">Converter release archives (.zip, .tar.gz, .7z) or extracted folders</div>
          </div>
        </div>
      )}
      <div className="flex items-end justify-between gap-6">
        <div>
          <h1 className="font-display text-3xl text-slate-100">Converters</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-400">
            Converters live inside the launcher’s own store and are run for you: Mega Launcher writes their{' '}
            <code>configuration.txt</code> from your campaign, runs the backend, and installs the converted mod into the next game.
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button className="btn-secondary" onClick={importFolder} disabled={!!busy}>
            <IconFolder size={16} /> Import folder…
          </button>
          <button className="btn-primary" onClick={importArchive} disabled={!!busy}>
            <IconFile size={16} /> Import archive…
          </button>
        </div>
      </div>

      {busy && (
        <div className="panel flex items-center gap-4 border-brass-700/60 px-5 py-3">
          <span className="h-2 w-2 animate-pulse rounded-full bg-brass-400" />
          <span className="text-sm text-slate-200">{busy.stage}</span>
          {busy.total ? (
            <div className="ml-auto flex w-72 items-center gap-3">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink-700">
                <div className="h-full bg-brass-400 transition-all" style={{ width: `${Math.min(100, ((busy.received ?? 0) / busy.total) * 100)}%` }} />
              </div>
              <span className="font-mono text-xs text-slate-400">
                {formatBytes(busy.received ?? 0)} / {formatBytes(busy.total)}
              </span>
            </div>
          ) : null}
        </div>
      )}

      <div className="grid grid-cols-3 gap-5">
        {STEPS.map((from) => {
          const to = nextGame(from)!;
          const installed = info.converters.filter((c) => c.fromGame === from);
          const bundled = info.bundled.filter((b) => b.fromGame === from && !b.installed);
          const selected = info.selected[from] ?? null;
          return (
            <section key={from} className="panel flex flex-col p-5">
              <div className="flex items-center gap-2 font-display text-xl text-slate-100">
                {GAMES[from].shortName} <IconConvert className="text-brass-400" /> {GAMES[to].shortName}
              </div>
              <div className="text-xs text-slate-500">
                {GAMES[from].era} → {GAMES[to].era}
              </div>

              <div className="mt-4 flex-1 space-y-2">
                {installed.length === 0 && (
                  <div className="rounded-lg border border-dashed border-ink-600 p-4 text-center text-sm text-slate-500">No converter installed for this step.</div>
                )}
                {installed.map((c) => (
                  <div
                    key={c.id}
                    className={`rounded-lg border p-3 transition ${selected === c.id ? 'border-brass-500/80 bg-ink-800 shadow-glow' : 'border-ink-700 bg-ink-950/40'}`}
                  >
                    <label className="flex cursor-pointer items-start gap-3">
                      <input type="radio" className="mt-1 accent-brass-500" checked={selected === c.id} onChange={() => select(from, c.id)} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm text-slate-100">
                          {c.name} <span className="text-slate-400">{c.version}</span>
                        </span>
                        <span className="mt-1 flex flex-wrap gap-1.5">
                          <span className="chip">{SOURCE_LABEL[c.source]}</span>
                          <span className="chip">{c.exe.toLowerCase().endsWith('.exe') ? 'Windows build · Wine' : 'Native Linux'}</span>
                          <span className="chip">{formatBytes(c.sizeBytes)}</span>
                        </span>
                        <span className="mt-1 block text-[11px] text-slate-600">Installed {formatDateTime(c.installedAt)}</span>
                      </span>
                    </label>
                    <div className="mt-2 flex justify-end gap-1">
                      <button className="btn-ghost px-2 py-1 text-xs" onClick={() => openDetails(c)}>
                        Configure
                      </button>
                      <button className="btn-ghost px-2 py-1 text-xs" onClick={() => call('shell:reveal', c.exe).catch(() => {})} title="Show in folder">
                        <IconReveal size={14} />
                      </button>
                      <button className="btn-ghost px-2 py-1 text-xs hover:text-red-300" onClick={() => setConfirmRemove(c)} title="Remove">
                        <IconTrash size={14} />
                      </button>
                    </div>
                  </div>
                ))}
                <label className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm ${selected === null ? 'border-brass-500/60' : 'border-ink-700'}`}>
                  <input type="radio" className="accent-brass-500" checked={selected === null} onChange={() => select(from, null)} />
                  <span className="text-slate-300">Custom command</span>
                  <button className="ml-auto text-xs text-brass-400 hover:text-brass-300" onClick={onOpenSettings}>
                    Settings →
                  </button>
                </label>
              </div>

              <div className="mt-4 space-y-2 border-t border-ink-700/70 pt-4">
                {bundled.map((b) => (
                  <button key={b.name} className="btn-primary w-full text-xs" disabled={!!busy} onClick={() => run(`Installing ${b.name}`, () => call('converters:installBundled', b.name))}>
                    Install bundled {b.name}
                  </button>
                ))}
                <button className="btn-secondary w-full text-xs" disabled={!!busy} onClick={() => setConfirmDownload(from)}>
                  Download latest from GitHub…
                </button>
              </div>
            </section>
          );
        })}
      </div>

      <div className="grid grid-cols-2 gap-5">
        <section className="panel p-5">
          <h3 className="panel-title mb-3">Wine for Windows builds</h3>
          <p className="text-sm text-slate-400">
            The community converters publish Windows builds. They run through Wine in a private prefix inside the store, so nothing
            touches your other Wine setups.
          </p>
          <div className={`mt-3 flex items-center gap-2 text-sm ${wine?.detected || wine?.configured ? 'text-emerald-300' : anyWindows ? 'text-red-300' : 'text-slate-400'}`}>
            {!(wine?.detected || wine?.configured) && <IconWarn size={16} />}
            {wine?.configured ? `Using ${wine.configured}` : wine?.detected ? `Detected: ${wine.detected}` : 'No Wine found — sudo pacman -S wine (needs [multilib]) or install Proton in Steam.'}
          </div>
          {(wine?.detected || wine?.configured) && (
            <div className="mt-2 flex items-center justify-between gap-3 rounded-lg border border-ink-700 bg-ink-950/50 px-3 py-2 text-sm">
              <span className={wine.ready ? 'text-emerald-300' : 'text-slate-400'}>
                {wine.ready ? 'Private Wine prefix is ready.' : 'Private Wine prefix not prepared yet — the first conversion would set it up.'}
              </span>
              <button className="btn-secondary shrink-0 py-1.5 text-xs" disabled={preparing || !!busy} onClick={prepareWine}>
                {preparing ? 'Preparing…' : wine.ready ? 'Re-prepare' : 'Prepare Wine'}
              </button>
            </div>
          )}
          <div className="mt-3 flex gap-2">
            <div className="flex-1">
              <PathInput value={wineDraft} onChange={setWineDraft} placeholder="Automatic (system wine, then Proton’s wine)" />
            </div>
            <button
              className="btn-secondary"
              onClick={async () => {
                try {
                  setWine(await call('converters:setWine', wineDraft.trim() || null));
                  toast('success', wineDraft.trim() ? 'Wine path saved' : 'Using automatic Wine detection');
                } catch (e) {
                  toast('error', 'Invalid Wine path', (e as Error).message);
                }
              }}
            >
              Save
            </button>
          </div>
        </section>
        <section className="panel space-y-2 p-5 text-sm text-slate-400">
          <h3 className="panel-title mb-1">Store</h3>
          <div className="flex items-center gap-2 font-mono text-xs text-slate-300">
            {tildify(info.storeDir, home)}
            <button className="text-slate-500 hover:text-brass-300" onClick={() => call('shell:reveal', info.storeDir).catch(() => {})}>
              <IconReveal size={14} />
            </button>
          </div>
          <p>
            Drag a release onto this page, or import the <code>.zip</code> exactly as downloaded (e.g. <code>EU4ToVic3-…-win-x64.zip</code>), or a native Linux build you
            compiled with the repo’s <code>build_linux.sh</code>. Archives go through{' '}
            {info.tools.bsdtar ? 'bsdtar' : info.tools.unzip ? 'unzip' : 'the built-in unzipper'}
            {!info.tools.sevenZip && !info.tools.bsdtar && ' (.7z needs libarchive or 7zip)'}.
          </p>
          <p>Packaged builds can ship converters inside the launcher — see “All-in-one builds” in the README.</p>
        </section>
      </div>

      {details && (
        <Modal
          wide
          title={`${details.converter.name} ${details.converter.version}`}
          subtitle={`${GAMES[details.converter.fromGame].name} → ${GAMES[details.converter.toGame].name} · configuration the launcher will write`}
          onClose={() => setDetails(null)}
          footer={
            <>
              <button className="btn-secondary" onClick={() => setOverrides({})}>
                Reset overrides
              </button>
              <button className="btn-primary" onClick={saveOverrides}>
                Save overrides
              </button>
            </>
          }
        >
          {details.warnings.map((w) => (
            <div key={w} className="mb-3 flex gap-2 rounded-lg border border-amber-800/60 bg-amber-950/30 p-3 text-sm text-amber-200">
              <IconWarn size={16} className="mt-0.5 shrink-0" /> {w}
            </div>
          ))}
          <table className="w-full text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="py-2 pr-3 font-medium">Setting</th>
                <th className="py-2 pr-3 font-medium">Value</th>
                <th className="w-[34%] py-2 font-medium">Override</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-800">
              {details.fields.map((f) => (
                <tr key={f.key} className="align-top">
                  <td className="py-2 pr-3">
                    <div className="text-slate-200">{f.label}</div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {f.key}
                      {f.mandatory && <span className="text-brass-400"> · required</span>}
                    </div>
                  </td>
                  <td className="py-2 pr-3">
                    <div className={`selectable break-all font-mono text-xs ${f.value ? 'text-slate-300' : 'text-red-300'}`}>{f.value || 'not set'}</div>
                    <span className={`text-[10px] uppercase tracking-wider ${f.source === 'missing' ? 'text-red-400' : f.source === 'override' ? 'text-brass-300' : 'text-slate-600'}`}>
                      {f.source}
                    </span>
                  </td>
                  <td className="py-2">
                    {f.choices?.length && f.kind === 'option' ? (
                      <select className="input py-1.5 text-xs" value={overrides[f.key] ?? ''} onChange={(e) => setOverrides({ ...overrides, [f.key]: e.target.value })}>
                        <option value="">(default)</option>
                        {f.choices.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        className="input py-1.5 font-mono text-xs"
                        placeholder="(automatic)"
                        value={overrides[f.key] ?? ''}
                        onChange={(e) => setOverrides({ ...overrides, [f.key]: e.target.value })}
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="label mt-5">configuration.txt preview{campaignId ? ' (for the active campaign)' : ''}</div>
          <pre className="selectable max-h-60 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-ink-700 bg-black/70 p-3 font-mono text-xs text-slate-300">
            {details.configPreview}
          </pre>
        </Modal>
      )}

      {confirmDownload && (
        <Modal
          title="Download from GitHub?"
          subtitle={`${GAMES[confirmDownload].shortName} → ${GAMES[nextGame(confirmDownload)!].shortName}`}
          onClose={() => setConfirmDownload(null)}
          footer={
            <>
              <button className="btn-secondary" onClick={() => setConfirmDownload(null)}>
                Cancel
              </button>
              <button
                className="btn-primary"
                onClick={() => {
                  const g = confirmDownload;
                  setConfirmDownload(null);
                  void run('Contacting GitHub', () => call('converters:download', g));
                }}
              >
                Download
              </button>
            </>
          }
        >
          <p className="text-sm text-slate-300">
            This is the only feature that goes online. Mega Launcher fetches the latest release of the community converter from
            github.com/ParadoxGameConverters, prefers a Linux build if one exists, and otherwise uses the Windows <code>win-x64.zip</code>{' '}
            (run through Wine). The download is typically 25–55 MB.
          </p>
        </Modal>
      )}

      {confirmRemove && (
        <Modal
          title="Remove converter?"
          subtitle={`${confirmRemove.name} ${confirmRemove.version}`}
          onClose={() => setConfirmRemove(null)}
          footer={
            <>
              <button className="btn-secondary" onClick={() => setConfirmRemove(null)}>
                Keep
              </button>
              <button
                className="btn-danger"
                onClick={async () => {
                  const c = confirmRemove;
                  setConfirmRemove(null);
                  try {
                    await call('converters:remove', c.id);
                    toast('success', `Removed ${c.name}`);
                    await load();
                  } catch (e) {
                    toast('error', 'Remove failed', (e as Error).message);
                  }
                }}
              >
                Remove
              </button>
            </>
          }
        >
          <p className="text-sm text-slate-300">
            Deletes <code className="break-all">{tildify(confirmRemove.dir, home)}</code> from the store. Mods it already produced stay in your
            game’s mod folder.
          </p>
        </Modal>
      )}
    </div>
  );
}
