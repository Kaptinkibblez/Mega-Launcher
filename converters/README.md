# Bundled converters

Anything placed here ships **inside** the packaged launcher (electron-builder `extraResources`)
and shows up on the **Converters** page as "Bundled with the launcher". On first use it is copied
into the writable store at `~/.local/share/mega-launcher/converters`.

Put converter release archives (`CK3ToEU4-…-win-x64.zip`, `.tar.gz`, `.7z`) or extracted
converter folders here. Names must contain the conversion step (`CK3ToEU4`, `EU4ToVic3`, `Vic3ToHoI4`).

To download the latest community releases automatically before packaging:

```bash
npm run fetch-converters     # fills this folder from GitHub releases
npm run dist:aio             # fetch + build an all-in-one AppImage/deb
```

Archives in this folder are git-ignored — only this README is tracked.
