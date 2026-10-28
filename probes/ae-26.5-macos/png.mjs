// png.mjs : minimal PNG decoder (8-bit RGB/RGBA/Gray, non-interlaced) + pixel sampler. usage: node png.mjs file.png x,y x,y ...
import fs from 'node:fs';
import zlib from 'node:zlib';
export function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let off = 8, w = 0, h = 0, depth = 0, ctype = 0, interlace = 0; const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off), type = buf.toString('latin1', off + 4, off + 8), data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; ctype = data[9]; interlace = data[12]; }
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if ((depth !== 8 && depth !== 16) || interlace !== 0) throw new Error(`unsupported PNG depth=${depth} interlace=${interlace}`);
  const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[ctype];
  const bps = depth / 8;              // bytes per sample
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * ch * bps, out = Buffer.alloc(h * stride);
  let p = 0;
  for (let y = 0; y < h; y++) {
    const f = raw[p++]; const row = y * stride, prev = row - stride;
    for (let x = 0; x < stride; x++) {
      const bpp = ch * bps;
      const a = x >= bpp ? out[row + x - bpp] : 0, b = y > 0 ? out[prev + x] : 0, c = (y > 0 && x >= bpp) ? out[prev + x - bpp] : 0;
      let v = raw[p++];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c); }
      out[row + x] = v & 255;
    }
  }
  return { width: w, height: h, channels: ch, depth, data: out,
    px(x, y) { const i = (y * w + x) * ch * bps; if (bps === 1) return [...out.subarray(i, i + ch)]; const o = []; for (let k = 0; k < ch; k++) o.push(out.readUInt16BE(i + k * 2)); return o; },
    px8(x, y) { return this.px(x, y).map(v => bps === 1 ? v : Math.round(v / 257)); } };
}
import path from 'node:path';
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const img = decodePng(fs.readFileSync(process.argv[2]));
  console.log(`${process.argv[2]}: ${img.width}x${img.height} ch=${img.channels} depth=${img.depth}`);
  for (const a of process.argv.slice(3)) { const [x, y] = a.split(',').map(Number); console.log(`  (${x},${y}) = ${JSON.stringify(img.px(x, y))}${img.depth === 16 ? ' (8-bit equiv ' + JSON.stringify(img.px8(x, y)) + ')' : ''}`); }
}
