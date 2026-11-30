import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { GAMES } from '../shared/games';
import type { Campaign } from '../shared/types';
import { call, hasBridge } from './lib/api';
import { IconCommand, IconFlag, IconHistory, IconPlus, IconSettings } from './components/Icons';
import { useToast } from './components/Toast';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Campaigns } from './pages/Campaigns';
import { Dashboard } from './pages/Dashboard';
import { History } from './pages/History';
import { Settings } from './pages/Settings';
import { Wizard } from './pages/Wizard';

type View = 'dashboard' | 'history' | 'campaigns' | 'settings' | 'wizard';

const ACTIVE_KEY = 'mega.activeCampaign';

function readActive(): number | null {
  try {
    const v = Number(localStorage.getItem(ACTIVE_KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

function NavButton({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: ReactNode; label: string }) {
  return (
    <button
      onClick={onClick}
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

  const active = campaigns.find((c) => c.id === activeId) ?? null;
  const noCampaigns = campaigns.length === 0;
  const effectiveView: View = noCampaigns && view !== 'settings' ? 'wizard' : view;

  return (
    <div className="flex h-full">
      <aside className="flex w-60 shrink-0 flex-col border-r border-ink-800 bg-ink-950/80 px-3 py-5">
        <div className="mb-7 px-3">
          <div className="font-display text-lg font-semibold tracking-[0.2em] text-brass-300">MEGA</div>
          <div className="-mt-1 text-[10px] uppercase tracking-[0.42em] text-slate-500">Launcher</div>
        </div>
        <nav className="space-y-1">
          <NavButton active={effectiveView === 'dashboard'} onClick={() => setView('dashboard')} icon={<IconCommand />} label="Command Center" />
          <NavButton active={effectiveView === 'history'} onClick={() => setView('history')} icon={<IconHistory />} label="History" />
          <NavButton active={effectiveView === 'campaigns'} onClick={() => setView('campaigns')} icon={<IconFlag />} label="Campaigns" />
          <NavButton active={effectiveView === 'settings'} onClick={() => setView('settings')} icon={<IconSettings />} label="Settings" />
        </nav>

        {campaigns.length > 0 && (
          <div className="mt-8">
            <div className="mb-2 px-3 text-[10px] uppercase tracking-[0.25em] text-slate-600">Active campaign</div>
            <select
              className="input text-sm"
              value={activeId ?? ''}
              onChange={(e) => {
                setActiveId(Number(e.target.value));
                if (view === 'wizard') setView('dashboard');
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
          <button className="btn-secondary w-full" onClick={() => setView('wizard')}>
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
            onCancel={() => setView('dashboard')}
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
            onChanged={refresh}
            onNavigate={(v) => setView(v)}
          />
        )}
        {effectiveView === 'history' && active && <History campaign={active} />}
        {effectiveView === 'campaigns' && (
          <Campaigns campaigns={campaigns} activeId={activeId} onSelect={setActiveId} onNew={() => setView('wizard')} onChanged={refresh} />
        )}
        {effectiveView === 'settings' && <Settings initialGame={active?.currentGame} />}
        </ErrorBoundary>
      </main>
    </div>
  );
}
