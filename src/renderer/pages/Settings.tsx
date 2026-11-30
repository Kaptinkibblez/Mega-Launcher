import { useEffect, useState } from 'react';
import { GAMES, GAME_IDS, type GameId } from '../../shared/games';
import type { BackupInfo, CheckItem, GamePathConfig, SystemInfo } from '../../shared/types';
import { call } from '../lib/api';
import { useUnsavedChanges } from '../lib/unsaved';
import { formatBytes, formatDateTime, tildify } from '../lib/format';
import { Checks } from '../components/Checks';
import { GamePathForm } from '../components/GamePathForm';
import { IconReveal, IconWand } from '../components/Icons';
import { useToast } from '../components/Toast';

type Tab = GameId | 'system';

export function Settings({ initialGame }: { initialGame?: GameId }) {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>(initialGame ?? 'ck3');
  const [configs, setConfigs] = useState<Record<string, GamePathConfig>>({});
  const [saved, setSaved] = useState<Record<string, string>>({});
  const [checks, setChecks] = useState<Record<string, CheckItem[]>>({});
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [backups, setBackups] = useState<BackupInfo[]>([]);

  useEffect(() => {
    call('paths:list').then((list) => {
      const m: Record<string, GamePathConfig> = {};
      const s: Record<string, string> = {};
      for (const c of list) {
        m[c.game] = c;
        s[c.game] = JSON.stringify(c);
      }
      setConfigs(m);
      setSaved(s);
    });
    call('system:info').then(setInfo);
    call('system:backups').then(setBackups);
  }, []);

  const dirty = (g: GameId) => !!configs[g] && JSON.stringify(configs[g]) !== saved[g];
  useUnsavedChanges('settings', GAME_IDS.some(dirty));

  const save = async (g: GameId) => {
    try {
      const res = await call('paths:save', configs[g]);
      setConfigs((c) => ({ ...c, [g]: res }));
      setSaved((s) => ({ ...s, [g]: JSON.stringify(res) }));
      const v = await call('paths:validate', g);
      setChecks((c) => ({ ...c, [g]: v }));
      toast('success', `${GAMES[g].name} settings saved`);
    } catch (e) {
      toast('error', 'Save failed', (e as Error).message);
    }
  };

  const detect = async () => {
    const d = await call('paths:detect');
    let filled = 0;
    setConfigs((prev) => {
      const next = { ...prev };
      for (const g of GAME_IDS) {
        const det = d.games[g];
        if (!det || !next[g]) continue;
        const cur = { ...next[g] };
        for (const k of ['installPath', 'saveDir', 'userDir', 'launchCommand'] as const) {
          if (!cur[k] && det[k]) {
            cur[k] = det[k] as string;
            filled++;
          }
        }
        next[g] = cur;
      }
      return next;
    });
    toast(
      'info',
      d.steamRoots.length ? `Steam found at ${d.steamRoots.join(', ')}` : 'No Steam install found',
      `Filled empty fields where possible (${filled}). Review and save each game.`,
    );
  };

  const backupNow = async () => {
    try {
      const b = await call('system:backup');
      setBackups(await call('system:backups'));
      toast('success', 'Backup written', b.path.split('/').pop());
    } catch (e) {
      toast('error', 'Backup failed', (e as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="font-display text-3xl text-slate-100">Settings</h1>
          <p className="mt-1 text-sm text-slate-400">Game installs, launch commands and converters — shared by every campaign.</p>
        </div>
        <button className="btn-secondary" onClick={detect}>
          <IconWand size={16} /> Auto-detect Steam paths
        </button>
      </div>

      <div className="flex gap-1 border-b border-ink-700">
        {[...GAME_IDS, 'system' as const].map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`-mb-px border-b-2 px-4 py-2.5 text-sm transition ${
              tab === t ? 'border-brass-400 text-brass-200' : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            {t === 'system' ? 'System' : GAMES[t].name}
            {t !== 'system' && dirty(t) && <span className="ml-1.5 text-brass-400">•</span>}
          </button>
        ))}
      </div>

      {tab !== 'system' && configs[tab] && (
        <div className="grid grid-cols-12 gap-5">
          <div className="panel col-span-8 p-6">
            <GamePathForm value={configs[tab]} onChange={(v) => setConfigs((c) => ({ ...c, [tab]: v }))} />
            <div className="mt-6 flex justify-end gap-2">
              <button
                className="btn-ghost"
                disabled={!dirty(tab)}
                onClick={() => setConfigs((c) => ({ ...c, [tab]: JSON.parse(saved[tab]) }))}
              >
                Revert
              </button>
              <button className="btn-primary" onClick={() => save(tab)}>
                Save {GAMES[tab].shortName}
              </button>
            </div>
          </div>
          <div className="col-span-4 space-y-5">
            <div className="panel p-5">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="panel-title">Validation</h3>
                <button
                  className="text-xs text-brass-400 hover:text-brass-300"
                  onClick={async () => setChecks({ ...checks, [tab]: await call('paths:validate', tab) })}
                >
                  Re-check
                </button>
              </div>
              {checks[tab] ? <Checks checks={checks[tab]} /> : <div className="text-sm text-slate-500">Save or re-check to validate paths.</div>}
            </div>
            <div className="panel space-y-2 p-5 text-xs leading-relaxed text-slate-400">
              <h3 className="panel-title mb-1">Linux notes</h3>
              <p>
                <span className="text-slate-200">Steam:</span> <code>steam -applaunch {GAMES[tab].steamAppId}</code> hands off to your
                running Steam client, which handles Proton and DLC.
              </p>
              <p>
                <span className="text-slate-200">Native:</span>{' '}
                {GAMES[tab].nativeBinary ? (
                  <>
                    the Linux build lives at <code>{GAMES[tab].nativeBinary}</code> inside the install folder.
                  </>
                ) : (
                  <>{GAMES[tab].name} ships no Linux build — use Steam or Proton.</>
                )}
              </p>
              <p>
                <span className="text-slate-200">Converters:</span> most community converters read <code>configuration.txt</code> from
                their working directory, so arguments can often stay empty.
              </p>
            </div>
          </div>
        </div>
      )}

      {tab === 'system' && info && (
        <div className="panel max-w-3xl p-6">
          <dl className="grid grid-cols-[180px_1fr] gap-y-2.5 text-sm">
            {(
              [
                ['Database', info.dbPath],
                ['Logs', info.logsDir],
                ['Backups', info.backupsDir],
                ['User data', info.userDataDir],
                ['Installed as', { 'arch-package': 'Arch package (/opt/mega-launcher)', appimage: 'AppImage', packaged: 'Packaged build', development: 'Development (npm run dev)' }[info.installKind]],
                ['Executable', info.executable],
                ['Platform', `${info.platform} / ${info.arch}`],
                ['App version', info.appVersion],
                ['Electron', info.electronVersion],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-slate-500">{k}</dt>
                <dd className="selectable flex items-center gap-2 break-all font-mono text-[13px] text-slate-200">
                  {tildify(v, info.home)}
                  {(k === 'Database' || k === 'Logs' || k === 'User data' || k === 'Backups') && (
                    <button className="text-slate-500 hover:text-brass-300" onClick={() => call('shell:reveal', v).catch(() => {})}>
                      <IconReveal size={14} />
                    </button>
                  )}
                </dd>
              </div>
            ))}
          </dl>
          <div className="mt-6 border-t border-ink-700 pt-5">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h3 className="panel-title">Database backups</h3>
                <p className="mt-1 text-xs text-slate-500">
                  A snapshot is taken automatically once a day and before every schema upgrade; the newest 10 are kept.
                </p>
              </div>
              <button className="btn-secondary shrink-0" onClick={backupNow}>
                Back up now
              </button>
            </div>
            {backups.length === 0 ? (
              <div className="text-sm text-slate-500">No backups yet.</div>
            ) : (
              <ul className="space-y-1">
                {backups.map((b) => (
                  <li key={b.path} className="flex items-center gap-3 text-sm">
                    <span className="w-44 shrink-0 text-slate-400">{formatDateTime(b.createdAt)}</span>
                    <span className="selectable min-w-0 flex-1 truncate font-mono text-xs text-slate-500" title={b.path}>
                      {b.path.split('/').pop()}
                    </span>
                    <span className="font-mono text-xs text-slate-500">{formatBytes(b.size)}</span>
                    <button className="text-slate-500 hover:text-brass-300" onClick={() => call('shell:reveal', b.path).catch(() => {})}>
                      <IconReveal size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-4 text-xs text-slate-500">
              To restore, quit Mega Launcher and copy a backup over <code>{tildify(info.dbPath, info.home)}</code>.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
