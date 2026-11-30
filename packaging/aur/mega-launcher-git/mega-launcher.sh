#!/bin/sh
# Mega Launcher wrapper (Arch package).
# Extra Electron/Chromium flags can go in ~/.config/mega-launcher-flags.conf, one per line,
# e.g. --ozone-platform-hint=auto (Wayland) or --no-sandbox (kernels without user namespaces).
flags_file="${XDG_CONFIG_HOME:-$HOME/.config}/mega-launcher-flags.conf"
if [ -r "$flags_file" ]; then
    # shellcheck disable=SC2046 # one flag per line, comments and blank lines ignored
    set -- $(grep -v -e '^[[:space:]]*#' -e '^[[:space:]]*$' "$flags_file") "$@"
fi
exec /opt/mega-launcher/mega-launcher "$@"
