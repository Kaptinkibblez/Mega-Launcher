/**
 * Save file containers: figure out whether a save is plaintext or binary (ironman),
 * whether it's zipped, and pull out the text sections we can parse.
 *
 *   EU4   : "EU4txt…" plaintext, "EU4bin…" binary, or a zip holding meta / gamestate / ai
 *   HOI4  : "HOI4txt…" / "HOI4bin…" (optionally zipped)
 *   CK3/V3: "SAV…" header line, followed by plaintext or a zip containing "gamestate"
 */
import { unzipSync } from 'fflate';
import type { GameId } from '../../shared/games';

export interface SaveContainer {
  format: 'text' | 'binary' | 'unknown';
  compressed: boolean;
  /** Section name → decoded text, only for plaintext sections. */
  sections: Record<string, string>;
  header?: string;
  warnings: string[];
}

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];

function indexOfBytes(buf: Uint8Array, needle: number[], from = 0, max = buf.length): number {
  const end = Math.min(max, buf.length - needle.length + 1);
  outer: for (let i = from; i < end; i++) {
    for (let j = 0; j < needle.length; j++) if (buf[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

function startsWithAscii(buf: Uint8Array, s: string): boolean {
  if (buf.length < s.length) return false;
  for (let i = 0; i < s.length; i++) if (buf[i] !== s.charCodeAt(i)) return false;
  return true;
}

/** Heuristic: binary token streams contain lots of control bytes; Clausewitz text doesn't. */
export function looksBinary(buf: Uint8Array, offset = 0): boolean {
  const end = Math.min(buf.length, offset + 4096);
  if (end <= offset) return false;
  let ctrl = 0;
  for (let i = offset; i < end; i++) {
    const b = buf[i];
    if (b === 0 || (b < 32 && b !== 9 && b !== 10 && b !== 13)) ctrl++;
  }
  return ctrl / (end - offset) > 0.05;
}

function encodingFor(game: GameId): BufferEncoding {
  // EU4 writes Windows-1252; latin1 is a lossless-enough approximation. The rest are UTF-8.
  return game === 'eu4' ? 'latin1' : 'utf8';
}

function decode(bytes: Uint8Array, game: GameId): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(encodingFor(game));
}

/** Strip a leading magic like "EU4txt" / "HOI4txt" so the parser sees only key=value data. */
function stripMagic(text: string): string {
  const m = /^(EU4txt|HOI4txt|CK3txt|V3txt)\s*/.exec(text);
  return m ? text.slice(m[0].length) : text;
}

function binaryMagic(bytes: Uint8Array): boolean {
  return startsWithAscii(bytes, 'EU4bin') || startsWithAscii(bytes, 'HOI4bin') || startsWithAscii(bytes, 'CK3bin');
}

function readZip(bytes: Uint8Array, game: GameId, out: SaveContainer) {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch (e) {
    out.warnings.push(`Could not decompress save: ${(e as Error).message}`);
    return;
  }
  out.compressed = true;
  let anyText = false;
  let anyBinary = false;
  for (const [name, data] of Object.entries(files)) {
    if (data.length === 0) continue;
    if (binaryMagic(data) || looksBinary(data)) {
      anyBinary = true;
      continue;
    }
    anyText = true;
    out.sections[name] = stripMagic(decode(data, game));
  }
  out.format = anyText ? 'text' : anyBinary ? 'binary' : 'unknown';
}

export function openSave(bytes: Uint8Array, game: GameId): SaveContainer {
  const out: SaveContainer = { format: 'unknown', compressed: false, sections: {}, warnings: [] };

  // Plain zip (EU4 compressed, HOI4 compressed)
  if (startsWithAscii(bytes, 'PK')) {
    readZip(bytes, game, out);
    return out;
  }

  // CK3 / Vic3 "SAV" header line
  if (startsWithAscii(bytes, 'SAV')) {
    const nl = bytes.indexOf(0x0a);
    const headerEnd = nl < 0 ? Math.min(bytes.length, 64) : nl;
    out.header = Buffer.from(bytes.subarray(0, headerEnd)).toString('latin1').trim();
    const body = bytes.subarray(headerEnd + 1);
    const zipAt = indexOfBytes(body, ZIP_MAGIC);
    if (zipAt >= 0) {
      // Optional plaintext meta block before the zip
      const pre = body.subarray(0, zipAt);
      if (pre.length > 0 && !looksBinary(pre)) out.sections.meta = decode(pre, game);
      const metaIsBinary = pre.length > 0 && looksBinary(pre);
      readZip(body.subarray(zipAt), game, out);
      if (metaIsBinary && out.format === 'unknown') out.format = 'binary';
      return out;
    }
    if (looksBinary(body)) {
      out.format = 'binary';
      return out;
    }
    out.format = 'text';
    out.sections.gamestate = decode(body, game);
    return out;
  }

  if (binaryMagic(bytes) || looksBinary(bytes)) {
    out.format = 'binary';
    return out;
  }

  out.format = 'text';
  out.sections.gamestate = stripMagic(decode(bytes, game));
  return out;
}
