import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCommand, checkExecutable, shellQuote, substitute, tokenize } from '../src/main/commandLine';

describe('tokenize', () => {
  it('follows POSIX quoting', () => {
    expect(tokenize(`a "b c" 'd e' f\\ g "h\\"i"`).map((t) => t.text)).toEqual(['a', 'b c', 'd e', 'f g', 'h"i']);
  });
  it('rejects unterminated quotes', () => {
    expect(() => tokenize('"abc')).toThrow(/Unterminated/);
  });
});

describe('buildCommand', () => {
  const values = { save: '/home/u/saves/My Save.eu4', mods: ['mod/a.mod', 'mod/b c.mod'], install: '/games/eu4' };

  it('handles steam -applaunch', () => {
    const r = buildCommand('steam -applaunch 236850 -continuelastsave', { values });
    expect(r.file).toBe('steam');
    expect(r.args).toEqual(['-applaunch', '236850', '-continuelastsave']);
  });

  it('parses env assignments and Proton paths with spaces', () => {
    const r = buildCommand(
      'PROTON_LOG=1 STEAM_COMPAT_DATA_PATH="$HOME/.steam/steam/steamapps/compatdata/529340" "/opt/Proton - Experimental/proton" run victoria3.exe',
      { values, env: { HOME: '/home/u' } },
    );
    expect(r.env).toEqual({ PROTON_LOG: '1', STEAM_COMPAT_DATA_PATH: '/home/u/.steam/steam/steamapps/compatdata/529340' });
    expect(r.file).toBe('/opt/Proton - Experimental/proton');
    expect(r.args).toEqual(['run', 'victoria3.exe']);
  });

  it('substitutes placeholders without shell injection and expands {mods}', () => {
    const r = buildCommand('{install}/eu4 --save {save} {mods}', { values });
    expect(r.file).toBe('/games/eu4/eu4');
    expect(r.args).toEqual(['--save', '/home/u/saves/My Save.eu4', 'mod/a.mod', 'mod/b c.mod']);
  });

  it('strips .desktop field codes and env prefix', () => {
    const r = buildCommand('Exec=env SteamAppId=394360 /opt/hoi4/hoi4 %U', { values });
    expect(r.env).toEqual({ SteamAppId: '394360' });
    expect(r.file).toBe('/opt/hoi4/hoi4');
    expect(r.args).toEqual([]);
  });

  it('expands $VARS except inside single quotes or after a backslash', () => {
    const r = buildCommand(`prog "$HOME/a" '$HOME/b' \\$HOME/c X=1`, { values, env: { HOME: '/h' } });
    expect(r.args).toEqual(['/h/a', '$HOME/b', '$HOME/c', 'X=1']);
    const e = buildCommand(`PASS='p$w' prog`, { values, env: {} });
    expect(e.env).toEqual({ PASS: 'p$w' });
  });

  it('expands ~', () => {
    const r = buildCommand('~/bin/game', { values });
    expect(r.file).toBe(path.join(os.homedir(), 'bin/game'));
  });

  it('reads Exec from a .desktop file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mega-desk-'));
    const f = path.join(dir, 'eu4.desktop');
    fs.writeFileSync(f, '[Desktop Entry]\nName=EU4\nExec=steam steam://rungameid/236850\n[Desktop Action x]\nExec=nope\n');
    const r = buildCommand(f, { values });
    expect(r.file).toBe('steam');
    expect(r.args).toEqual(['steam://rungameid/236850']);
  });

  it('refuses empty commands', () => {
    expect(() => buildCommand('   ', { values })).toThrow();
    expect(() => buildCommand('FOO=1', { values })).toThrow(/no program/);
  });
});

describe('substitute / shellQuote', () => {
  it('joins list placeholders inside larger tokens', () => {
    expect(substitute('--mods={mods}', { mods: ['a', 'b'] })).toEqual(['--mods=a b']);
    expect(substitute('{unknown}', {})).toEqual(['{unknown}']);
  });
  it('quotes for display', () => {
    expect(shellQuote("it's here")).toBe(`'it'\\''s here'`);
    expect(shellQuote('/plain/path')).toBe('/plain/path');
  });
});

describe('checkExecutable', () => {
  it('reports missing +x with a chmod hint and passes executables', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mega-exec-'));
    const f = path.join(dir, 'conv.sh');
    fs.writeFileSync(f, '#!/bin/sh\necho hi\n', { mode: 0o644 });
    const bad = checkExecutable(f);
    expect(bad.some((c) => !c.ok && /chmod \+x/.test(c.detail ?? ''))).toBe(true);
    fs.chmodSync(f, 0o755);
    expect(checkExecutable(f).every((c) => c.ok)).toBe(true);
    expect(checkExecutable('definitely-not-a-real-binary-xyz')[0].ok).toBe(false);
  });
});
