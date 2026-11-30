#!/usr/bin/env bash
# Publish (or update) a Mega Launcher package on the AUR.
#
#   ./publish.sh mega-launcher-git     # latest source from GitHub
#   ./publish.sh mega-launcher         # tagged release (tag vX.Y.Z on GitHub first)
#
# Needs: Arch with base-devel (makepkg), pacman-contrib (updpkgsums) for releases, and an
# AUR account with your SSH key (https://aur.archlinux.org → My Account → SSH Public Key).
set -euo pipefail

pkg="${1:-mega-launcher-git}"
here="$(cd "$(dirname "$0")" && pwd)"
src="$here/$pkg"
[[ -f "$src/PKGBUILD" ]] || { echo "No such package directory: $src" >&2; exit 1; }
command -v makepkg >/dev/null || { echo "makepkg not found — run this on Arch Linux." >&2; exit 1; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
# Cloning a not-yet-existing AUR package creates it on first push.
git clone "ssh://aur@aur.archlinux.org/$pkg.git" "$work/$pkg"
cp "$src/PKGBUILD" "$src/mega-launcher.sh" "$src/mega-launcher.desktop" "$work/$pkg/"
cd "$work/$pkg"

if [[ "$pkg" == *-git ]]; then
  makepkg --nobuild --nodeps              # fetch the source and bump pkgver to the current commit
else
  command -v updpkgsums >/dev/null || { echo "Install pacman-contrib for updpkgsums." >&2; exit 1; }
  updpkgsums                             # pin the release tarball checksum
fi
makepkg --printsrcinfo > .SRCINFO
command -v namcap >/dev/null && namcap PKGBUILD || true

git add PKGBUILD .SRCINFO mega-launcher.sh mega-launcher.desktop
version="$(sed -n 's/^\tpkgver = //p' .SRCINFO)-$(sed -n 's/^\tpkgrel = //p' .SRCINFO)"
git commit -m "Update to $version"
git push origin HEAD:master
echo "Published $pkg $version — install with: yay -S $pkg"
