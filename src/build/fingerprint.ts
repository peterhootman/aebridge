// Per-property fingerprints (ARCHITECTURE.md section 3.2, Snapshot comment): a Node-only concept used by `aeb diff` and
// REPORT.md; the exporter never computes one. The canonical string is
//   matchPath.join('/') + '|' + propertyValueType + '|' + body
// where body is, for a static property, the AE-native value with every number rounded to 3 decimals absolute, and for a
// keyed property the keys in order, each 't|v|interpIn|interpOut|easeIn|easeOut|tanIn|tanOut' with t in seconds rounded
// to 4 decimals and every other number to 3 decimals, arrays joined by ',', keys joined by '\n'. Eases are written as
// 'speed,influence' pairs joined by ','; objects (Shape and TextDocument values) as '{key=value;...}' with sorted keys;
// strings JSON-quoted; booleans 'true' and 'false'; null and absent fields as ''.
import { createHash } from 'node:crypto';
import type { AeEase, AeKeyData } from '../ir/types.ts';

export interface FingerprintKey {
  t: number; // seconds (AE keyTime)
  v: unknown; // AE-native value
  ae?: Partial<AeKeyData> | undefined;
}

export interface FingerprintProp {
  matchPath: readonly string[];
  type: string; // propertyValueType name (RawProperty.type)
  value?: unknown; // static, AE-native
  keys?: readonly FingerprintKey[] | undefined;
}

function fixed(n: number, decimals: number): string {
  if (!Number.isFinite(n)) throw new RangeError(`fingerprint: non-finite number ${String(n)}`);
  const p = 10 ** decimals;
  const r = Math.round(n * p) / p;
  return r === 0 ? '0' : String(r);
}

const MAX_DEPTH = 64; // AE-native values are shallow (vectors, shapes, text documents with runs)

/** The canonical text of an AE-native value (numbers to 3 decimals). */
export function canonicalValue(v: unknown, depth = 0): string {
  if (depth > MAX_DEPTH) throw new RangeError('fingerprint: value nested deeper than an AE property value can be');
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return fixed(v, 3);
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (Array.isArray(v)) return v.map((x) => canonicalValue(x, depth + 1)).join(',');
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
    return '{' + keys.map((k) => `${k}=${canonicalValue(o[k], depth + 1)}`).join(';') + '}';
  }
  throw new TypeError(`fingerprint: cannot canonicalize a ${typeof v}`);
}

function eases(list: readonly AeEase[] | undefined): string {
  if (!list) return '';
  return list.map((e) => `${fixed(e.speed, 3)},${fixed(e.influence, 3)}`).join(',');
}

/** The canonical string of a property, before hashing. */
export function canonicalProp(prop: FingerprintProp): string {
  if (!Array.isArray(prop.matchPath) || prop.matchPath.length === 0) throw new TypeError('fingerprint: matchPath must be a non-empty array');
  const head = `${prop.matchPath.join('/')}|${prop.type}|`;
  if (prop.keys && prop.keys.length) {
    const body = prop.keys
      .map((k) => {
        const ae = k.ae ?? {};
        return [fixed(k.t, 4), canonicalValue(k.v), ae.interpIn ?? '', ae.interpOut ?? '', eases(ae.easeIn), eases(ae.easeOut), canonicalValue(ae.tanIn ?? null), canonicalValue(ae.tanOut ?? null)].join('|');
      })
      .join('\n');
    return head + body;
  }
  return head + canonicalValue(prop.value);
}

/** sha256 (hex) of the canonical string of a property (section 3.2). */
export function fingerprint(prop: FingerprintProp): string {
  return createHash('sha256').update(canonicalProp(prop)).digest('hex');
}
