#!/usr/bin/env node
// Download the latest ParadoxGameConverters releases into ./converters so they ship with the launcher.
// Usage: node scripts/fetch-converters.mjs [--force]
// Env: GITHUB_TOKEN (optional, raises the API rate limit), GITHUB_API (override, for testing).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPOS = ['ParadoxGameConverters/CK3ToEU4', 'ParadoxGameConverters/EU4ToVic3', 'ParadoxGameConverters/Vic3ToHoI4'];
const API = process.env.GITHUB_API ?? 'https://api.github.com';
const dest = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'converters');
const force = process.argv.includes('--force');
const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'mega-launcher-build' };
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
const isArchive = (n) => /\.(zip|7z|tgz|tar\.(gz|xz|bz2|zst))$/i.test(n);

fs.mkdirSync(dest, { recursive: true });
let failures = 0;
for (const repo of REPOS) {
  try {
    const res = await fetch(`${API}/repos/${repo}/releases/latest`, { headers });
    if (!res.ok) throw new Error(`GitHub API ${res.status}`);
    const rel = await res.json();
    const assets = rel.assets ?? [];
    // Prefer a Linux build if one is ever published; the converters currently ship Windows builds (run via Wine).
    const asset = assets.find((a) => /linux/i.test(a.name) && isArchive(a.name)) ?? assets.find((a) => /win-x64\.zip$/i.test(a.name));
    if (!asset) throw new Error(`no archive in release ${rel.tag_name}`);
    const out = path.join(dest, asset.name);
    if (fs.existsSync(out) && !force) {
      console.log(`✓ ${repo}: ${asset.name} already present`);
      continue;
    }
    // remove older bundled versions of the same converter
    const prefix = repo.split('/')[1];
    for (const f of fs.readdirSync(dest)) if (f.startsWith(prefix) && f !== asset.name) fs.rmSync(path.join(dest, f), { recursive: true, force: true });
    process.stdout.write(`↓ ${repo} ${rel.tag_name}: ${asset.name} … `);
    const dl = await fetch(asset.browser_download_url, { headers: { 'User-Agent': headers['User-Agent'] } });
    if (!dl.ok) throw new Error(`download ${dl.status}`);
    fs.writeFileSync(`${out}.part`, Buffer.from(await dl.arrayBuffer()));
    fs.renameSync(`${out}.part`, out);
    console.log(`${(fs.statSync(out).size / 1e6).toFixed(1)} MB`);
  } catch (e) {
    failures++;
    console.error(`✖ ${repo}: ${e.message}`);
  }
}
if (failures) {
  console.error(`\n${failures} converter(s) could not be fetched; the launcher will still build without them.`);
}
