// FNV-1a 32-bit over the UTF-8 bytes of a string, printed as 8 lowercase hex digits (the planHash of section
// 9.2). UTF-8 is encoded by hand because the sandbox is not guaranteed to have TextEncoder.

export function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  const byte = (b: number): void => {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  };
  for (let i = 0; i < text.length; i++) {
    let c = text.charCodeAt(i);
    if (c >= 0xd800 && c < 0xdc00 && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d < 0xe000) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        i++;
      }
    }
    if (c < 0x80) byte(c);
    else if (c < 0x800) {
      byte(0xc0 | (c >> 6));
      byte(0x80 | (c & 63));
    } else if (c < 0x10000) {
      byte(0xe0 | (c >> 12));
      byte(0x80 | ((c >> 6) & 63));
      byte(0x80 | (c & 63));
    } else {
      byte(0xf0 | (c >> 18));
      byte(0x80 | ((c >> 12) & 63));
      byte(0x80 | ((c >> 6) & 63));
      byte(0x80 | (c & 63));
    }
  }
  return ('0000000' + (h >>> 0).toString(16)).slice(-8);
}

/** Rounds to 1e-3 for the hash lines; -0 prints as 0. */
export function r3(v: unknown): string {
  const n = typeof v === 'number' && isFinite(v) ? Math.round(v * 1000) / 1000 : 0;
  return String(n === 0 ? 0 : n);
}
