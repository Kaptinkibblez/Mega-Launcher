import { useCallback, useEffect, useRef, useState } from 'react';
import { GAMES, eraLabel, nextGame, type GameId } from '../../shared/games';
import type { ActivityEntry, Campaign, CampaignSummary, CheckItem, GameRunState, HeraldryInfo, SaveDetectedEvent, SaveSnapshot, TimelineEntry } from '../../shared/types';
import { HouseSeal, RealmEmblem } from '../components/Heraldry';
import { RealmName } from '../components/RealmName';
import { pickRealmFont } from '../../shared/realmFonts';
import { call, on } from '../lib/api';
import { basename, formatBytes, formatClock, formatDuration, tildify, timeAgo, yearOf } from '../lib/format';
import { ChainProgress } from '../components/ChainProgress';
import { Checks } from '../components/Checks';
import { ConvertModal } from '../components/ConvertModal';
import { IconArchive, IconHourglass, IconConvert, IconFile, IconFlag, IconHistory, IconPlay, IconReveal, IconScan, IconWarn } from '../components/Icons';
import { Modal } from '../components/Modal';
import { StatGrid } from '../components/StatGrid';
import { Timeline } from '../components/Timeline';
import { useToast } from '../components/Toast';

const STATUS_LABEL: Record<Campaign['status'], { text: string; cls: string }> = {
  active: { text: 'Campaign in progress', cls: 'border-emerald-800 text-emerald-300' },
  ready_to_convert: { text: 'Ready to convert', cls: 'border-brass-600 text-brass-300' },
  awaiting_save: { text: 'Awaiting first save', cls: 'border-sky-800 text-sky-300' },
  concluded: { text: 'Mega-campaign concluded', cls: 'border-brass-500 text-brass-200' },
};

const ACTIVITY_DOT: Record<ActivityEntry['kind'], string> = {
  create: 'bg-brass-400',
  launch: 'bg-emerald-400',
  convert: 'bg-violet-400',
  scan: 'bg-sky-400',
  status: 'bg-slate-400',
  error: 'bg-red-400',
};

export function Dashboard({
  campaign,
  home,
  onChanged,
  onNavigate,
  heraldry,
}: {
  campaign: Campaign;
  home: string;
  heraldry: HeraldryInfo | null;
  onChanged: () => void;
  onNavigate: (v: 'history' | 'settings' | 'converters') => void;
}) {
  const toast = useToast();
  const [snapshot, setSnapshot] = useState<SaveSnapshot | null>(null);
  const [previous, setPrevious] = useState<SaveSnapshot | null>(null);
  const [trend, setTrend] = useState<SaveSnapshot['stats'][]>([]);
  const [detected, setDetected] = useState<SaveDetectedEvent | null>(null);
  const [watch, setWatch] = useState<{ watching: boolean; dir: string | null; reason?: string } | null>(null);
  const [timeline, setTimeline] = useState<TimelineEntry[]>([]);
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [emblem, setEmblem] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [launchFailure, setLaunchFailure] = useState<{ error: string; checks: CheckItem[]; command?: string } | null>(null);
  const [showConvert, setShowConvert] = useState(false);
  const [running, setRunning] = useState<number | null>(null);
  const [summary, setSummary] = useState<CampaignSummary | null>(null);
  const [gameRun, setGameRun] = useState<GameRunState | null>(null);
  const [, setTick] = useState(0);
  const [archiving, setArchiving] = useState(false);

  const game = GAMES[campaign.currentGame];
  const next = nextGame(campaign.currentGame);

  const load = useCallback(async () => {
    const [snaps, tl, act, emb, sum] = await Promise.all([
      call('saves:snapshots', campaign.id, 25),
      call('campaigns:timeline', campaign.id),
      call('campaigns:activity', campaign.id, 12),
      call('campaigns:emblem', campaign.id),
      call('campaigns:summary', campaign.id),
    ]);
    setSummary(sum);
    const sameGame = snaps.filter((s) => s.game === campaign.currentGame);
    const latest = sameGame[0] ?? null;
    setSnapshot(latest);
    // Trend baseline: the previous scan of a *different* save (rescans of the same file show no change).
    setPrevious(sameGame.find((s) => latest && s.id !== latest.id && s.stats.fileModified !== latest.stats.fileModified) ?? null);
    // one point per distinct save (rescans of the same file don't add points), oldest → newest
    const seen = new Set<string>();
    const distinct = sameGame.filter((s) => {
      const k = `${s.savePath}|${s.stats.fileModified}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    setTrend(distinct.slice(0, 12).reverse().map((s) => s.stats));
    setTimeline(tl);
    setActivity(act);
    setEmblem(emb);
  }, [campaign.id, campaign.currentGame, campaign.emblemPath]);

  useEffect(() => {
    load().catch((e) => toast('error', 'Could not load dashboard', e.message));
  }, [load, campaign.updatedAt, toast]);

  // Is the campaign's current game running right now? (detected from /proc, native or Proton)
  useEffect(() => {
    let alive = true;
    call('games:status').then((all) => alive && setGameRun(all.find((g) => g.game === campaign.currentGame) ?? null), () => {});
    const off = on('game:status', (s) => {
      if (s.game !== campaign.currentGame) return;
      setGameRun(s);
      if (!s.running) void call('campaigns:summary', campaign.id).then(setSummary, () => {}); // playtime changed
    });
    return () => {
      alive = false;
      off();
    };
  }, [campaign.id, campaign.currentGame]);
  const inGame = !!gameRun?.running && (gameRun.campaignId === null || gameRun.campaignId === campaign.id);
  useEffect(() => {
    if (!inGame) return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [inGame]);

  const archiveNow = async () => {
    setArchiving(true);
    try {
      const a = await call('saves:archive', campaign.id);
      toast('success', 'Save archived', `${basename(a.archivedPath)}${a.gameDate ? ` · ${a.gameDate}` : ''}`);
      setSummary(await call('campaigns:summary', campaign.id));
    } catch (e) {
      toast('error', 'Could not archive', (e as Error).message);
    } finally {
      setArchiving(false);
    }
  };

  // Watch the current game's save folder while the dashboard is open.
  useEffect(() => {
    let alive = true;
    setDetected(null);
    call('saves:watch', campaign.id).then((w) => alive && setWatch(w), () => {});
    const off = on('saves:detected', (e) => {
      if (e.campaignId !== campaign.id) return;
      if (e.autoScanned) {
        setDetected(null);
        toast('success', `Auto-scanned ${basename(e.path)}`);
        onChanged();
      } else {
        setDetected(e);
      }
    });
    return () => {
      alive = false;
      off();
      void call('saves:unwatch').catch(() => {});
    };
  }, [campaign.id, campaign.currentGame, campaign.status, onChanged, toast]);

  useEffect(
    () =>
      on('game:exited', (e) => {
        if (e.campaignId !== campaign.id) return;
        setRunning(null);
        if (e.code !== 0 && e.code !== null && e.runtimeMs < 15_000) {
          toast('error', `Launch command exited with code ${e.code}`, `Output is in ${e.logPath}`);
        } else if (e.runtimeMs > 60_000) {
          // Short clean exits are launchers handing off (e.g. steam -applaunch) — not the game closing.
          toast('info', `${GAMES[e.game].shortName} closed`, 'Scan the latest save to update the command center.');
        }
      }),
    [campaign.id, toast],
  );

  const scan = async (path?: string) => {
    setScanning(true);
    setDetected(null);
    try {
      const res = await call('saves:scan', campaign.id, path);
      if (!res.ok) {
        toast('error', 'Scan failed', res.error);
        return;
      }
      const s = res.snapshot!.stats;
      toast(
        s.depth === 'metadata-only' ? 'info' : 'success',
        `Scanned ${basename(res.snapshot!.savePath)}`,
        [s.date && `In-game date ${s.date}`, `${Object.keys(s.kpis).length} stats`, res.identityUpdated && 'identity updated']
          .filter(Boolean)
          .join(' · '),
      );
      onChanged();
      await load();
    } catch (e) {
      toast('error', 'Scan failed', (e as Error).message);
    } finally {
      setScanning(false);
    }
  };

  const scanLatest = async () => {
    try {
      const p = await call('saves:latest', campaign.id);
      if (!p) {
        toast('info', 'No saves found', `No ${game.saveExtension} files in the configured save folder.`);
        return;
      }
      await scan(p);
    } catch (e) {
      toast('error', 'Could not find latest save', (e as Error).message);
    }
  };

  const chooseSave = async () => {
    const paths = await call('paths:list');
    const cfg = paths.find((p) => p.game === campaign.currentGame);
    const p = await call('dialog:open', {
      title: `Choose ${game.name} save`,
      defaultPath: campaign.currentSavePath ?? cfg?.saveDir ?? undefined,
      filters: [{ name: `${game.shortName} saves`, extensions: [game.saveExtension.slice(1)] }],
    });
    if (p) await scan(p);
  };

  const launch = async () => {
    setLaunching(true);
    try {
      const r = await call('launch:game', campaign.id);
      if (r.ok) {
        setRunning(r.pid ?? null);
        const warn = r.checks.filter((c) => c.severity === 'warning');
        toast('success', `Launching ${game.name}`, warn.length ? warn.map((w) => w.detail ?? w.label).join(' · ') : r.command);
        await load();
      } else {
        setLaunchFailure({ error: r.error ?? 'Launch failed', checks: r.checks, command: r.command });
      }
    } catch (e) {
      toast('error', 'Launch failed', (e as Error).message);
    } finally {
      setLaunching(false);
    }
  };

  const setStatus = async (status: Campaign['status']) => {
    try {
      await call('campaigns:update', campaign.id, { status });
      onChanged();
    } catch (e) {
      toast('error', 'Could not update campaign', (e as Error).message);
    }
  };

  // Ctrl+L launch · Ctrl+Shift+S scan newest save (ignored while a dialog is open or typing)
  const launchRef = useRef(launch);
  const scanLatestRef = useRef(scanLatest);
  launchRef.current = launch;
  scanLatestRef.current = scanLatest;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || document.querySelector('.fixed.inset-0')) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.key.toLowerCase() === 'l' && !e.shiftKey) {
        e.preventDefault();
        void launchRef.current();
      } else if (e.key.toLowerCase() === 's' && e.shiftKey) {
        e.preventDefault();
        void scanLatestRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const stats = snapshot?.stats ?? null;
  const realmFont = pickRealmFont(campaign.currentGame, campaign.countryTag, campaign.countryName, campaign.titleFont);
  const status = STATUS_LABEL[campaign.status];
  const ready = campaign.status === 'ready_to_convert';

  return (
    <div className="space-y-5">
      {/* ---------- hero ---------- */}
      <section className="panel relative overflow-hidden px-8 py-7">
        {/* realm colour wash + giant faded crest watermark */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background: `radial-gradient(700px 340px at 85% 20%, rgb(var(--realm-1) / 0.22), transparent 70%), radial-gradient(500px 260px at 0% 100%, rgb(var(--realm-2) / 0.10), transparent 70%)`,
          }}
        />
        {(heraldry?.coa?.image || heraldry?.flag || emblem) && (
          <img
            src={emblem ?? heraldry?.coa?.image ?? heraldry?.flag ?? undefined}
            alt=""
            className="pointer-events-none absolute -right-16 -top-24 h-[460px] w-[460px] rotate-[-8deg] object-contain opacity-[0.07] blur-[1px] saturate-50"
          />
        )}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-brass-400/60 to-transparent" />
        <div className="relative flex items-start gap-9">
          <div className="relative shrink-0">
            <RealmEmblem
              heraldry={heraldry}
              custom={emblem}
              fallbackLetter={(campaign.countryName || campaign.name).slice(0, 1).toUpperCase()}
              size={144}
            />
            {heraldry?.houseCoa && (
              <div className="absolute -bottom-6 -right-5">
                <HouseSeal coa={heraldry.houseCoa} size={64} />
              </div>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold uppercase tracking-[0.32em] text-brass-400">{eraLabel(campaign.currentGame)}</div>
            <RealmName name={campaign.countryName || 'Unnamed Realm'} font={realmFont.font} />
            <div className="mt-3 flex flex-wrap items-center gap-2.5 text-sm text-slate-400">
              {campaign.countryTag && <span className="chip text-sm text-brass-200">{campaign.countryTag}</span>}
              <span className={`chip ${status.cls}`}>{status.text}</span>
              {stats?.date && (
                <span className="chip">
                  <span className="text-slate-500">Date</span> {stats.date}
                </span>
              )}
              {stats?.playerName && (
                <span className="chip">
                  {stats.playerName}
                  {heraldry?.houseName && <span className="text-slate-500"> of House {heraldry.houseName}</span>}
                </span>
              )}
              {heraldry?.color && campaign.themeMode === 'country' && (
                <span className="chip" title={`Theme follows the realm colour (from ${heraldry.colorSource})`}>
                  <span className="h-2.5 w-2.5 rounded-full ring-1 ring-white/20" style={{ background: heraldry.color }} />
                  {heraldry.color2 && <span className="-ml-2 h-2.5 w-2.5 rounded-full ring-1 ring-white/20" style={{ background: heraldry.color2 }} />}
                  Realm colours
                </span>
              )}
              {inGame && gameRun?.since && (
                <span className="chip border-emerald-700 text-emerald-300" title="Detected running game — playtime is being recorded">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                  In game {formatClock((Date.now() - new Date(gameRun.since).getTime()) / 1000)}
                </span>
              )}
              {summary && yearOf(summary.firstDate) !== null && yearOf(summary.latestDate) !== null && yearOf(summary.latestDate)! > yearOf(summary.firstDate)! && (
                <span className="chip" title={`From ${summary.firstDate} to ${summary.latestDate}`}>
                  <IconHourglass size={12} className="text-brass-400" />
                  {yearOf(summary.firstDate)} → {yearOf(summary.latestDate)} · {yearOf(summary.latestDate)! - yearOf(summary.firstDate)!} years
                </span>
              )}
              {summary && summary.totalSeconds >= 60 && (
                <span className="chip" title={Object.entries(summary.playtime).map(([g, s]) => `${GAMES[g as GameId].shortName}: ${formatDuration(s ?? 0)}`).join(' · ')}>
                  {formatDuration(summary.totalSeconds)} played
                </span>
              )}
              <span className="text-slate-500">· {campaign.name}</span>
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-stretch gap-2.5">
            <button className="btn-primary btn-lg min-w-[220px]" title="Ctrl+L" onClick={launch} disabled={launching || campaign.status === 'concluded'}>
              <IconPlay size={18} /> {launching ? 'Launching…' : inGame || running ? 'Launch again' : 'Launch Game'}
            </button>
            {next ? (
              <button
                className={`${ready ? 'btn-primary pulse-ring' : 'btn-secondary'} btn-lg`}
                onClick={() => setShowConvert(true)}
                title={`Run the ${game.shortName} → ${GAMES[next].shortName} converter`}
              >
                <IconConvert size={18} /> Convert to {GAMES[next].shortName}
              </button>
            ) : (
              <button
                className="btn-secondary btn-lg"
                disabled={campaign.status === 'concluded'}
                onClick={() => setStatus('concluded')}
              >
                <IconFlag size={18} /> {campaign.status === 'concluded' ? 'Concluded' : 'Conclude campaign'}
              </button>
            )}
            <button className="btn-ghost btn-lg" onClick={() => onNavigate('history')}>
              <IconHistory size={18} /> View History
            </button>
          </div>
        </div>
        <div className="relative mt-7 border-t border-ink-700/70 pt-5">
          <ChainProgress campaign={campaign} />
        </div>
      </section>

      {/* ---------- new save banner ---------- */}
      {detected && !scanning && (
        <div className="panel flex items-center gap-4 border-sky-800/70 bg-sky-950/30 px-5 py-3">
          <IconScan className="shrink-0 text-sky-300" />
          <div className="min-w-0 flex-1">
            <div className="text-sm text-slate-100">New save detected</div>
            <div className="truncate font-mono text-xs text-slate-400" title={detected.path}>
              {basename(detected.path)} · written {timeAgo(detected.modified)}
            </div>
          </div>
          <button className="btn-primary py-1.5 text-sm" onClick={() => scan(detected.path)}>
            Scan now
          </button>
          <button className="btn-ghost py-1.5 text-sm" onClick={() => setDetected(null)}>
            Dismiss
          </button>
        </div>
      )}

      {/* ---------- stats ---------- */}
      <StatGrid stats={stats} previous={previous?.stats ?? null} trend={trend} />

      <div className="grid grid-cols-12 gap-5">
        {/* ---------- save panel ---------- */}
        <section className="panel relative col-span-7 overflow-hidden p-5">
          {scanning && <div className="absolute inset-x-0 top-0 h-0.5 animate-pulse bg-gradient-to-r from-transparent via-brass-400 to-transparent" />}
          <div className="flex items-center justify-between">
            <h3 className="panel-title">
              Current save
              {scanning && <span className="ml-3 normal-case tracking-normal text-brass-300">Reading save…</span>}
            </h3>
            <div className="flex gap-1.5">
              <button className="btn-ghost px-2.5 py-1.5 text-xs" onClick={chooseSave} disabled={scanning}>
                <IconFile size={15} /> Choose…
              </button>
              <button className="btn-ghost px-2.5 py-1.5 text-xs" title="Ctrl+Shift+S" onClick={scanLatest} disabled={scanning}>
                <IconScan size={15} /> Scan latest
              </button>
              <button
                className="btn-ghost px-2.5 py-1.5 text-xs"
                onClick={() => scan()}
                disabled={scanning || !campaign.currentSavePath}
              >
                Rescan
              </button>
              {campaign.currentSavePath && (
                <button
                  className="btn-ghost px-2.5 py-1.5 text-xs"
                  onClick={archiveNow}
                  disabled={archiving}
                  title="Keep a copy of this save in the launcher's archive (games recycle autosave slots)"
                >
                  <IconArchive size={15} /> {archiving ? 'Archiving…' : 'Archive'}
                </button>
              )}
              {campaign.currentSavePath && (
                <button
                  className="btn-ghost px-2.5 py-1.5 text-xs"
                  onClick={() => call('shell:reveal', campaign.currentSavePath!).catch((e) => toast('error', 'Reveal failed', e.message))}
                >
                  <IconReveal size={15} />
                </button>
              )}
            </div>
          </div>
          {campaign.currentSavePath ? (
            <div className="mt-3">
              <div className="selectable truncate font-mono text-[15px] text-slate-100" title={campaign.currentSavePath}>
                {basename(campaign.currentSavePath)}
              </div>
              <div className="selectable truncate font-mono text-xs text-slate-500" title={campaign.currentSavePath}>
                {tildify(campaign.currentSavePath.slice(0, campaign.currentSavePath.length - basename(campaign.currentSavePath).length - 1), home)}
              </div>
              {stats ? (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <span className="chip">{stats.format === 'binary' ? 'Binary / ironman' : stats.format === 'text' ? 'Plaintext' : 'Unknown format'}</span>
                  {stats.compressed && <span className="chip">Compressed</span>}
                  <span className={`chip ${stats.depth === 'full' ? 'text-emerald-300' : stats.depth === 'partial' ? 'text-amber-300' : 'text-slate-400'}`}>
                    {stats.depth === 'full' ? 'Full stats' : stats.depth === 'partial' ? 'Partial stats' : 'Metadata only'}
                  </span>
                  <span className="chip">{formatBytes(stats.fileSize)}</span>
                  {stats.gameVersion && <span className="chip">v{stats.gameVersion}</span>}
                  <span className="chip">Parsed in {stats.parseMs} ms</span>
                  <span className="chip">Scanned {timeAgo(snapshot!.timestamp)}</span>
                </div>
              ) : (
                <div className="mt-3 text-sm text-slate-500">Not scanned yet — hit Rescan to read stats.</div>
              )}
              {stats?.warnings.length ? (
                <ul className="mt-3 space-y-1">
                  {stats.warnings.map((w, i) => (
                    <li key={i} className="flex gap-2 text-xs text-amber-300/90">
                      <IconWarn size={14} className="mt-px shrink-0" /> {w}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : (
            <div className="mt-4 rounded-lg border border-dashed border-ink-600 p-5 text-center text-sm text-slate-400">
              {campaign.status === 'awaiting_save'
                ? `Start ${game.name} with the converted mod, make a save, then use “Scan latest”.`
                : 'No save linked yet. Choose a save file or scan the newest one from your save folder.'}
            </div>
          )}
          {stats && stats.extra.length > 0 && (
            <div className="mt-4 grid grid-cols-3 gap-x-6 gap-y-1.5 border-t border-ink-700/70 pt-4">
              {stats.extra.map((e) => (
                <div key={e.label} className="flex justify-between text-sm">
                  <span className="text-slate-500">{e.label}</span>
                  <span className="font-mono text-slate-200">{e.value}</span>
                </div>
              ))}
            </div>
          )}
          <div className="mt-4 flex items-center justify-between gap-4 border-t border-ink-700/70 pt-4 text-xs">
            <span className="flex min-w-0 items-center gap-2 text-slate-500" title={watch?.dir ?? undefined}>
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${watch?.watching ? 'bg-emerald-400' : 'bg-slate-600'}`} />
              <span className="truncate">
                {watch?.watching ? 'Watching save folder for new saves' : `Not watching: ${watch?.reason ?? '…'}`}
              </span>
            </span>
            <label className="flex shrink-0 cursor-pointer items-center gap-2 text-slate-400">
              <input
                type="checkbox"
                className="accent-brass-500"
                checked={campaign.autoScan}
                onChange={async (e) => {
                  try {
                    await call('campaigns:update', campaign.id, { autoScan: e.target.checked });
                    onChanged();
                  } catch (err) {
                    toast('error', 'Could not update campaign', (err as Error).message);
                  }
                }}
              />
              Auto-scan new saves
            </label>
          </div>
          <div className="mt-3 flex items-center justify-between border-t border-ink-700/70 pt-4">
            <div className="text-xs text-slate-500">
              {ready
                ? 'Marked finished — run the converter when you are ready.'
                : next
                  ? `When your ${game.shortName} campaign is over, mark it finished to stage the conversion.`
                  : 'Final game of the chain.'}
            </div>
            {next && campaign.status !== 'concluded' && (
              <button className="btn-secondary py-1.5 text-xs" onClick={() => setStatus(ready ? 'active' : 'ready_to_convert')}>
                <IconFlag size={14} /> {ready ? 'Resume playing' : `Mark ${game.shortName} finished`}
              </button>
            )}
          </div>
        </section>

        {/* ---------- timeline + activity ---------- */}
        <section className="col-span-5 space-y-5">
          <div className="panel p-5">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="panel-title">Timeline</h3>
              <button className="text-xs text-brass-400 hover:text-brass-300" onClick={() => onNavigate('history')}>
                Full history →
              </button>
            </div>
            <Timeline entries={timeline} compact activeIdentity={stats?.identity ?? null} recaps={summary?.eras} />
          </div>
          <div className="panel p-5">
            <h3 className="panel-title mb-3">Recent activity</h3>
            {activity.length === 0 ? (
              <div className="text-sm text-slate-500">Nothing yet.</div>
            ) : (
              <ul className="space-y-2">
                {activity.map((a) => (
                  <li key={a.id} className="flex items-start gap-2.5 text-sm">
                    <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${ACTIVITY_DOT[a.kind]}`} />
                    <span className="min-w-0 flex-1 truncate text-slate-300" title={a.message}>
                      {a.message}
                    </span>
                    <span className="shrink-0 text-xs text-slate-600">{timeAgo(a.timestamp)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>

      {showConvert && (
        <ConvertModal
          campaign={campaign}
          onClose={() => {
            setShowConvert(false);
            onChanged();
          }}
          onConverted={onChanged}
          onOpenSettings={(managed) => {
            setShowConvert(false);
            onNavigate(managed ? 'converters' : 'settings');
          }}
        />
      )}
      {launchFailure && (
        <Modal
          title="Could not launch"
          subtitle={game.name}
          onClose={() => setLaunchFailure(null)}
          footer={
            <>
              <button className="btn-secondary" onClick={() => setLaunchFailure(null)}>
                Close
              </button>
              <button
                className="btn-primary"
                onClick={() => {
                  setLaunchFailure(null);
                  onNavigate('settings');
                }}
              >
                Open settings
              </button>
            </>
          }
        >
          <div className="mb-4 rounded-lg border border-red-900 bg-red-950/40 p-3 text-sm text-red-200">{launchFailure.error}</div>
          <Checks checks={launchFailure.checks} />
        </Modal>
      )}
    </div>
  );
}
