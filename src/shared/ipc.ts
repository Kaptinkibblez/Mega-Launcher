import type { GameId } from './games';
import type {
  ActivityEntry,
  CampaignSummary,
  ArchivedSave,
  GameRunState,
  PlaytimeByGame,
  ConverterDetails,
  ConverterStoreInfo,
  ManagedConverter,
  HeraldryInfo,
  HeraldryRequest,
  BackupInfo,
  SaveDetectedEvent,
  Campaign,
  CampaignInput,
  CampaignPatch,
  CheckItem,
  ConversionPreflight,
  ConversionRun,
  ConversionStartOptions,
  ConverterFinishedEvent,
  ConverterOutputEvent,
  DetectedDefaults,
  FileDialogOptions,
  GamePathConfig,
  LaunchResult,
  SaveSnapshot,
  ScanResult,
  SystemInfo,
  TimelineEntry,
} from './types';

/**
 * Every request/response channel between renderer and main.
 * Key = channel name, value = [args tuple, return type].
 */
export interface IpcContract {
  'campaigns:list': [[], Campaign[]];
  'campaigns:get': [[id: number], Campaign | null];
  'campaigns:create': [[input: CampaignInput], Campaign];
  'campaigns:update': [[id: number, patch: CampaignPatch], Campaign];
  'campaigns:delete': [[id: number], void];
  'campaigns:emblem': [[id: number], string | null];
  'campaigns:timeline': [[id: number], TimelineEntry[]];
  'campaigns:activity': [[id: number, limit?: number], ActivityEntry[]];

  'paths:list': [[], GamePathConfig[]];
  'paths:save': [[config: GamePathConfig], GamePathConfig];
  'paths:detect': [[], DetectedDefaults];
  'paths:validate': [[game: GameId], CheckItem[]];

  'launch:game': [[campaignId: number], LaunchResult];
  'launch:preview': [[campaignId: number], { command: string | null; checks: CheckItem[] }];

  'convert:preflight': [[campaignId: number], ConversionPreflight];
  'convert:start': [[campaignId: number, opts: ConversionStartOptions], { runId: number }];
  'convert:cancel': [[runId: number], boolean];
  'convert:runs': [[campaignId: number], ConversionRun[]];

  'saves:scan': [[campaignId: number, savePath?: string], ScanResult];
  'saves:latest': [[campaignId: number], string | null];
  'saves:snapshots': [[campaignId: number, limit?: number], SaveSnapshot[]];
  'saves:archive': [[campaignId: number], ArchivedSave];
  'saves:archived': [[campaignId: number], ArchivedSave[]];
  'games:status': [[], GameRunState[]];
  'campaigns:playtime': [[id: number], PlaytimeByGame];
  'campaigns:summary': [[id: number], CampaignSummary];
  'campaigns:exportChronicle': [[id: number], string | null];
  'saves:watch': [[campaignId: number], { watching: boolean; dir: string | null; reason?: string }];
  'saves:unwatch': [[], void];

  'dialog:open': [[opts: FileDialogOptions], string | null];
  'shell:reveal': [[path: string], void];
  'system:info': [[], SystemInfo];
  'heraldry:resolve': [[req: HeraldryRequest], HeraldryInfo];

  'converters:info': [[], ConverterStoreInfo];
  'converters:import': [[source: string], ManagedConverter];
  'converters:installBundled': [[name: string], ManagedConverter];
  'converters:download': [[fromGame: GameId], ManagedConverter];
  'converters:remove': [[id: number], void];
  'converters:select': [[game: GameId, id: number | null], void];
  'converters:details': [[id: number, campaignId: number | null], ConverterDetails];
  'converters:overrides': [[id: number, overrides: Record<string, string>, campaignId: number | null], ConverterDetails];
  'converters:wine': [[], { configured: string | null; detected: string | null; ready: boolean }];
  'converters:setWine': [[winePath: string | null], { configured: string | null; detected: string | null; ready: boolean }];
  'converters:prepareWine': [[], { ok: boolean; log: string }];
  'system:backup': [[], BackupInfo];
  'system:backups': [[], BackupInfo[]];
}

export type IpcChannel = keyof IpcContract;
export type IpcArgs<C extends IpcChannel> = IpcContract[C][0];
export type IpcResult<C extends IpcChannel> = IpcContract[C][1];

/** Push events main → renderer. */
export interface IpcEvents {
  'convert:output': ConverterOutputEvent;
  'convert:finished': ConverterFinishedEvent;
  'saves:detected': SaveDetectedEvent;
  'converters:progress': { stage: string; received?: number; total?: number };
  'game:status': GameRunState;
  'game:exited': { campaignId: number; game: GameId; code: number | null; signal: string | null; runtimeMs: number; logPath: string };
}
export type IpcEventName = keyof IpcEvents;

export interface MegaApi {
  invoke<C extends IpcChannel>(channel: C, ...args: IpcArgs<C>): Promise<IpcResult<C>>;
  on<E extends IpcEventName>(event: E, cb: (payload: IpcEvents[E]) => void): () => void;
  /** Absolute path of a file dropped onto the window (Electron removed File.path). */
  pathForFile(file: unknown): string;
}

/** Errors thrown in main are serialized with this prefix so the renderer can show a clean message. */
export const USER_ERROR_PREFIX = 'MEGA_USER_ERROR::';
