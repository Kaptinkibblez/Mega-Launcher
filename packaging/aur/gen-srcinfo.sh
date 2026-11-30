#!/usr/bin/env bash
# Minimal stand-in for `makepkg --printsrcinfo` (for machines without makepkg).
# On Arch, prefer the real thing; publish.sh always regenerates .SRCINFO with makepkg.
set -euo pipefail
dir="$1"
cd "$dir"
# shellcheck disable=SC1091
source ./PKGBUILD
emit() { local k="$1"; shift; for v in "$@"; do printf '\t%s = %s\n' "$k" "$v"; done; }
{
  printf 'pkgbase = %s\n' "$pkgname"
  emit pkgdesc "$pkgdesc"
  emit pkgver "$pkgver"
  emit pkgrel "$pkgrel"
  emit url "$url"
  emit arch "${arch[@]}"
  emit license "${license[@]}"
  emit makedepends "${makedepends[@]}"
  emit depends "${depends[@]}"
  emit optdepends "${optdepends[@]}"
  [[ -n "${provides+x}" ]] && emit provides "${provides[@]}"
  [[ -n "${conflicts+x}" ]] && emit conflicts "${conflicts[@]}"
  emit options "${options[@]}"
  emit source "${source[@]}"
  emit sha256sums "${sha256sums[@]}"
  printf '\npkgname = %s\n' "$pkgname"
} > .SRCINFO
