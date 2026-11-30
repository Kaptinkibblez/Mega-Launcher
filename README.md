# Mega Launcher

A local desktop launcher and command center for Paradox **mega-campaigns** —
**Crusader Kings III → Europa Universalis IV → Victoria 3 → Hearts of Iron IV** — built for Linux (Arch first).

- **Campaign wizard**: name, starting game, country name/tag, emblem, per-game mod lists, game/converter paths.
- **Command center**: your country name and era front and centre, stats from the latest save
  (prestige, development, military, economy, tech), the CK3→HOI4 chain, a timeline of finished eras, and the current save.
- **Game launching**: runs your exact command (native binary, `steam -applaunch …`, Proton, or a `.desktop` Exec line) as your normal user.
- **Conversion, manual only**: one *Convert to [next game]* button runs your converter, streams stdout/stderr live,
  checks that the output was written, and only then moves the campaign to the next game.
- **Save scanning**: reads `.ck3`, `.eu4`, `.v3` and `.hoi4` saves (plaintext or zipped) and stores a snapshot for each scan.
  Binary/ironman saves fall back to file metadata only.
- **Save-folder watching**: while the command center is open, new saves are detected (inotify). You get a
  *New save detected → Scan now* banner, or opt in to auto-scan per campaign. KPI cards show the change since the previous save.
- **Trends at a glance**: each KPI card shows a sparkline of your last 12 saves (hover or arrow keys for exact values) and the
  change since the previous save.
- **Desktop notifications** when a conversion finishes or a new save appears while you're in-game.
- **Knows when you're playing**: running games are detected from `/proc` (native builds and Proton alike). You get an
  *In game* timer, hours played per era, and a warning if you try to convert while the game is still open.
- **Campaign clock**: "1066 → 1836 · 770 years · 212 h played" across every era.
- **Save archive**: the final save of every era is copied into the launcher's archive before conversion (games recycle
  autosave slots), and the converter reads that frozen copy. Any save can be archived by hand.
- **Era recaps & chronicle export**: History shows each era's in-game span, how every stat changed from first to last save,
  time played and the archived final save. **Export chronicle** writes the whole saga as one self-contained HTML page (arms,
  flags, period lettering, stats), with embedded fonts and images and no scripts, ready to keep or share.
- Fully **offline**. Everything lives in one local SQLite file, with automatic rotating backups.

Stack: Electron 42 · React 18 · TypeScript · Tailwind 3 · better-sqlite3 · Vite.

---

## Install on Arch Linux

Mega Launcher ships as an Arch package: an AUR-style `PKGBUILD` in [`packaging/aur`](packaging/aur).

**With an AUR helper** (once the package is published, see *Publishing to the AUR* below):

```bash
yay -S mega-launcher-git      # latest source
# or, after a tagged release:
yay -S mega-launcher
```

**Straight from this repository** (works today, no AUR account needed):

```bash
git clone https://github.com/Kaptinkibblez/Mega-Launcher.git
cd Mega-Launcher/packaging/aur/mega-launcher-git
makepkg -si                    # or: yay -Bi .
```

The package builds the app, installs it to `/opt/mega-launcher`, and adds:
- `/usr/bin/mega-launcher`;
- a desktop entry, so it appears in your app menu;
- icons;
- licenses for Electron, Chromium and the bundled fonts.

Run `mega-launcher --version` to check the install. Wine and Steam are optional dependencies: `pacman -S --asdeps wine` if you
use the community converters.

**Electron flags** go in `~/.config/mega-launcher-flags.conf`, one per line, like other Electron apps on Arch:

```text
# force native Wayland
--ozone-platform-hint=auto
# only on kernels without unprivileged user namespaces (e.g. linux-hardened):
# --no-sandbox
```

### Publishing to the AUR

Publishing needs an AUR account with your SSH key (aur.archlinux.org → *My Account*). Then, on Arch:

```bash
packaging/aur/publish.sh mega-launcher-git   # creates/updates the AUR package from the current commit
```

For stable releases, tag `vX.Y.Z` on GitHub (matching `version` in `package.json`), set `pkgver` in
`packaging/aur/mega-launcher/PKGBUILD`, and run `packaging/aur/publish.sh mega-launcher`. The script pins the tarball
checksum (`updpkgsums`), regenerates `.SRCINFO` with `makepkg`, and pushes. Set the maintainer line and the project license
in the PKGBUILDs before the first publish (`license=('LicenseRef-custom' …)` is a placeholder until a license is chosen).

## Build from source on Arch

```bash
# runtime + build tools
sudo pacman -S --needed nodejs npm git

# only needed if better-sqlite3 has to compile from source (no prebuilt binary for your Electron)
sudo pacman -S --needed base-devel python

# only needed to run the AppImage build (AppImages use FUSE 2)
sudo pacman -S --needed fuse2

# Steam lives in [multilib]; enable it in /etc/pacman.conf first if you haven't
sudo pacman -S --needed steam

# to run the community converters (they ship Windows builds) — or rely on Steam's Proton
sudo pacman -S --needed wine libarchive
```

Node 22 or newer is required.

### Run from source

```bash
git clone https://github.com/kaptinkibblez/mega-launcher.git
cd mega-launcher
npm install          # postinstall rebuilds better-sqlite3 for Electron's ABI
npm run dev          # Vite + tsc watch + Electron with hot reload
```

To run a production build without packaging it:

```bash
npm run build && npm start
```

If `npm install` printed an error about the Electron binary (for example because a download was blocked), run
`node node_modules/electron/install.js` and then `npx electron-builder install-app-deps`.

### Package it (electron-builder)

```bash
npm run dist:appimage   # release/mega-launcher-<ver>-x86_64.AppImage
npm run dist:dir        # release/linux-unpacked/ (plain folder, no FUSE needed)
npm run dist:deb        # .deb fallback (Debian/Ubuntu; on Arch prefer the AppImage or dir build)
npm run dist            # all three
```

Run the AppImage:

```bash
chmod +x release/mega-launcher-*.AppImage
./release/mega-launcher-*.AppImage
# no FUSE 2? run it without mounting:
APPIMAGE_EXTRACT_AND_RUN=1 ./release/mega-launcher-*.AppImage
```

For a menu entry with the `dir` build, copy `release/linux-unpacked` to e.g. `~/.local/opt/mega-launcher` and
create `~/.local/share/applications/mega-launcher.desktop`:

```ini
[Desktop Entry]
Name=Mega Launcher
Exec=/home/YOU/.local/opt/mega-launcher/mega-launcher %U
Icon=/home/YOU/.local/opt/mega-launcher/icon.png
Type=Application
Categories=Game;
StartupWMClass=mega-launcher
```

(Copy `build/icon.png` from the repo to `~/.local/opt/mega-launcher/icon.png`.)

**Wayland:** Electron 42 picks Wayland automatically on most compositors. If the window looks blurry, start it with
`--ozone-platform=wayland`.

### Where your data lives

| What | Path |
| --- | --- |
| Database | `~/.config/mega-launcher/megacampaign.db` (override with `MEGA_LAUNCHER_DB=/path/to.db`) |
| Backups | `~/.config/mega-launcher/backups/` (daily, before every schema upgrade, and on demand; newest 10 kept) |
| Game launch logs | `~/.config/mega-launcher/logs/<game>-launch.log` |
| Window size/position | `~/.config/mega-launcher/window-state.json` |
| Archived saves | `~/.local/share/mega-launcher/archive/<campaign>/<era>-<game>/…` (override with `MEGA_ARCHIVE_DIR`) |

Backups are consistent SQLite snapshots (`VACUUM INTO`), so they're safe to take while the app runs. Use
**Settings → System → Back up now** for an extra one. To restore, quit the app and copy a backup over `megacampaign.db`.
The launcher never modifies or deletes your saves.

---

## Configuring games

Open **Settings** and click **Auto-detect Steam paths**. It looks in `~/.local/share/Steam`, `~/.steam/steam`,
Flatpak Steam and every library listed in `libraryfolders.vdf`, and only fills empty fields. Review the values and save each game.

| Field | Meaning |
| --- | --- |
| Install folder | e.g. `~/.local/share/Steam/steamapps/common/Europa Universalis IV` |
| Save games folder | used by **Scan latest** |
| User-data folder | where `dlc_load.json` and `mod/` live |
| Launch command | the exact command to run |
| Write mods to `dlc_load.json` | optional; writes the campaign mod list before launch and backs up the original once as `*.mega-backup` |
| Mark save as most recent | optional; bumps the campaign save's mtime so `-continuelastsave` is more likely to load it |

Default Linux locations:

| Game | Native build | Save folder |
| --- | --- | --- |
| CK3 | `binaries/ck3` | `~/.local/share/Paradox Interactive/Crusader Kings III/save games` |
| EU4 | `eu4` | `~/.local/share/Paradox Interactive/Europa Universalis IV/save games` |
| Vic3 | none, Proton only | `~/.local/share/Steam/steamapps/compatdata/529340/pfx/drive_c/users/steamuser/Documents/Paradox Interactive/Victoria 3/save games` |
| HOI4 | `hoi4` | `~/.local/share/Paradox Interactive/Hearts of Iron IV/save games` |

### Example launch commands

The command runs **without a shell**, under your normal user:

- POSIX quoting works, so quote paths that contain spaces.
- Leading `VAR=value` pairs become environment variables, and `$HOME`/`~` are expanded.
- `{placeholders}` are substituted one argument at a time, so a save name with spaces or quotes can't break the command or inject one.
- A path to a `.desktop` file runs that file's `Exec=` line. Field codes like `%U` are dropped.

```bash
# Through Steam (recommended: Steam handles DLC, Proton and the overlay)
steam -applaunch 236850 -continuelastsave            # EU4
steam -applaunch 1158310 -continuelastsave           # CK3
steam -applaunch 529340                              # Vic3 (Proton, configured in Steam)
steam -applaunch 394360 -continuelastsave            # HOI4
xdg-open steam://rungameid/236850                    # via URL handler
flatpak run com.valvesoftware.Steam -applaunch 236850

# Native Linux binaries
"{install}/eu4" -continuelastsave
"{install}/binaries/ck3" -continuelastsave
gamemoderun "{install}/hoi4" -continuelastsave        # with Feral GameMode

# Proton without the Steam client UI (Vic3)
STEAM_COMPAT_CLIENT_INSTALL_PATH="$HOME/.local/share/Steam" STEAM_COMPAT_DATA_PATH="$HOME/.local/share/Steam/steamapps/compatdata/529340" "$HOME/.local/share/Steam/steamapps/common/Proton - Experimental/proton" run "{install}/binaries/victoria3.exe"

# Reuse an existing desktop entry
~/.local/share/applications/steam_app_236850.desktop
```

Before spawning, the launcher checks that the program exists and has the executable bit. If it doesn't, you get the
exact `chmod +x …` command to fix it rather than an opaque failure. Games are started detached (their own process group), so closing
the launcher never kills the game.

### Placeholders

| Token | Value |
| --- | --- |
| `{save}` / `{save_dir}` / `{save_name}` | current campaign save path / its folder / file name without extension |
| `{install}` | install path of the current game |
| `{target_install}` | install path of the next game (converters) |
| `{output}` | converter's expected output path |
| `{mods}` | campaign mod list for the game, one argument per mod (joined with spaces inside a larger token) |
| `{tag}` / `{country}` / `{campaign}` | campaign identity |
| `{steam_app_id}` | Steam App ID of the current game |

---

## Converter store (all-in-one)

Converters live **inside the launcher**: a managed store at `~/.local/share/mega-launcher/converters`
(respects `$XDG_DATA_HOME`; override with `MEGA_CONVERTER_STORE`). Open the **Converters** page to fill it:

| Source | How |
| --- | --- |
| **Import archive…** | the release `.zip` exactly as downloaded (e.g. `EU4ToVic3-0.9Iasi-win-x64.zip`), or `.tar.*` / `.7z` |
| **Import folder…** | an extracted converter, or a native Linux build you compiled with the repo's `build_linux.sh` |
| **Bundled with the launcher** | archives shipped inside the AppImage/deb (see below), installed with one click |
| **Download latest from GitHub…** | opt-in. Fetches the newest release from github.com/ParadoxGameConverters, preferring a Linux build, otherwise `win-x64.zip`. This is the only network feature, and it asks before connecting |

You can also **drag archives or folders onto the Converters page**. Each converter is unpacked into its own folder in the store. Executable bits that zips lose are restored, the layout is
inspected (`Configuration/fronter-configuration.txt`, the backend `…Converter[.exe]`, `version.txt`), and the first
converter for a step is selected automatically. Each step (CK3→EU4, EU4→Vic3, Vic3→HOI4) uses either a store converter or a
**custom command**, which keeps the original Settings fields.

### Running without the GUI frontend

When you press **Convert**, the launcher does what the converters' own frontend (Fronter) would:

1. Reads `Configuration/fronter-options.txt` and fills every required folder/file/option from your campaign: game installs
   (matched by Steam app id), Paradox user folders, the current save (only one with the right extension), and defaults for
   options. `output_name` is derived from the campaign name. Values can be overridden per converter under **Configure**, which
   also previews the exact `configuration.txt`. Converters without fronter files get the conventional keys
   (`SaveGame`, `EU4directory`, `targetGameModPath`, …) with a warning.
2. Writes `configuration.txt` next to the backend and clears stale `output/<name>` from an earlier run.
3. Runs the backend in its folder, streaming output live.
4. On success, copies `output/<name>/` and `<name>.mod` into the next game's `mod/` folder, points the descriptor's `path` at it,
   adds `mod/<name>.mod` to the campaign's mod list, and advances the campaign.

### Windows builds and Wine

ParadoxGameConverters currently publish **Windows builds only**. The launcher runs `.exe` backends through Wine, in a private
prefix inside the store (`converters/.wineprefix`, `WINEDEBUG=-all`), so your other Wine setups are untouched. Paths in
`configuration.txt` are written as `Z:\…` for Wine. Wine is found automatically: system `wine`, otherwise the wine binary
inside a Steam Proton install (Proton Experimental preferred). You can also set a path on the Converters page.
Wine's Mono/Gecko installer pop-ups are disabled for converter runs. **Prepare Wine** initialises the private prefix ahead
of time (`wineboot -u`), so the first conversion doesn't sit silently for a minute while Wine sets itself up.

```bash
sudo pacman -S wine            # needs [multilib]; or just have Proton installed in Steam
```

Native Linux backends run directly. Building one from source with the repo's `build_linux.sh` and importing the folder avoids Wine entirely.

### All-in-one builds (converters shipped inside the AppImage)

```bash
npm run fetch-converters   # downloads the latest CK3ToEU4 / EU4ToVic3 / Vic3ToHoI4 releases into ./converters
npm run dist:aio           # fetch + build AppImage/deb with them bundled
```

Anything in `converters/` is packaged as `resources/converters`. Because AppImages are read-only and converters write next to
their backend, bundled converters are copied into the writable store on first use (**Install bundled …**). Set
`GITHUB_TOKEN` if you hit the GitHub API rate limit. Check each converter's license before redistributing builds that include them.

## Conversion handoff

What happens when you press **Convert to [next game]**:

1. **The final save is archived** into `~/.local/share/mega-launcher/archive`. It's a reflink copy on btrfs/XFS, so it's instant
   and takes no extra space until the files diverge. The converter is given that frozen copy (`{save}` points at it), so an
   autosave overwriting the slot mid-conversion can't matter. The completed era links to it in History.
2. **Pre-flight checks**:
   - **store converter**: backend present, Wine available for Windows builds, every required setting filled
   - **custom command**: executable, working directory, output path

   The exact command (and `configuration.txt`) is shown before anything runs.
3. The converter runs with stdout/stderr **streamed live** (stderr in red). You can **cancel**, which stops the whole process group.
4. Success requires exit code 0 **and** output that this run produced: `output/<name>` for store converters, or the
   configured output path for custom commands.
5. On success, in a single transaction:
   - the current era is closed with its final stats snapshot;
   - a new era opens for the next game;
   - the output is recorded:
     - a save becomes the campaign save;
     - a mod is added to the next game's mod list, and the campaign waits for its first save (*Awaiting first save*).
6. On failure **nothing changes**. The full log is kept in **History → Conversions**.

After a mod-producing conversion: start the new game with the converted mod enabled, save once, then use **Scan latest**.

### Custom converter commands

For anything not in the store, each game in **Settings** still has a custom converter command (program, arguments with
placeholders, working directory, expected output). See the placeholder table above.

## Save parsing

| Save type | Result |
| --- | --- |
| Plaintext, uncompressed or zipped (EU4 `EU4txt`, HOI4 `HOI4txt`, CK3/Vic3 `SAV…` text) | Country, tag, date, version and the five KPI groups where the format has them |
| Binary / ironman (`EU4bin`, `HOI4bin`, binary `SAV…`) | File metadata only, with a clear warning. The binary token format is undocumented |

To see new saves without clicking anything, leave the dashboard open. The current game's save folder is watched and a
banner offers the newest save once the game has finished writing it. Tick **Auto-scan new saves** to skip the banner.

Parsing runs in a worker thread with a timeout, so a 100 MB+ gamestate never freezes the UI. The parser indexes the file
and only builds trees for the blocks it needs (for example `countries → SWE`). Every field is optional: when a patch
renames something, that stat shows as "not available" instead of the scan failing.

| | Prestige | Development | Military | Economy | Tech |
| --- | --- | --- | --- | --- | --- |
| CK3 | prestige | titles held | martial skill | gold | learning skill |
| EU4 | prestige | development | regiments / manpower | treasury, income | ADM/DIP/MIL |
| Vic3 | prestige | literacy | army power | GDP | innovation |
| HOI4 | political power | states owned | divisions / manpower | civ/mil factories | techs researched |

Tip: EU4 and HOI4 non-ironman saves are plaintext by default. CK3 and Victoria 3 usually write binary saves; plaintext saves
are typically produced when the game runs with `-debug_mode`. Vic3 extraction is best-effort.

---

## Realm identity & theming

The command center dresses itself in your realm's heraldry:

| Game | Emblem | Colour source |
| --- | --- | --- |
| CK3 | the title's **coat of arms** as a shield, plus the **house seal** (dynasty arms) from the save | save CoA → `common/landed_titles` colour → arms' main tincture |
| EU4 | the country's **flag** (`gfx/flags/TAG.tga`, mods first, so converter-generated tags work) | save `map_color` → `common/countries` → flag's dominant colour |
| Vic3 | **coat of arms** (`common/coat_of_arms`) | save → `common/country_definitions` |
| HOI4 | **flag**, using the ruling ideology's variant (`GER_fascism.tga`) when the save says so | `common/countries/colors.txt` → flag's dominant colour |

- The accent colour of the whole launcher (buttons, highlights, glows, the era chain) is derived from the realm colour,
  with lightness and saturation adjusted so dark or grey colours stay readable.
- A faded crest watermark and colour wash sit behind the country name, and crests appear in the sidebar and on every timeline era.
- After a conversion, the realm keeps its previous colours until the new game's first save provides new ones.
- The realm's **name is set in period lettering** for its era and culture, picked from the country tag, CK3 title key or name:

  | Era | Examples |
  | --- | --- |
  | Medieval (CK3) | textura blackletter (Nordic, Germanic, English), insular uncial (Gaelic), Roman capitals (Italy, Byzantium), Ruqʿah (Islamic world), Old Slavonic (Rus), chancery hand (others) |
  | Early Modern (EU4) | Fraktur (German lands, Scandinavia), Fell types (England, Low Countries), Garamond (France, Italy, Iberia) |
  | Industrial (Vic3) | Didone (most of Europe), fat face (Italy, Iberia, Latin America), frontier wood type (USA), Fraktur (Germany) |
  | World War (HOI4) | poster grotesque (default, USA), constructivist (USSR), art deco (France, Italy), stencil (Germany, Asia), dispatch gothic (Britain, Nordics) |

  The name is fitted to the available width, and the lettering changes as the campaign moves between eras. Override it per campaign
  under **Campaigns → Realm name lettering**. All faces are bundled (SIL Open Font License, via `@fontsource`), so nothing loads
  from the network.
- Per campaign (**Campaigns → Launcher theme**) you can choose **Realm colours** (default), a **Custom colour**, or **Classic brass**.

Coats of arms are composited from the game's own textures (`gfx/coat_of_arms/…`, DDS: DXT1/DXT3/DXT5 or uncompressed).
Pattern channels red/green/blue take colour 1/2/3, and emblems are placed from their instances. Named colours come from
`common/named_colors`. If a texture can't be read (for example BC7-compressed, or the install path isn't set), a drawn
approximation is used instead: the pattern division plus a matching heraldic charge (cross, star, crescent, crown, fleur-de-lis,
tower, otherwise a roundel). Set each game's **install folder** in Settings for full-fidelity arms and flags. CK3 and Victoria 3
content is read from the install's `game/` folder.

## Data model (SQLite)

| Table | Columns |
| --- | --- |
| `campaigns` | id, name, starting_game, current_game, country_name, country_tag, created_at, updated_at, emblem_path, mods_json, current_save_path, status, notes, sync_identity, auto_scan, theme_mode, theme_color, title_font |
| `save_snapshots` | id, campaign_id, game, save_path, stats_json, timestamp |
| `game_paths` | game, install_path, save_dir, user_dir, launch_command, write_mod_load, touch_save_on_launch, converter_path, converter_args, converter_workdir, converter_output |
| `timeline` | one row per era: game, status, start/end, identity, final save and final stats |
| `converters` | store installs: steps, version, folder, backend, source, overrides |
| `conversion_runs` | command, cwd, exit code, success, error, full log, output path |
| `activity` | launches, scans, conversions and errors per campaign |
| `save_archive` | archived saves: original and archive path, reason (era end / manual), size, in-game date |
| `play_sessions` | detected play sessions per campaign and game (start, last heartbeat) |

Migrations are versioned with `PRAGMA user_version` and run in a transaction, after a backup of the old database.
A database written by a newer build is refused rather than downgraded. WAL mode and foreign keys are on.

## Project layout

```
src/
  shared/        games.ts (chain metadata), types.ts, ipc.ts (typed channel contract), realmFonts.ts (era × culture lettering)
  main/          Electron main process
    main.ts        window, single-instance lock, lifecycle
    db.ts          better-sqlite3 schema, migrations, repository
    ipc.ts         IPC handlers
    commandLine.ts POSIX tokenizer, placeholders, .desktop Exec, executable checks
    launcher.ts    launch preflight, dlc_load.json writer, detached spawn
    converter.ts   conversion runner, output verification, campaign advance
    detect.ts      Steam library / install / save folder detection
    saveArchive.ts reflink-aware save archive (dedupes unchanged files)
    gameMonitor.ts /proc scan for running games, play sessions with crash-safe heartbeats
    chronicle.ts   self-contained HTML chronicle export
    campaignSaves.ts  scan-into-campaign + save-folder watcher (debounced, waits for writes to finish)
    saves/         clausewitz parser, container (zip/binary detection), per-game extractors, worker
    converters/    store (install/import/download), archive extraction, Fronter parsing, headless runs
    heraldry/      TGA/DDS decoders + PNG encoder, colour parsing, CoA compositor, game/mod file lookups
  preload/       contextBridge with an allow-list of channels
  renderer/      React UI (Dashboard, Wizard, Settings, History, Campaigns)
tests/           vitest: parser, containers, command line; *.electron.test.ts: DB + conversion flow
```

The renderer runs sandboxed with `contextIsolation` and no Node access. It talks to the main process only through the typed
IPC allow-list in `preload.ts`.

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| `Ctrl+1` … `Ctrl+5` | Command Center, History, Campaigns, Converters, Settings |
| `Ctrl+6` | New campaign |
| `Ctrl+L` | Launch the current game (Command Center) |
| `Ctrl+Shift+S` | Scan the newest save (Command Center) |
| `Esc` | Close a dialog |

Leaving Settings, the campaign editor or a half-filled wizard with unsaved edits asks before discarding them.

## Tests

```bash
npm test          # parser, save containers, command-line handling (plain Node)
npm run test:db   # SQLite layer + full conversion flow, run inside Electron's Node (native module ABI)
npm run typecheck
```

## Troubleshooting

- **`NODE_MODULE_VERSION` mismatch / better-sqlite3 fails to load**: run `npx electron-builder install-app-deps`.
  Electron and better-sqlite3 are pinned together (Electron 42 ↔ better-sqlite3 12.11, which ships prebuilt binaries).
  If you bump Electron, bump better-sqlite3 to a release that supports it. Otherwise it compiles from source, which needs `base-devel` and `python`.
- **"Permission denied" launching a converter**: `chmod +x` the file. If it already is executable, check that the drive
  isn't mounted `noexec` (common for `/tmp` and some external drives).
- **AppImage converter won't start**: install `fuse2`, or add `APPIMAGE_EXTRACT_AND_RUN=1` to the front of the command.
- **Scripts fail with "not a valid executable"**: add a shebang line such as `#!/bin/sh` or `#!/usr/bin/env python3`.
- **Electron sandbox error on start**: on Arch, unprivileged user namespaces are enabled by default, so this is rare. As a fallback,
  run with `--no-sandbox`.
- **`-continuelastsave` loads the wrong save**: enable *Mark campaign save as most recent* for that game in Settings.
