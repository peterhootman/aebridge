// Magic-byte sniffing and pixel size for the image formats Figma serves (PNG, JPEG, GIF, WebP). No decoding, no re-encoding:
// the bytes the extractor or the REST image endpoint returned are written as they are (section 9.2).

export type ImageMime = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | 'application/octet-stream';

export function sniffMime(b: Uint8Array): ImageMime {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return 'application/octet-stream';
}

export function extFor(mime: string): string {
  switch (mime) {
    case 'image/png':
      return 'png';
    case 'image/jpeg':
      return 'jpg';
    case 'image/gif':
      return 'gif';
    case 'image/webp':
      return 'webp';
    default:
      return 'bin';
  }
}

function u16be(b: Uint8Array, o: number): number {
  return ((b[o] as number) << 8) | (b[o + 1] as number);
}
function u32be(b: Uint8Array, o: number): number {
  return (((b[o] as number) << 24) >>> 0) + ((b[o + 1] as number) << 16) + ((b[o + 2] as number) << 8) + (b[o + 3] as number);
}
function u16le(b: Uint8Array, o: number): number {
  return (b[o] as number) | ((b[o + 1] as number) << 8);
}

/** Pixel size from the header, or null when the format or the header is not understood. */
export function imageSize(b: Uint8Array): { w: number; h: number } | null {
  const mime = sniffMime(b);
  if (mime === 'image/png' && b.length >= 24) return { w: u32be(b, 16), h: u32be(b, 20) };
  if (mime === 'image/gif' && b.length >= 10) return { w: u16le(b, 6), h: u16le(b, 8) };
  if (mime === 'image/jpeg') {
    let o = 2;
    while (o + 9 < b.length) {
      if (b[o] !== 0xff) return null;
      const marker = b[o + 1] as number;
      const len = u16be(b, o + 2);
      // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { w: u16be(b, o + 7), h: u16be(b, o + 5) };
      }
      o += 2 + len;
    }
    return null;
  }
  if (mime === 'image/webp' && b.length >= 30) {
    const chunk = String.fromCharCode(b[12] as number, b[13] as number, b[14] as number, b[15] as number);
    if (chunk === 'VP8X') return { w: 1 + ((b[24] as number) | ((b[25] as number) << 8) | ((b[26] as number) << 16)), h: 1 + ((b[27] as number) | ((b[28] as number) << 8) | ((b[29] as number) << 16)) };
    if (chunk === 'VP8 ') return { w: u16le(b, 26) & 0x3fff, h: u16le(b, 28) & 0x3fff };
    if (chunk === 'VP8L') {
      const bits = (b[21] as number) | ((b[22] as number) << 8) | ((b[23] as number) << 16) | ((b[24] as number) << 24);
      return { w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1 };
    }
  }
  return null;
}
