// Builders for synthetic TGA / DDS assets used by tests and the demo install.
type Px = (x: number, y: number) => [number, number, number, number];

/** 32-bit TGA. `rle` writes run-length packets; `topLeft` sets the origin bit. */
export function makeTga(w: number, h: number, px: Px, opts: { rle?: boolean; topLeft?: boolean } = {}): Uint8Array {
  const header = new Uint8Array(18);
  header[2] = opts.rle ? 10 : 2;
  header[12] = w & 255;
  header[13] = w >> 8;
  header[14] = h & 255;
  header[15] = h >> 8;
  header[16] = 32;
  header[17] = 8 | (opts.topLeft ? 0x20 : 0);
  const body: number[] = [];
  for (let row = 0; row < h; row++) {
    const y = opts.topLeft ? row : h - 1 - row;
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = px(x, y);
      if (opts.rle) body.push(0); // raw packet of 1 pixel
      body.push(b, g, r, a);
    }
  }
  const out = new Uint8Array(18 + body.length);
  out.set(header);
  out.set(body, 18);
  return out;
}

function ddsHeader(w: number, h: number, pfFlags: number, fourcc: string | null, bits = 0, masks: number[] = [0, 0, 0, 0]): Uint8Array {
  const b = Buffer.alloc(128);
  b.write('DDS ', 0, 'latin1');
  b.writeUInt32LE(124, 4);
  b.writeUInt32LE(0x1007, 8);
  b.writeUInt32LE(h, 12);
  b.writeUInt32LE(w, 16);
  b.writeUInt32LE(32, 76);
  b.writeUInt32LE(pfFlags, 80);
  if (fourcc) b.write(fourcc, 84, 'latin1');
  b.writeUInt32LE(bits, 88);
  masks.forEach((m, i) => b.writeUInt32LE(m >>> 0, 92 + i * 4));
  return new Uint8Array(b);
}

/** Uncompressed 32-bit BGRA DDS with explicit channel masks. */
export function makeDds(w: number, h: number, px: Px): Uint8Array {
  const head = ddsHeader(w, h, 0x41, null, 32, [0x00ff0000, 0x0000ff00, 0x000000ff, 0xff000000]);
  const body = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = px(x, y);
      body.set([b, g, r, a], (y * w + x) * 4);
    }
  const out = new Uint8Array(head.length + body.length);
  out.set(head);
  out.set(body, head.length);
  return out;
}

/** 4×4 DXT1 (or DXT5 with constant alpha) image of a single 565 colour. */
export function makeSolidDxt(color565: number, format: 'DXT1' | 'DXT5', alpha = 255): Uint8Array {
  const head = ddsHeader(4, 4, 0x4, format);
  const color = [color565 & 255, color565 >> 8, color565 & 255, color565 >> 8, 0, 0, 0, 0];
  const block = format === 'DXT1' ? color : [alpha, alpha, 0, 0, 0, 0, 0, 0, ...color];
  const out = new Uint8Array(head.length + block.length);
  out.set(head);
  out.set(block, head.length);
  return out;
}
