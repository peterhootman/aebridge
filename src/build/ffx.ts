// Gradient preset generator: a RIFX FaFX (.ffx) that carries only `ADBE Vector Grad Colors` (ARCHITECTURE.md sections
// 6.6 and 10.12). Ported from the research tool followup-1/tools/gen_ffx.py, whose byte constants come from AEUX's
// template_grad2 (written by AE CC 2014); probes/ae-26.5-macos/scripts/gen_probe_ffx.py produced the eighteen measured
// files under probes/ae-26.5-macos/data/ with it, and AE 26.5 applied every one (probe p02).
//
// Measured facts the generator relies on (p02): AE writes the Colors stream into whatever G-Fill or G-Stroke is selected,
// so the tdsp path inside the file is the AEUX template's (Root Vectors > Vector Group tdix 0 > Vectors Group > the paint
// at tdix 2 > Grad Colors) and is never tailored to the target; stops may be written unsorted (AE re-sorts); the raw AEUX
// template with its `points[i].rampPoint` placeholders is silently ignored by AE (the default white-to-black gradient
// renders), so no generated file may carry placeholder text and genFfx asserts it.
import { createHash } from 'node:crypto';
import type { GradientStops } from '../ir/types.ts';

export type PaintKind = 'fill' | 'stroke';
export type FfxPath = readonly (readonly [number, string])[];

const HEAD = Buffer.from('00000003000000570000000100000000', 'hex');
const BESO = Buffer.from('00000001000000010000000000006000001800000000000400010001078004383ff00000000000003ff000000000000000000000ffffffff', 'hex');
const TDB4 = Buffer.from(
  'db99000100070000ffffffff000060003f1a36e2eb1c432d3ff00000000000003ff00000000000003ff00000000000003ff00000000000000001000800000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000000000000000000000000000000',
  'hex',
);
if (HEAD.length !== 16 || BESO.length !== 56 || TDB4.length !== 124) throw new Error('ffx: template constants have the wrong length');

export const PAINT_MATCHNAME: Readonly<Record<PaintKind, string>> = {
  fill: 'ADBE Vector Graphic - G-Fill',
  stroke: 'ADBE Vector Graphic - G-Stroke',
};

/** The AEUX template path with the paint's matchName: the same tdix values for every target (measured irrelevant, p02). */
export function templatePath(kind: PaintKind): FfxPath {
  return [
    [-1, 'ADBE Root Vectors Group'],
    [0, 'ADBE Vector Group'],
    [-1, 'ADBE Vectors Group'],
    [2, PAINT_MATCHNAME[kind]],
    [-1, 'ADBE Vector Grad Colors'],
  ];
}

function chunk(id: string, data: Buffer): Buffer {
  if (id.length !== 4) throw new Error(`ffx: chunk id ${JSON.stringify(id)} is not four characters`);
  const head = Buffer.alloc(8);
  head.write(id, 0, 'latin1');
  head.writeUInt32BE(data.length, 4);
  return Buffer.concat(data.length % 2 ? [head, data, Buffer.alloc(1)] : [head, data]);
}

function list(type: string, ...children: Buffer[]): Buffer {
  return chunk('LIST', Buffer.concat([Buffer.from(type, 'latin1'), ...children]));
}

function i32(v: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeInt32BE(v, 0);
  return b;
}

function tdmn(name: string): Buffer {
  if (!/^[\x20-\x7e]*$/.test(name) || name.length >= 40) throw new Error(`ffx: matchName ${JSON.stringify(name)} must be ASCII and under 40 bytes`);
  const b = Buffer.alloc(40);
  b.write(name, 0, 'latin1');
  return chunk('tdmn', b);
}

function tdsp(p: FfxPath): Buffer {
  return list('tdsp', chunk('tdot', i32(-1)), chunk('tdpl', i32(p.length)), ...p.map(([ix, mn]) => list('tdsi', chunk('tdix', i32(ix)), tdmn(mn))));
}

/**
 * Python's '%.8f' exactly: the double's exact binary value rounded half to even at 8 decimals, with the sign of the
 * value kept (so -0 and tiny negatives print as -0.00000000, as the Python generator wrote them).
 */
export function formatFixed8(v: number): string {
  if (!Number.isFinite(v)) throw new RangeError(`ffx: stop value ${String(v)} is not finite`);
  const neg = v < 0 || Object.is(v, -0);
  const dv = new DataView(new ArrayBuffer(8));
  dv.setFloat64(0, Math.abs(v));
  const hi = dv.getUint32(0);
  const lo = dv.getUint32(4);
  const expBits = (hi >>> 20) & 0x7ff;
  let mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let e: number;
  if (expBits === 0) e = -1074;
  else {
    mant |= 1n << 52n;
    e = expBits - 1075;
  }
  const scale = 100000000n;
  let q: bigint;
  if (e >= 0) q = mant * scale * (1n << BigInt(e));
  else {
    const den = 1n << BigInt(-e);
    const num = mant * scale;
    q = num / den;
    const twice = (num % den) * 2n;
    if (twice > den || (twice === den && (q & 1n) === 1n)) q += 1n;
  }
  const digits = q.toString().padStart(9, '0');
  return `${neg ? '-' : ''}${digits.slice(0, -8)}.${digits.slice(-8)}`;
}

function stopList(key: 'Alpha Stops' | 'Color Stops', rows: number[][]): string[] {
  const f = (v: number): string => `<float>${formatFixed8(v)}</float>`;
  const out = ['<prop.pair>', `<key>${key}</key>`, '<prop.list>', '<prop.pair>', '<key>Stops List</key>', '<prop.list>'];
  rows.forEach((row, n) => {
    out.push('<prop.pair>', `<key>Stop-${n}</key>`, '<prop.list>', '<prop.pair>', `<key>${key === 'Alpha Stops' ? 'Stops Alpha' : 'Stops Color'}</key>`, '<array>', '<array.type><float/></array.type>');
    for (const v of row) out.push(f(v));
    out.push('</array>', '</prop.pair>', '</prop.list>', '</prop.pair>');
  });
  out.push('</prop.list>', '</prop.pair>', '<prop.pair>', '<key>Stops Size</key>', `<int type='unsigned' size='32'>${rows.length}</int>`, '</prop.pair>', '</prop.list>', '</prop.pair>');
  return out;
}

/** The `<prop.map>` XML of a stop list: alpha rows [pos, mid, a], color rows [pos, mid, r, g, b, 1]. */
export function gradientXml(stops: GradientStops): Buffer {
  checkStops(stops);
  const lines = ["<?xml version='1.0'?>", "<prop.map version='4'>", '<prop.list>', '<prop.pair>', '<key>Gradient Color Data</key>', '<prop.list>'];
  lines.push(...stopList('Alpha Stops', stops.alpha.map((s) => [s.pos, s.mid, s.a])));
  lines.push(...stopList('Color Stops', stops.color.map((s) => [s.pos, s.mid, s.rgb[0], s.rgb[1], s.rgb[2], 1.0])));
  lines.push('</prop.list>', '</prop.pair>', '<prop.pair>', '<key>Gradient Colors</key>', '<string>1.0</string>', '</prop.pair>', '</prop.list>', '</prop.map>', '');
  return Buffer.from(lines.join('\n'), 'utf8');
}

/** The RIFX FaFX file around a prop.map blob at a tdsp path (gen_ffx.py build()). */
export function buildFfx(xml: Buffer, p: FfxPath, streamName = 'Colors'): Buffer {
  const name = Buffer.from(streamName + '\0', 'latin1');
  const tdbs = list('tdbs', chunk('tdsb', i32(1)), chunk('tdsn', name), chunk('tdb4', TDB4), chunk('cdat', i32(0)));
  const gcky = list('GCky', chunk('Utf8', xml));
  const besc = list('besc', chunk('beso', BESO), tdsp(p), chunk('tdsn', name), tdsp([[-1, 'ADBE End of path sentinel']]), list('GCst', tdbs, gcky));
  const body = Buffer.concat([Buffer.from('FaFX', 'latin1'), chunk('head', HEAD), besc]);
  const head = Buffer.alloc(8);
  head.write('RIFX', 0, 'latin1');
  head.writeUInt32BE(body.length, 4);
  return Buffer.concat([head, body]);
}

const PLACEHOLDER = /points\s*\[|rampPoint|midPoint|\{\{|\$\{/g;

/** Placeholder spellings of the AEUX template left in a preset (an empty list for a shippable file). */
export function findPlaceholders(buf: Uint8Array): string[] {
  const text = Buffer.from(buf).toString('latin1');
  return [...new Set(text.match(PLACEHOLDER) ?? [])];
}

function checkStops(stops: GradientStops): void {
  if (!stops || !Array.isArray(stops.color) || !Array.isArray(stops.alpha)) throw new TypeError('ffx: stops need color and alpha lists');
  if (stops.color.length === 0 || stops.alpha.length === 0) throw new RangeError('ffx: a gradient needs at least one color stop and one alpha stop');
  for (const s of stops.color) for (const v of [s.pos, s.mid, ...s.rgb]) if (!Number.isFinite(v)) throw new RangeError('ffx: non-finite color stop value');
  for (const s of stops.alpha) for (const v of [s.pos, s.mid, s.a]) if (!Number.isFinite(v)) throw new RangeError('ffx: non-finite alpha stop value');
}

/**
 * One preset file for a stop list and paint kind (section 6.6): the AEUX path template with the stops substituted.
 * Throws when the result carries placeholder text (CI asserts the same on every generated file).
 */
export function genFfx(stops: GradientStops, kind: PaintKind): Buffer {
  if (kind !== 'fill' && kind !== 'stroke') throw new TypeError(`genFfx: kind must be 'fill' or 'stroke', got ${String(kind)}`);
  const buf = buildFfx(gradientXml(stops), templatePath(kind));
  const left = findPlaceholders(buf);
  if (left.length) throw new Error(`genFfx: placeholder text survived: ${left.join(', ')}`);
  return buf;
}

/**
 * The canonical text a preset's sha256 is taken over: the paint kind and the stop list, each number as Python's %.8f
 * (the precision the file carries), so two stop lists that write identical files share one preset.
 */
export function presetKey(stops: GradientStops, kind: PaintKind): string {
  checkStops(stops);
  const color = stops.color.map((s) => [s.pos, s.mid, ...s.rgb].map(formatFixed8).join(',')).join(';');
  const alpha = stops.alpha.map((s) => [s.pos, s.mid, s.a].map(formatFixed8).join(',')).join(';');
  return `aeb-ffx-1|${kind}|color:${color}|alpha:${alpha}`;
}

/** sha256 (hex) of presetKey: the `<sha>` of presets/<sha>.ffx and of AEB_MANIFEST.presets[].sha. */
export function presetSha(stops: GradientStops, kind: PaintKind): string {
  return createHash('sha256').update(presetKey(stops, kind)).digest('hex');
}
