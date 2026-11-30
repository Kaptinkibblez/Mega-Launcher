/**
 * Minimal image codecs for Paradox assets, dependency-free:
 *   - TGA decoder (EU4 / HOI4 flags): uncompressed + RLE, 8/24/32 bpp
 *   - DDS decoder (CK3 / Vic3 coat-of-arms textures): DXT1/BC1, DXT3/BC2, DXT5/BC3,
 *     uncompressed RGB(A) via channel masks, and DX10 headers for those formats.
 *     BC7 and other exotic formats are reported as unsupported so callers can fall back.
 *   - PNG encoder, to hand composited images to the renderer as data URLs.
 */
import zlib from 'node:zlib';

export interface RgbaImage {
  width: number;
  height: number;
  /** RGBA, 8 bits per channel, row-major, top-left origin. */
  data: Uint8Array;
}

export class UnsupportedImageError extends Error {}

// ---------------- TGA ----------------

export function decodeTga(buf: Uint8Array): RgbaImage {
  if (buf.length < 18) throw new UnsupportedImageError('TGA too small');
  const idLen = buf[0];
  const colorMapType = buf[1];
  const type = buf[2];
  const cmapLen = buf[5] | (buf[6] << 8);
  const cmapDepth = buf[7];
  const width = buf[12] | (buf[13] << 8);
  const height = buf[14] | (buf[15] << 8);
  const bpp = buf[16];
  const desc = buf[17];
  if (![2, 3, 10, 11].includes(type)) throw new UnsupportedImageError(`TGA type ${type} not supported`);
  if (![8, 24, 32].includes(bpp)) throw new UnsupportedImageError(`TGA ${bpp}bpp not supported`);
  if (!width || !height || width > 8192 || height > 8192) throw new UnsupportedImageError('Bad TGA dimensions');
  let p = 18 + idLen + (colorMapType ? cmapLen * Math.ceil(cmapDepth / 8) : 0);
  const bytes = bpp / 8;
  const n = width * height;
  const px = new Uint8Array(n * 4);
  const put = (i: number, at: number) => {
    if (bytes === 1) {
      px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = buf[at];
      px[i * 4 + 3] = 255;
    } else {
      px[i * 4] = buf[at + 2];
      px[i * 4 + 1] = buf[at + 1];
      px[i * 4 + 2] = buf[at];
      px[i * 4 + 3] = bytes === 4 ? buf[at + 3] : 255;
    }
  };
  if (type === 2 || type === 3) {
    if (p + n * bytes > buf.length) throw new UnsupportedImageError('Truncated TGA');
    for (let i = 0; i < n; i++, p += bytes) put(i, p);
  } else {
    let i = 0;
    while (i < n) {
      if (p >= buf.length) throw new UnsupportedImageError('Truncated TGA (RLE)');
      const h = buf[p++];
      const count = (h & 0x7f) + 1;
      if (h & 0x80) {
        for (let k = 0; k < count && i < n; k++) put(i++, p);
        p += bytes;
      } else {
        for (let k = 0; k < count && i < n; k++, p += bytes) put(i++, p);
      }
    }
  }
  // Bit 5 of the descriptor: 1 = top-left origin, 0 = bottom-left (flip rows).
  const topLeft = (desc & 0x20) !== 0;
  if (!topLeft) {
    const row = width * 4;
    const tmp = new Uint8Array(row);
    for (let y = 0; y < height >> 1; y++) {
      const a = y * row;
      const b = (height - 1 - y) * row;
      tmp.set(px.subarray(a, a + row));
      px.copyWithin(a, b, b + row);
      px.set(tmp, b);
    }
  }
  return { width, height, data: px };
}

// ---------------- DDS ----------------

const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const fourcc = (s: string) => s.charCodeAt(0) | (s.charCodeAt(1) << 8) | (s.charCodeAt(2) << 16) | (s.charCodeAt(3) << 24);

function rgb565(c: number): [number, number, number] {
  const r = (c >> 11) & 31;
  const g = (c >> 5) & 63;
  const b = c & 31;
  return [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)];
}

function decodeColorBlock(src: Uint8Array, o: number, out: Uint8Array, w: number, bx: number, by: number, h: number, dxt1: boolean) {
  const c0 = src[o] | (src[o + 1] << 8);
  const c1 = src[o + 2] | (src[o + 3] << 8);
  const p0 = rgb565(c0);
  const p1 = rgb565(c1);
  const pal: number[][] = [
    [...p0, 255],
    [...p1, 255],
  ];
  if (!dxt1 || c0 > c1) {
    pal.push([(2 * p0[0] + p1[0]) / 3, (2 * p0[1] + p1[1]) / 3, (2 * p0[2] + p1[2]) / 3, 255]);
    pal.push([(p0[0] + 2 * p1[0]) / 3, (p0[1] + 2 * p1[1]) / 3, (p0[2] + 2 * p1[2]) / 3, 255]);
  } else {
    pal.push([(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, (p0[2] + p1[2]) / 2, 255]);
    pal.push([0, 0, 0, 0]);
  }
  const bits = u32(src, o + 4);
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      const px = bx + x;
      const py = by + y;
      if (px >= w || py >= h) continue;
      const c = pal[(bits >> (2 * (y * 4 + x))) & 3];
      const i = (py * w + px) * 4;
      out[i] = c[0];
      out[i + 1] = c[1];
      out[i + 2] = c[2];
      if (dxt1) out[i + 3] = c[3];
    }
  }
}

function decodeBlockCompressed(src: Uint8Array, off: number, w: number, h: number, format: 'dxt1' | 'dxt3' | 'dxt5'): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  const blockSize = format === 'dxt1' ? 8 : 16;
  const bw = Math.ceil(w / 4);
  const bh = Math.ceil(h / 4);
  if (off + bw * bh * blockSize > src.length) throw new UnsupportedImageError('Truncated DDS');
  let o = off;
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++, o += blockSize) {
      if (format === 'dxt1') {
        decodeColorBlock(src, o, out, w, bx * 4, by * 4, h, true);
        continue;
      }
      decodeColorBlock(src, o + 8, out, w, bx * 4, by * 4, h, false);
      // alpha
      const alphas = new Array<number>(16);
      if (format === 'dxt3') {
        for (let k = 0; k < 16; k++) {
          const byte = src[o + (k >> 1)];
          const nib = k & 1 ? byte >> 4 : byte & 15;
          alphas[k] = nib * 17;
        }
      } else {
        const a0 = src[o];
        const a1 = src[o + 1];
        const pal = [a0, a1];
        if (a0 > a1) for (let k = 1; k <= 6; k++) pal.push(((7 - k) * a0 + k * a1) / 7);
        else {
          for (let k = 1; k <= 4; k++) pal.push(((5 - k) * a0 + k * a1) / 5);
          pal.push(0, 255);
        }
        // 48 bits of 3-bit indices
        let lo = u32(src, o + 2);
        let hi = src[o + 6] | (src[o + 7] << 8);
        for (let k = 0; k < 16; k++) {
          alphas[k] = pal[lo & 7];
          lo = (lo >>> 3) | ((hi & 7) << 29);
          hi >>>= 3;
        }
      }
      for (let k = 0; k < 16; k++) {
        const px = bx * 4 + (k & 3);
        const py = by * 4 + (k >> 2);
        if (px < w && py < h) out[(py * w + px) * 4 + 3] = alphas[k];
      }
    }
  }
  return out;
}

function maskShift(mask: number): [number, number] {
  if (!mask) return [0, 0];
  let shift = 0;
  while (((mask >>> shift) & 1) === 0) shift++;
  let bits = 0;
  while (((mask >>> (shift + bits)) & 1) === 1) bits++;
  return [shift, bits];
}

export function decodeDds(buf: Uint8Array): RgbaImage {
  if (buf.length < 128 || u32(buf, 0) !== fourcc('DDS ')) throw new UnsupportedImageError('Not a DDS file');
  const height = u32(buf, 12);
  const width = u32(buf, 16);
  if (!width || !height || width > 8192 || height > 8192) throw new UnsupportedImageError('Bad DDS dimensions');
  const pfFlags = u32(buf, 80);
  const four = u32(buf, 84);
  let off = 128;
  if (pfFlags & 0x4) {
    let fmt: 'dxt1' | 'dxt3' | 'dxt5' | null = null;
    if (four === fourcc('DXT1')) fmt = 'dxt1';
    else if (four === fourcc('DXT3')) fmt = 'dxt3';
    else if (four === fourcc('DXT5')) fmt = 'dxt5';
    else if (four === fourcc('DX10')) {
      const dxgi = u32(buf, 128);
      off = 148;
      if (dxgi === 71 || dxgi === 72) fmt = 'dxt1';
      else if (dxgi === 74 || dxgi === 75) fmt = 'dxt3';
      else if (dxgi === 77 || dxgi === 78) fmt = 'dxt5';
      else if (dxgi === 28 || dxgi === 29 || dxgi === 87 || dxgi === 91) {
        // R8G8B8A8 / B8G8R8A8
        const bgra = dxgi === 87 || dxgi === 91;
        const n = width * height;
        if (off + n * 4 > buf.length) throw new UnsupportedImageError('Truncated DDS');
        const out = new Uint8Array(n * 4);
        for (let i = 0; i < n; i++) {
          const s = off + i * 4;
          out[i * 4] = buf[s + (bgra ? 2 : 0)];
          out[i * 4 + 1] = buf[s + 1];
          out[i * 4 + 2] = buf[s + (bgra ? 0 : 2)];
          out[i * 4 + 3] = buf[s + 3];
        }
        return { width, height, data: out };
      } else throw new UnsupportedImageError(`DDS DXGI format ${dxgi} not supported`);
    } else throw new UnsupportedImageError('DDS compression not supported');
    return { width, height, data: decodeBlockCompressed(buf, off, width, height, fmt!) };
  }
  // Uncompressed with channel masks
  const bitCount = u32(buf, 88);
  if (bitCount !== 32 && bitCount !== 24) throw new UnsupportedImageError(`DDS ${bitCount}bpp not supported`);
  const hasAlpha = (pfFlags & 0x1) !== 0;
  const masks = [u32(buf, 92), u32(buf, 96), u32(buf, 100), hasAlpha ? u32(buf, 104) : 0];
  const ms = masks.map(maskShift);
  const bytes = bitCount / 8;
  const n = width * height;
  if (off + n * bytes > buf.length) throw new UnsupportedImageError('Truncated DDS');
  const out = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const s = off + i * bytes;
    const v = bytes === 4 ? u32(buf, s) : buf[s] | (buf[s + 1] << 8) | (buf[s + 2] << 16);
    for (let c = 0; c < 4; c++) {
      const [shift, bits] = ms[c];
      if (!bits) {
        out[i * 4 + c] = c === 3 ? 255 : 0;
        continue;
      }
      const raw = (v >>> shift) & ((1 << bits) - 1);
      out[i * 4 + c] = bits === 8 ? raw : Math.round((raw * 255) / ((1 << bits) - 1));
    }
  }
  return { width, height, data: out };
}

// ---------------- sampling ----------------

/** Bilinear sample at normalized coordinates (u,v ∈ [0,1]); returns RGBA (0-255). */
export function sample(img: RgbaImage, u: number, v: number, out: Float32Array) {
  const x = Math.min(Math.max(u * img.width - 0.5, 0), img.width - 1);
  const y = Math.min(Math.max(v * img.height - 0.5, 0), img.height - 1);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, img.width - 1);
  const y1 = Math.min(y0 + 1, img.height - 1);
  const fx = x - x0;
  const fy = y - y0;
  const d = img.data;
  const i00 = (y0 * img.width + x0) * 4;
  const i10 = (y0 * img.width + x1) * 4;
  const i01 = (y1 * img.width + x0) * 4;
  const i11 = (y1 * img.width + x1) * 4;
  for (let c = 0; c < 4; c++) {
    const top = d[i00 + c] * (1 - fx) + d[i10 + c] * fx;
    const bot = d[i01 + c] * (1 - fx) + d[i11 + c] * fx;
    out[c] = top * (1 - fy) + bot * fy;
  }
}

/** Downscale (box-ish via bilinear) so thumbnails stay small as data URLs. */
export function resize(img: RgbaImage, maxSide: number): RgbaImage {
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  if (scale === 1) return img;
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const out = new Uint8Array(w * h * 4);
  const px = new Float32Array(4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      sample(img, (x + 0.5) / w, (y + 0.5) / h, px);
      const i = (y * w + x) * 4;
      out[i] = px[0];
      out[i + 1] = px[1];
      out[i + 2] = px[2];
      out[i + 3] = px[3];
    }
  }
  return { width: w, height: h, data: out };
}

// ---------------- colour analysis ----------------

/**
 * Most prominent "real" colour in an image — saturated or at least not near-white/black —
 * by coarse histogram. Used to theme the launcher from a flag when no other colour is known.
 */
export function dominantColor(img: RgbaImage): [number, number, number] | null {
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
  const d = img.data;
  const step = Math.max(1, Math.floor((img.width * img.height) / 20000));
  for (let i = 0; i < img.width * img.height; i += step) {
    const o = i * 4;
    if (d[o + 3] < 128) continue;
    const r = d[o];
    const g = d[o + 1];
    const b = d[o + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    if (max < 40 || (min > 215 && sat < 0.15)) continue; // skip near-black and near-white
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    const bin = bins.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    const w = 1 + sat * 2; // prefer saturated colours
    bin.n += w;
    bin.r += r * w;
    bin.g += g * w;
    bin.b += b * w;
    bins.set(key, bin);
  }
  let best: { n: number; r: number; g: number; b: number } | null = null;
  for (const b of bins.values()) if (!best || b.n > best.n) best = b;
  return best ? [Math.round(best.r / best.n), Math.round(best.g / best.n), Math.round(best.b / best.n)] : null;
}

// ---------------- PNG ----------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(parts: Uint8Array[]): number {
  let c = 0xffffffff;
  for (const p of parts) for (let i = 0; i < p.length; i++) c = CRC_TABLE[(c ^ p[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const t = Buffer.from(type, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32([t, data]));
  return Buffer.concat([len, t, Buffer.from(data), crc]);
}

export function encodePng(img: RgbaImage): Buffer {
  const { width, height, data } = img;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    Buffer.from(data.buffer, data.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

export const toDataUrl = (img: RgbaImage) => `data:image/png;base64,${encodePng(img).toString('base64')}`;
