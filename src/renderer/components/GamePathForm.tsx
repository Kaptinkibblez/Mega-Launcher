import { GAMES, nextGame, PLACEHOLDERS, type GameId } from '../../shared/games';
import type { GamePathConfig } from '../../shared/types';
import { PathInput } from './PathInput';

export function launchPresets(game: GameId, installPath: string): { label: string; command: string }[] {
  const info = GAMES[game];
  const presets = [
    { label: 'Steam', command: `steam -applaunch ${info.steamAppId} -continuelastsave` },
    { label: 'Steam URL', command: `xdg-open steam://rungameid/${info.steamAppId}` },
  ];
  if (info.nativeBinary) {
    presets.push({ label: 'Native binary', command: `"${installPath || '{install}'}/${info.nativeBinary}" -continuelastsave` });
  } else {
    presets.push({
      label: 'Proton (direct)',
      command:
        `STEAM_COMPAT_CLIENT_INSTALL_PATH="$HOME/.local/share/Steam" ` +
        `STEAM_COMPAT_DATA_PATH="$HOME/.local/share/Steam/steamapps/compatdata/${info.steamAppId}" ` +
        `"$HOME/.local/share/Steam/steamapps/common/Proton - Experimental/proton" run "{install}/binaries/victoria3.exe" -continuelastsave`,
    });
  }
  return presets;
}

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full border transition ${
          checked ? 'border-brass-500 bg-brass-600' : 'border-ink-600 bg-ink-800'
        }`}
      >
        <span className={`absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white transition-all ${checked ? 'left-[18px]' : 'left-0.5'}`} />
      </button>
      <span>
        <span className="block text-sm text-slate-200">{label}</span>
        {hint && <span className="block text-xs text-slate-500">{hint}</span>}
      </span>
    </label>
  );
}

export function GamePathForm({
  value,
  onChange,
  compact,
}: {
  value: GamePathConfig;
  onChange: (v: GamePathConfig) => void;
  compact?: boolean;
}) {
  const info = GAMES[value.game];
  const next = nextGame(value.game);
  const set = <K extends keyof GamePathConfig>(k: K, v: GamePathConfig[K]) => onChange({ ...value, [k]: v });

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="label">Install folder</label>
          <PathInput
            directory
            value={value.installPath}
            onChange={(v) => set('installPath', v)}
            placeholder={`~/.local/share/Steam/steamapps/common/${info.steamDirName}`}
            title={`${info.name} install folder`}
          />
        </div>
        <div>
          <label className="label">Save games folder</label>
          <PathInput
            directory
            value={value.saveDir}
            onChange={(v) => set('saveDir', v)}
            placeholder={`~/.local/share/Paradox Interactive/${info.userDirName}/save games`}
            title={`${info.name} save folder`}
          />
        </div>
      </div>

      <div>
        <label className="label">Launch command</label>
        <textarea
          className="input min-h-[64px] resize-y font-mono text-[13px]"
          spellCheck={false}
          value={value.launchCommand}
          onChange={(e) => set('launchCommand', e.target.value)}
          placeholder={`steam -applaunch ${info.steamAppId} -continuelastsave`}
        />
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-slate-500">Presets:</span>
          {launchPresets(value.game, value.installPath).map((p) => (
            <button key={p.label} type="button" className="chip hover:border-brass-600 hover:text-brass-200" onClick={() => set('launchCommand', p.command)}>
              {p.label}
            </button>
          ))}
        </div>
        <div className="hint">
          Runs without a shell under your user. Quote paths with spaces; leading <code>VAR=value</code> pairs become environment
          variables; a path to a <code>.desktop</code> file uses its Exec line.
        </div>
      </div>

      {!compact && (
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="label">Paradox user-data folder</label>
            <PathInput
              directory
              value={value.userDir}
              onChange={(v) => set('userDir', v)}
              placeholder={`~/.local/share/Paradox Interactive/${info.userDirName}`}
            />
            <div className="hint">Where {info.modLoadFile} and the mod/ folder live (inside the Proton prefix for Proton games).</div>
          </div>
          <div className="space-y-3 pt-6">
            <Toggle
              checked={value.writeModLoad}
              onChange={(v) => set('writeModLoad', v)}
              label={`Write campaign mods to ${info.modLoadFile} before launch`}
              hint="Backs up your original file once as *.mega-backup."
            />
            <Toggle
              checked={value.touchSaveOnLaunch}
              onChange={(v) => set('touchSaveOnLaunch', v)}
              label="Mark campaign save as most recent before launch"
              hint="Helps -continuelastsave pick the campaign save."
            />
          </div>
        </div>
      )}

      {next && (
        <div className="rounded-xl border border-ink-700 bg-ink-950/40 p-4">
          <div className="mb-3 flex items-center justify-between">
            <div className="panel-title">
              Converter · {info.shortName} → {GAMES[next].shortName}
            </div>
            <span className="text-xs text-slate-500">Native binary, AppImage or script — must be executable (chmod +x)</span>
          </div>
          {value.converterId != null && (
            <div className="mb-3 rounded-lg border border-brass-700/60 bg-ink-900 px-3 py-2 text-xs text-brass-200">
              A converter from the launcher’s store is selected for this step (Converters page). The custom command below is only used
              if you switch that step to “Custom command”.
            </div>
          )}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label">Converter program</label>
              <PathInput value={value.converterPath} onChange={(v) => set('converterPath', v)} placeholder="~/converters/EU4ToVic3/EU4ToVic3Converter" />
            </div>
            <div>
              <label className="label">Working directory</label>
              <PathInput directory value={value.converterWorkdir} onChange={(v) => set('converterWorkdir', v)} placeholder="(defaults to the converter’s folder)" />
            </div>
            <div>
              <label className="label">Arguments</label>
              <input
                className="input font-mono text-[13px]"
                spellCheck={false}
                value={value.converterArgs}
                onChange={(e) => set('converterArgs', e.target.value)}
                placeholder='e.g. --save "{save}" --output "{output}"'
              />
            </div>
            <div>
              <label className="label">Expected output</label>
              <PathInput
                value={value.converterOutput}
                onChange={(v) => set('converterOutput', v)}
                placeholder={`~/.local/share/Paradox Interactive/${GAMES[next].userDirName}/mod/Converted_{tag}`}
              />
            </div>
          </div>
          {!compact && (
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
              {PLACEHOLDERS.map((p) => (
                <span key={p.token} className="text-xs text-slate-500" title={p.description}>
                  <code className="text-brass-300/80">{p.token}</code> {p.description}
                </span>
              ))}
            </div>
          )}
          <div className="hint mt-2">
            The expected output may be a {GAMES[next].saveExtension} save (becomes the campaign save), a <code>.mod</code> file, or a mod folder
            (added to the {GAMES[next].shortName} mod list). It must be created or updated by the run to count as success.
          </div>
        </div>
      )}
    </div>
  );
}
