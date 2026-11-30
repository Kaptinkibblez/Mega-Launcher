/**
 * Extract converter release archives into the launcher's store.
 *
 * Prefers the system's libarchive `bsdtar` (part of Arch's base: handles .zip, .tar.*, .7z and
 * keeps Unix permissions), then GNU `tar` for tarballs, `unzip` for zips, `7z` for 7-Zip, and
 * finally a pure-JS zip fallback. Afterwards every ELF binary, AppImage and #! script gets its
 * executable bit, because zip archives built on Windows CI often lose it.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { resolveExecutable, sniffExecutable } from '../commandLine';
import { UserError } from '../errors';

export type ArchiveKind = 'zip' | 'tar' | '7z';

export function archiveKind(file: string): ArchiveKind | null {
  const f = file.toLowerCase();
  if (f.endsWith('.zip')) return 'zip';
  if (/\.(tar|tgz|tbz2?|txz|tar\.(gz|bz2|xz|zst))$/.test(f)) return 'tar';
  if (f.endsWith('.7z')) return '7z';
  return null;
}

function run(cmd: string, args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd, maxBuffer: 16 * 1024 * 1024 }, (err, _out, stderr) => {
      if (err) reject(new Error(`${path.basename(cmd)} failed: ${(stderr || err.message).toString().trim().slice(0, 500)}`));
      else resolve();
    });
  });
}

/** Reject paths that would escape the destination (zip-slip). */
function safeJoin(dest: string, entry: string): string {
  const target = path.resolve(dest, entry);
  if (target !== dest && !target.startsWith(dest + path.sep)) throw new UserError(`Archive entry escapes the target folder: ${entry}`);
  return target;
}

function unzipJs(file: string, dest: string) {
  const files = unzipSync(new Uint8Array(fs.readFileSync(file)));
  for (const [name, data] of Object.entries(files)) {
    const target = safeJoin(dest, name);
    if (name.endsWith('/')) {
      fs.mkdirSync(target, { recursive: true });
      continue;
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
  }
}

/** Extract `file` into the (existing, empty) directory `dest`. */
export async function extractArchive(file: string, dest: string): Promise<void> {
  const kind = archiveKind(file);
  if (!kind) throw new UserError('Unsupported archive type. Use .zip, .tar.gz/.tgz/.tar.xz or .7z.');
  const bsdtar = resolveExecutable('bsdtar');
  if (bsdtar) return run(bsdtar, ['-xf', file, '-C', dest], dest);
  if (kind === 'tar') {
    const tar = resolveExecutable('tar');
    if (!tar) throw new UserError('Neither bsdtar nor tar is installed (pacman -S libarchive).');
    return run(tar, ['-xf', file, '-C', dest], dest);
  }
  if (kind === '7z') {
    const sz = resolveExecutable('7z') ?? resolveExecutable('7za');
    if (!sz) throw new UserError('Extracting .7z needs bsdtar or 7z (pacman -S libarchive or 7zip).');
    return run(sz, ['x', '-y', `-o${dest}`, file], dest);
  }
  const unzip = resolveExecutable('unzip');
  if (unzip) return run(unzip, ['-q', '-o', file, '-d', dest], dest);
  unzipJs(file, dest);
}

/** Give every ELF / AppImage / script in the tree the user-executable bit. Returns how many were fixed. */
export function fixExecutableBits(root: string): number {
  let fixed = 0;
  const walk = (dir: string, depth: number) => {
    if (depth > 8) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (e.isFile()) {
        const kind = sniffExecutable(p);
        if (kind === 'unknown') continue;
        const mode = fs.statSync(p).mode;
        if ((mode & 0o100) === 0) {
          fs.chmodSync(p, mode | 0o755);
          fixed++;
        }
      }
    }
  };
  walk(root, 0);
  return fixed;
}

/** Recursive size in bytes (best effort). */
export function dirSize(root: string): number {
  let total = 0;
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) {
        try {
          total += fs.statSync(p).size;
        } catch {
          /* ignore */
        }
      }
    }
  };
  walk(root);
  return total;
}
