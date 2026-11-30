import { USER_ERROR_PREFIX } from '../shared/ipc';

/** An error whose message is safe and meaningful to show directly in the UI. */
export class UserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UserError';
  }
}

/** Convert anything thrown into an Error that survives Electron IPC serialization. */
export function toIpcError(err: unknown): Error {
  if (err instanceof UserError) return new Error(USER_ERROR_PREFIX + err.message);
  const e = err as NodeJS.ErrnoException;
  if (e && typeof e === 'object' && typeof e.code === 'string') {
    return new Error(USER_ERROR_PREFIX + describeFsError(e));
  }
  return err instanceof Error ? err : new Error(String(err));
}

export function describeFsError(e: NodeJS.ErrnoException, subject?: string): string {
  const target = subject ?? e.path ?? 'file';
  switch (e.code) {
    case 'ENOENT':
      return `Not found: ${target}`;
    case 'EACCES':
    case 'EPERM':
      return `Permission denied: ${target}. Check ownership and that the file is executable (chmod +x).`;
    case 'ENOEXEC':
      return `${target} is not a valid executable. Scripts need a shebang line (e.g. #!/bin/sh).`;
    case 'ENOTDIR':
      return `A path component is not a directory: ${target}`;
    case 'EISDIR':
      return `Expected a file but found a directory: ${target}`;
    default:
      return `${e.code}: ${e.message}`;
  }
}
