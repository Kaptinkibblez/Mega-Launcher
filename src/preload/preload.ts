import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import type { IpcChannel, IpcEventName, MegaApi } from '../shared/ipc';

const CHANNELS: IpcChannel[] = [
  'campaigns:list',
  'campaigns:get',
  'campaigns:create',
  'campaigns:update',
  'campaigns:delete',
  'campaigns:emblem',
  'campaigns:timeline',
  'campaigns:activity',
  'paths:list',
  'paths:save',
  'paths:detect',
  'paths:validate',
  'launch:game',
  'launch:preview',
  'convert:preflight',
  'convert:start',
  'convert:cancel',
  'convert:runs',
  'saves:scan',
  'saves:latest',
  'saves:snapshots',
  'saves:watch',
  'saves:archive',
  'saves:archived',
  'games:status',
  'campaigns:playtime',
  'campaigns:summary',
  'campaigns:exportChronicle',
  'saves:unwatch',
  'dialog:open',
  'shell:reveal',
  'system:info',
  'heraldry:resolve',
  'converters:info',
  'converters:import',
  'converters:installBundled',
  'converters:download',
  'converters:remove',
  'converters:select',
  'converters:details',
  'converters:overrides',
  'converters:wine',
  'converters:setWine',
  'converters:prepareWine',
  'system:backup',
  'system:backups',
];
const EVENTS: IpcEventName[] = ['convert:output', 'convert:finished', 'saves:detected', 'converters:progress', 'game:status', 'game:exited'];

const api: MegaApi = {
  invoke(channel, ...args) {
    if (!CHANNELS.includes(channel)) return Promise.reject(new Error(`Blocked IPC channel ${channel}`));
    return ipcRenderer.invoke(channel, ...args);
  },
  on(event, cb) {
    if (!EVENTS.includes(event)) throw new Error(`Blocked IPC event ${event}`);
    const listener = (_e: IpcRendererEvent, payload: unknown) => cb(payload as never);
    ipcRenderer.on(event, listener);
    return () => ipcRenderer.removeListener(event, listener);
  },
  pathForFile(file) {
    try {
      return webUtils.getPathForFile(file as File);
    } catch {
      return '';
    }
  },
};

contextBridge.exposeInMainWorld('mega', api);
