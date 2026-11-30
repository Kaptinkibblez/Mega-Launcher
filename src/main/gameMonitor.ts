/**
 * Notice when a Paradox game is running — native or through Proton/Wine — by reading /proc.
 * Used for the "In game" indicator, per-era playtime and the convert-while-running warning.
 * Polling /proc is cheap (a few hundred tiny reads) and needs no privileges.
 */
import fs from 'node:fs';
import path from 'node:path';
import { GAME_IDS, type GameId } from '../shared/games';
import type { GameRunState } from '../shared/types';
import type { MegaDb } from './db';

/** Executable names per game (native build and Windows build under Proton). */
export const GAME_EXECUTABLES: Record<GameId, string[]> = {
  ck3: ['ck3', 'ck3.exe'],
  eu4: ['eu4', 'eu4.exe'],
  vic3: ['victoria3', 'victoria3.exe'],
  hoi4: ['hoi4', 'hoi4.exe'],
};

const BY_NAME = new Map<string, GameId>();
for (const g of GAME_IDS) for (const n of GAME_EXECUTABLES[g]) BY_NAME.set(n, g);

function read(p: string): string | null {
  try {
    return fs.readFileSync(p, 'latin1');
  } catch {
    return null;
  }
}

/** Find running games: game → lowest matching pid. */
export function scanProcesses(procRoot = '/proc', selfPid = process.pid): Map<GameId, number> {
  const found = new Map<GameId, number>();
  let entries: string[];
  try {
    entries = fs.readdirSync(procRoot);
  } catch {
    return found;
  }
  for (const e of entries) {
    if (!/^\d+$/.test(e)) continue;
    const pid = Number(e);
    if (pid === selfPid) continue;
    const comm = read(path.join(procRoot, e, 'comm'))?.trim().toLowerCase();
    if (!comm) continue;
    let game = BY_NAME.get(comm);
    // Wine/Proton: comm can be the preloader or a truncated name — check argv[0]
    if (!game && (comm.endsWith('.exe') || comm.startsWith('wine') || comm.includes('preloader') || comm.length >= 15)) {
      const argv0 = read(path.join(procRoot, e, 'cmdline'))?.split('\0')[0] ?? '';
      const base = argv0.split(/[\\/]/).pop()?.toLowerCase() ?? '';
      game = BY_NAME.get(base);
    }
    if (game && (!found.has(game) || pid < found.get(game)!)) found.set(game, pid);
  }
  return found;
}

interface Tracked {
  pid: number;
  since: string;
  campaignId: number | null;
  sessionId: number | null;
  lastTouch: number;
}

export interface MonitorOptions {
  procRoot?: string;
  intervalMs?: number;
  heartbeatMs?: number;
  /** For tests: deterministic clock. */
  now?: () => Date;
}

export class GameMonitor {
  private timer: NodeJS.Timeout | null = null;
  private running = new Map<GameId, Tracked>();
  private launched = new Map<GameId, { campaignId: number; at: number }>();
  private readonly procRoot: string;
  private readonly interval: number;
  private readonly heartbeat: number;
  private readonly now: () => Date;

  constructor(
    private db: MegaDb,
    private emit: (s: GameRunState) => void,
    opts: MonitorOptions = {},
  ) {
    this.procRoot = opts.procRoot ?? '/proc';
    this.interval = opts.intervalMs ?? 5000;
    this.heartbeat = opts.heartbeatMs ?? 60_000;
    this.now = opts.now ?? (() => new Date());
  }

  start() {
    if (this.timer || !fs.existsSync(this.procRoot)) return;
    this.tick();
    this.timer = setInterval(() => this.tick(), this.interval);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const at = this.now().toISOString();
    for (const t of this.running.values()) if (t.sessionId) this.db.endSession(t.sessionId, at);
    this.running.clear();
  }

  /** Remember which campaign launched a game so its session is attributed correctly. */
  noteLaunch(campaignId: number, game: GameId) {
    this.launched.set(game, { campaignId, at: this.now().getTime() });
  }

  isRunning(game: GameId): boolean {
    return this.running.has(game);
  }

  status(): GameRunState[] {
    return GAME_IDS.map((game) => {
      const t = this.running.get(game);
      return { game, running: !!t, pid: t?.pid ?? null, since: t?.since ?? null, campaignId: t?.campaignId ?? null };
    });
  }

  private attribute(game: GameId): number | null {
    const l = this.launched.get(game);
    // a launch within the last 12 hours wins (Steam can take a while to start a game)
    if (l && this.now().getTime() - l.at < 12 * 3600_000 && this.db.getCampaign(l.campaignId)?.currentGame === game) return l.campaignId;
    const candidates = this.db.listCampaigns().filter((c) => c.currentGame === game && c.status !== 'concluded');
    return candidates[0]?.id ?? null; // listCampaigns is ordered by most recently updated
  }

  tick() {
    const seen = scanProcesses(this.procRoot);
    const nowDate = this.now();
    const at = nowDate.toISOString();
    for (const game of GAME_IDS) {
      const pid = seen.get(game);
      const t = this.running.get(game);
      if (pid && !t) {
        const campaignId = this.attribute(game);
        const sessionId = campaignId ? this.db.startSession(campaignId, game, at) : null;
        if (campaignId) this.db.addActivity(campaignId, 'launch', `Playing ${game.toUpperCase()} (session started)`);
        const tracked: Tracked = { pid, since: at, campaignId, sessionId, lastTouch: nowDate.getTime() };
        this.running.set(game, tracked);
        this.emit({ game, running: true, pid, since: at, campaignId });
      } else if (!pid && t) {
        if (t.sessionId) this.db.endSession(t.sessionId, at);
        this.running.delete(game);
        this.emit({ game, running: false, pid: null, since: null, campaignId: t.campaignId });
      } else if (pid && t) {
        t.pid = pid;
        if (t.sessionId && nowDate.getTime() - t.lastTouch >= this.heartbeat) {
          this.db.touchSession(t.sessionId, at);
          t.lastTouch = nowDate.getTime();
        }
      }
    }
  }
}
