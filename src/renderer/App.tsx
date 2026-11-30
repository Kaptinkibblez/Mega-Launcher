import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { GAMES } from '../shared/games';
import type { Campaign, SaveIdentity, TimelineEntry } from '../shared/types';
import { applyTheme } from './lib/theme';
import { useUnsavedApi } from './lib/unsaved';
import { Modal } from './components/Modal';
import { MiniCrest, useHeraldry } from './components/Heraldry';
import { call, hasBridge } from './lib/api';
import { IconCommand, IconConvert, IconFlag, IconHistory, IconPlus, IconSettings } from './components/Icons';
import { Converters } from './pages/Converters';
import { useToast } from './components/Toast';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Campaigns } from './pages/Campaigns';
import { Dashboard } from './pages/Dashboard';
import { History } from './pages/History';
import { Settings } from './pages/Settings';
import { Wizard } from './pages/Wizard';

type View = 'dashboard' | 'history' | 'campaigns' | 'converters' | 'settings' | 'wizard';

const ACTIVE_KEY = 'mega.activeCampaign';

function readActive(): number | null {
  try {
    const v = Number(localStorage.getItem(ACTIVE_KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

function NavButton({ active, onClick, icon, label, shortcut }: { active: boolean; onClick: () => void; icon: ReactNode; label: string; shortcut?: string }) {
  return (
    <button
      onClick={onClick}
      title={shortcut}
      className={`group flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition ${
        active ? 'bg-ink-800 text-brass-200 shadow-[inset_2px_0_0_#d4a53c]' : 'text-slate-400 hover:bg-ink-850 hover:text-slate-100'
      }`}
    >
      <span className={active ? 'text-brass-400' : 'text-slate-500 group-hover:text-slate-300'}>{icon}</span>
      {label}
    </button>
  );
}

export default function App() {
  const toast = useToast();
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [activeId, setActiveId] = useState<number | null>(readActive());
  const [view, setView] = useState<View>('dashboard');
  const [home, setHome] = useState('');
  const [identity, setIdentity] = useState<SaveIdentity | null>(null);
  const unsaved = useUnsavedApi();
  const [pendingNav, setPendingNav] = useState<(() => void) | null>(null);

  /** Run a navigation, asking first if a page holds unsaved edits. */
  const guard = useCallback(
    (fn: () => void) => {
      if (unsaved.isDirty()) setPendingNav(() => fn);
      else fn();
    },
    [unsaved],
  );
  const go = useCallback((v: View) => guard(() => setView(v)), [guard]);

  // Ctrl+1…6 jump between sections
  useEffect(() => {
    const order: View[] = ['dashboard', 'history', 'campaigns', 'converters', 'settings', 'wizard'];
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.shiftKey || document.querySelector('.fixed.inset-0')) return;
      const n = Number(e.key);
      if (n >= 1 && n <= order.length) {
        e.preventDefault();
        go(order[n - 1]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go]);

  const active = campaigns?.find((c) => c.id === activeId) ?? null;

  // Identity (colours, arms) from the newest scan of the current game.
  useEffect(() => {
    if (!active) {
      setIdentity(null);
      return;
    }
    let alive = true;
    call('saves:snapshots', active.id, 5)
      .then((snaps) => {
        if (!alive) return;
        const snap = snaps.find((s) => s.game === active.currentGame);
        setIdentity(snap?.stats.identity ?? null);
      })
      .catch(() => alive && setIdentity(null));
    return () => {
      alive = false;
    };
  }, [active?.id, active?.currentGame, active?.updatedAt]);

  const heraldry = useHeraldry(active?.id, active?.currentGame, active?.countryTag, identity, active?.mods);

  // Colours carry over from the previous era until the new game provides its own.
  const [prevEra, setPrevEra] = useState<TimelineEntry | null>(null);
  useEffect(() => {
    if (!active) return setPrevEra(null);
    let alive = true;
    call('campaigns:timeline', active.id)
      .then((tl) => alive && setPrevEra([...tl].reverse().find((t) => t.status === 'completed') ?? null))
      .catch(() => alive && setPrevEra(null));
    return () => {
      alive = false;
    };
  }, [active?.id, active?.currentGame]);
  const prevHeraldry = useHeraldry(
    heraldry && !heraldry.color && prevEra ? active?.id : null,
    prevEra?.game,
    prevEra?.countryTag,
    prevEra?.finalStats?.identity ?? null,
  );
  const realmColor = heraldry?.color ?? prevHeraldry?.color ?? null;
  const realmColor2 = heraldry?.color ? heraldry.color2 : (prevHeraldry?.color2 ?? null);

  // Window title names the realm and era (shows in the taskbar / alt-tab).
  useEffect(() => {
    document.title = active ? `${active.countryName || active.name} · ${GAMES[active.currentGame].era} — Mega Launcher` : 'Mega Launcher';
  }, [active?.countryName, active?.name, active?.currentGame]);

  // Dress the whole launcher in the realm's colours.
  useEffect(() => {
    if (!active || active.themeMode === 'classic') {
      applyTheme(null);
      return;
    }
    const accent = active.themeMode === 'custom' ? active.themeColor : realmColor;
    applyTheme(accent, realmColor ?? accent, realmColor2);
  }, [active?.id, active?.themeMode, active?.themeColor, realmColor, realmColor2]);

  const refresh = useCallback(async () => {
    try {
      const list = await call('campaigns:list');
      setCampaigns(list);
      setActiveId((cur) => (cur && list.some((c) => c.id === cur) ? cur : (list[0]?.id ?? null)));
    } catch (e) {
      toast('error', 'Could not load campaigns', (e as Error).message);
      setCampaigns([]);
    }
  }, [toast]);

  useEffect(() => {
    if (!hasBridge()) return;
    void refresh();
    call('system:info').then((i) => setHome(i.home), () => {});
  }, [refresh]);

  useEffect(() => {
    try {
      if (activeId) localStorage.setItem(ACTIVE_KEY, String(activeId));
    } catch {
      /* storage unavailable */
    }
  }, [activeId]);

  if (!hasBridge()) {
    return (
      <div className="flex h-full items-center justify-center text-slate-400">
        The launcher bridge is unavailable. Start the app with <code className="mx-1 text-brass-300">npm run dev</code> inside Electron.
      </div>
    );
  }
  if (campaigns === null) {
    return <div className="flex h-full items-center justify-center font-display text-xl tracking-widest text-brass-400/70">LOADING…</div>;
  }

  const noCampaigns = campaigns.length === 0;
  const effectiveView: View = noCampaigns && view !== 'settings' && view !== 'converters' ? 'wizard' : view;

  return (
    <div className="flex h-full">
      <aside className="flex w-60 shrink-0 flex-col border-r border-ink-800 bg-ink-950/80 px-3 py-5">
        <div className="mb-7 px-3">
          <div className="font-display text-lg font-semibold tracking-[0.2em] text-brass-300">MEGA</div>
          <div className="-mt-1 text-[10px] uppercase tracking-[0.42em] text-slate-500">Launcher</div>
        </div>
        <nav className="space-y-1">
          <NavButton active={effectiveView === 'dashboard'} onClick={() => go('dashboard')} icon={<IconCommand />} label="Command Center" shortcut="Ctrl+1" />
          <NavButton active={effectiveView === 'history'} onClick={() => go('history')} icon={<IconHistory />} label="History" shortcut="Ctrl+2" />
          <NavButton active={effectiveView === 'campaigns'} onClick={() => go('campaigns')} icon={<IconFlag />} label="Campaigns" shortcut="Ctrl+3" />
          <NavButton active={effectiveView === 'converters'} onClick={() => go('converters')} icon={<IconConvert />} label="Converters" shortcut="Ctrl+4" />
          <NavButton active={effectiveView === 'settings'} onClick={() => go('settings')} icon={<IconSettings />} label="Settings" shortcut="Ctrl+5" />
        </nav>

        {campaigns.length > 0 && (
          <div className="mt-8">
            <div className="mb-2 px-3 text-[10px] uppercase tracking-[0.25em] text-slate-600">Active campaign</div>
            {active && (
              <div className="mb-3 flex items-center gap-3 px-3">
                <MiniCrest heraldry={heraldry} letter={(active.countryName || active.name).slice(0, 1)} size={30} />
                <div className="min-w-0">
                  <div className="truncate font-display text-sm text-slate-100">{active.countryName || 'Unnamed Realm'}</div>
                  <div className="truncate text-[10px] uppercase tracking-[0.2em] text-brass-400/80">{GAMES[active.currentGame].era}</div>
                </div>
              </div>
            )}
            <select
              className="input text-sm"
              value={activeId ?? ''}
              onChange={(e) => {
                const id = Number(e.target.value);
                guard(() => {
                  setActiveId(id);
                  if (view === 'wizard') setView('dashboard');
                });
              }}
            >
              {campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} — {GAMES[c.currentGame].shortName}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="mt-auto space-y-3">
          <button className="btn-secondary w-full" onClick={() => go('wizard')}>
            <IconPlus size={16} /> New campaign
          </button>
          <div className="px-3 text-[10px] leading-relaxed text-slate-600">CK3 → EU4 → Vic3 → HOI4 · offline · local SQLite</div>
        </div>
      </aside>

      <main className="min-w-0 flex-1 overflow-y-auto px-8 py-7">
        <ErrorBoundary key={`${effectiveView}-${activeId}`} onReset={refresh}>
        {effectiveView === 'wizard' && (
          <Wizard
            canCancel={!noCampaigns}
            onCancel={() => go('dashboard')}
            onCreated={async (c) => {
              await refresh();
              setActiveId(c.id);
              setView('dashboard');
            }}
          />
        )}
        {effectiveView === 'dashboard' && active && (
          <Dashboard
            key={active.id}
            campaign={active}
            home={home}
            heraldry={heraldry}
            onChanged={refresh}
            onNavigate={(v) => go(v)}
          />
        )}
        {effectiveView === 'history' && active && <History campaign={active} />}
        {effectiveView === 'campaigns' && (
          <Campaigns campaigns={campaigns} activeId={activeId} onSelect={(id) => guard(() => setActiveId(id))} onNew={() => go('wizard')} onChanged={refresh} heraldry={heraldry} />
        )}
        {effectiveView === 'settings' && <Settings initialGame={active?.currentGame} />}
        {effectiveView === 'converters' && <Converters campaignId={active?.id ?? null} home={home} onOpenSettings={() => go('settings')} />}
        </ErrorBoundary>
      </main>
      {pendingNav && (
        <Modal
          title="Discard unsaved changes?"
          onClose={() => setPendingNav(null)}
          footer={
            <>
              <button className="btn-secondary" onClick={() => setPendingNav(null)}>
                Keep editing
              </button>
              <button
                className="btn-danger"
                onClick={() => {
                  const fn = pendingNav;
                  setPendingNav(null);
                  unsaved.clear();
                  fn();
                }}
              >
                Discard
              </button>
            </>
          }
        >
          <p className="text-sm text-slate-300">This page has edits that haven’t been saved yet.</p>
        </Modal>
      )}
    </div>
  );
}
