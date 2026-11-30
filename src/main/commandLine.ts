/**
 * POSIX-style command line handling, without invoking a shell.
 *
 * Users paste commands such as:
 *   steam -applaunch 236850 -continuelastsave
 *   PROTON_LOG=1 "/home/me/.steam/steam/steamapps/common/Proton - Experimental/proton" run victoria3.exe
 *   Exec=env SteamAppId=394360 /opt/hoi4/hoi4 %U        (straight out of a .desktop file)
 *   ~/converters/CK3ToEU4/CK3ToEU4Converter
 *
 * We tokenize with sh-like quoting rules, strip .desktop field codes, expand ~ and $VARS,
 * substitute {placeholders} per token (so paths with spaces never need escaping) and
 * then spawn the program directly. No shell = no injection via save names or mod paths.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CheckItem, ResolvedCommand } from '../shared/types';

export class CommandParseError extends Error {}

/**
 * `$` that must stay literal (single-quoted or backslash-escaped). It is swapped for a
 * private-use character during tokenizing and restored after variable expansion.
 */
const LITERAL_DOLLAR = '\uE000';
const protectDollars = (s: string) => s.replace(/\$/g, LITERAL_DOLLAR);
export const restoreDollars = (s: string) => s.split(LITERAL_DOLLAR).join('$');

interface Token {
  text: string;
  /** true when any part of the token was quoted — quoted tokens are never treated as VAR=value */
  quoted: boolean;
  /** true when the token starts with an unquoted ~ */
  tilde: boolean;
}

/** Split a command string into tokens using POSIX shell quoting rules (no globbing, no expansion yet). */
export function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let cur = '';
  let inToken = false;
  let quoted = false;
  let tilde = false;
  let i = 0;
  const push = () => {
    if (inToken) tokens.push({ text: cur, quoted, tilde });
    cur = '';
    inToken = false;
    quoted = false;
    tilde = false;
  };
  while (i < input.length) {
    const ch = input[i];
    if (ch === '\\') {
      // backslash-newline is a line continuation
      if (input[i + 1] === '\n') {
        i += 2;
        continue;
      }
      if (i + 1 < input.length) {
        cur += protectDollars(input[i + 1]);
        inToken = true;
        i += 2;
        continue;
      }
      i++;
      continue;
    }
    if (ch === "'") {
      const end = input.indexOf("'", i + 1);
      if (end < 0) throw new CommandParseError('Unterminated single quote in command');
      cur += protectDollars(input.slice(i + 1, end));
      inToken = true;
      quoted = true;
      i = end + 1;
      continue;
    }
    if (ch === '"') {
      i++;
      inToken = true;
      quoted = true;
      let closed = false;
      while (i < input.length) {
        const c = input[i];
        if (c === '\\' && i + 1 < input.length && '"\\$`\n'.includes(input[i + 1])) {
          if (input[i + 1] !== '\n') cur += protectDollars(input[i + 1]);
          i += 2;
          continue;
        }
        if (c === '"') {
          closed = true;
          i++;
          break;
        }
        // keep $VAR inside double quotes for later expansion
        cur += c;
        i++;
      }
      if (!closed) throw new CommandParseError('Unterminated double quote in command');
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      push();
      i++;
      continue;
    }
    if (ch === '#' && !inToken) break; // comment
    if (!inToken && ch === '~') tilde = true;
    cur += ch;
    inToken = true;
    i++;
  }
  push();
  return tokens;
}

/** Shell-quote a single argument for display (and copy-paste into a terminal). */
export function shellQuote(arg: string): string {
  if (arg === '') return "''";
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(arg)) return arg;
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

export function displayCommand(env: Record<string, string>, file: string, args: string[]): string {
  const envPart = Object.entries(env).map(([k, v]) => `${k}=${shellQuote(v)}`);
  return [...envPart, shellQuote(file), ...args.map(shellQuote)].join(' ');
}

const DESKTOP_FIELD_CODE = /^%[fFuUdDnNickvm]$/;

function expandVars(s: string, env: NodeJS.ProcessEnv): string {
  return s.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (_m, a, b) => env[a ?? b] ?? '');
}

export function expandHome(p: string): string {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

export type PlaceholderValues = Record<string, string | string[] | undefined>;

/**
 * Substitute {placeholder} tokens. A token that is exactly a list placeholder (e.g. `{mods}`)
 * expands into multiple arguments; otherwise list values are joined with spaces.
 * Unknown placeholders are left untouched so users can pass literal braces.
 */
export function substitute(text: string, values: PlaceholderValues): string[] {
  const exact = /^\{([a-z_]+)\}$/.exec(text);
  if (exact && exact[1] in values) {
    const v = values[exact[1]];
    if (Array.isArray(v)) return v;
    return [v ?? ''];
  }
  return [
    text.replace(/\{([a-z_]+)\}/g, (m, key: string) => {
      if (!(key in values)) return m;
      const v = values[key];
      return Array.isArray(v) ? v.join(' ') : (v ?? '');
    }),
  ];
}

/** If the command is a path to a .desktop file, return its Exec= line. */
export function readDesktopExec(file: string): string | null {
  try {
    const text = fs.readFileSync(file, 'utf8');
    let inEntry = false;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (line.startsWith('[')) inEntry = line === '[Desktop Entry]';
      else if (inEntry && line.startsWith('Exec=')) return line.slice(5);
    }
  } catch {
    /* fall through */
  }
  return null;
}

export interface BuildOptions {
  values: PlaceholderValues;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}

/**
 * Turn a user-supplied command string into something spawn() can run directly.
 * Throws CommandParseError for malformed input.
 */
export function buildCommand(command: string, opts: BuildOptions): ResolvedCommand {
  const env = opts.env ?? process.env;
  let cmd = command.trim();
  if (!cmd) throw new CommandParseError('No command configured');
  if (cmd.startsWith('Exec=')) cmd = cmd.slice(5);

  // A bare path to a .desktop launcher: use its Exec line.
  const maybeDesktop = expandHome(cmd);
  if (maybeDesktop.endsWith('.desktop') && !/\s/.test(cmd) && fs.existsSync(maybeDesktop)) {
    const exec = readDesktopExec(maybeDesktop);
    if (!exec) throw new CommandParseError(`No Exec= line found in ${maybeDesktop}`);
    cmd = exec;
  }

  const tokens = tokenize(cmd).filter((t) => t.quoted || !DESKTOP_FIELD_CODE.test(t.text));
  const envOverrides: Record<string, string> = {};
  const words: string[] = [];
  let seenProgram = false;
  for (let idx = 0; idx < tokens.length; idx++) {
    const t = tokens[idx];
    // leading VAR=value assignments (and `env VAR=value prog` from .desktop files)
    if (!seenProgram && !t.quoted && t.text === 'env' && words.length === 0) {
      const next = tokens[idx + 1];
      if (next && /^[A-Za-z_][A-Za-z0-9_]*=/.test(next.text)) continue;
    }
    if (!seenProgram && /^[A-Za-z_][A-Za-z0-9_]*=/.test(t.text) && !t.text.startsWith('=')) {
      const eq = t.text.indexOf('=');
      const key = t.text.slice(0, eq);
      const val = expandVars(t.text.slice(eq + 1), { ...env, ...envOverrides });
      envOverrides[key] = restoreDollars(substitute(t.tilde ? expandHome(val) : val, opts.values).join(' '));
      continue;
    }
    seenProgram = true;
    let text = expandVars(t.text, { ...env, ...envOverrides });
    if (t.tilde) text = expandHome(text);
    words.push(...substitute(restoreDollars(text), opts.values));
  }
  // Steam's %command% has no meaning outside Steam launch options.
  const filtered = words.filter((w) => w !== '%command%');
  if (filtered.length === 0 || !filtered[0]) throw new CommandParseError('Command has no program to run');
  const [file, ...args] = filtered;
  const cwd = opts.cwd ? expandHome(opts.cwd) : os.homedir();
  return { env: envOverrides, file, args, cwd, display: displayCommand(envOverrides, file, args) };
}

/** Locate a program the way execvp would. Returns null if not found. */
export function resolveExecutable(file: string, envPath = process.env.PATH ?? ''): string | null {
  if (file.includes('/')) return path.resolve(expandHome(file));
  for (const dir of envPath.split(':')) {
    if (!dir) continue;
    const candidate = path.join(dir, file);
    try {
      const st = fs.statSync(candidate);
      if (st.isFile()) return candidate;
    } catch {
      /* keep looking */
    }
  }
  return null;
}

/** Read the first bytes to tell scripts/AppImages/ELF apart for friendlier diagnostics. */
export function sniffExecutable(file: string): 'elf' | 'appimage' | 'script' | 'unknown' {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(16);
    fs.readSync(fd, buf, 0, 16, 0);
    fs.closeSync(fd);
    if (buf[0] === 0x7f && buf.toString('latin1', 1, 4) === 'ELF') {
      // AppImage type 2 magic: 'AI' 0x02 at offset 8
      if (buf[8] === 0x41 && buf[9] === 0x49 && (buf[10] === 0x01 || buf[10] === 0x02)) return 'appimage';
      return 'elf';
    }
    if (buf[0] === 0x23 && buf[1] === 0x21) return 'script';
  } catch {
    /* ignore */
  }
  return 'unknown';
}

/** Checks that the program exists, is a regular file, and has the executable bit for this user. */
export function checkExecutable(file: string, label = 'Program'): CheckItem[] {
  const checks: CheckItem[] = [];
  const resolved = resolveExecutable(file);
  if (!resolved) {
    checks.push({ ok: false, label: `${label} found on PATH`, detail: `“${file}” is not on PATH (${process.env.PATH ?? ''})` });
    return checks;
  }
  let st: fs.Stats;
  try {
    st = fs.statSync(resolved);
  } catch {
    checks.push({ ok: false, label: `${label} exists`, detail: `Not found: ${resolved}` });
    return checks;
  }
  if (!st.isFile()) {
    checks.push({ ok: false, label: `${label} is a file`, detail: `${resolved} is a directory` });
    return checks;
  }
  checks.push({ ok: true, label: `${label} exists`, detail: resolved });
  try {
    fs.accessSync(resolved, fs.constants.X_OK);
    checks.push({ ok: true, label: `${label} is executable` });
  } catch {
    const kind = sniffExecutable(resolved);
    const hint = kind === 'script' ? 'scripts need +x too' : kind === 'appimage' ? 'AppImages need +x' : 'missing +x';
    checks.push({
      ok: false,
      label: `${label} is executable`,
      detail: `${hint} — run: chmod +x ${shellQuote(resolved)}`,
    });
    return checks;
  }
  const kind = sniffExecutable(resolved);
  if (kind === 'appimage') {
    const fuse = ['/usr/lib/libfuse.so.2', '/usr/lib64/libfuse.so.2', '/usr/lib/x86_64-linux-gnu/libfuse.so.2'].some((p) =>
      fs.existsSync(p),
    );
    if (!fuse) {
      checks.push({
        ok: true,
        severity: 'warning',
        label: 'AppImage runtime (FUSE 2)',
        detail: 'libfuse.so.2 not found — install `fuse2` (pacman -S fuse2) or set APPIMAGE_EXTRACT_AND_RUN=1',
      });
    }
  }
  return checks;
}
