import { USER_ERROR_PREFIX, type IpcArgs, type IpcChannel, type IpcEventName, type IpcEvents, type IpcResult, type MegaApi } from '../../shared/ipc';

declare global {
  interface Window {
    mega?: MegaApi;
  }
}

export const hasBridge = () => typeof window !== 'undefined' && !!window.mega;

/** Strip Electron's "Error invoking remote method …" wrapper down to the useful message. */
export function cleanError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  const i = msg.indexOf(USER_ERROR_PREFIX);
  if (i >= 0) return msg.slice(i + USER_ERROR_PREFIX.length);
  return msg.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

export async function call<C extends IpcChannel>(channel: C, ...args: IpcArgs<C>): Promise<IpcResult<C>> {
  if (!window.mega) throw new Error('Launcher bridge unavailable — run inside Electron.');
  try {
    return await window.mega.invoke(channel, ...args);
  } catch (e) {
    throw new Error(cleanError(e));
  }
}

export function on<E extends IpcEventName>(event: E, cb: (p: IpcEvents[E]) => void): () => void {
  if (!window.mega) return () => {};
  return window.mega.on(event, cb);
}
