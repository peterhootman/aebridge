// What project.save writes: a RIFX 'Egg!' file carrying exactly what src/ae/rifx.ts reads back from a real
// .aep, so Node reassembles run.json and the export from the fake's own project the way it does from AE's:
//   - every project item's name as a Utf8 chunk (the folder-name channel, AEB:<name>:<index>:<chunk>, 6.8), and its comment as a cmta, which
//     an empty comment does not have (measured p45);
//   - per layer a LIST(Layr) whose first Utf8 is the layer name, its comment as a cmta (measured p45), then in depth-first walk order a tdmn for
//     every gradient paint, and for every ADBE Vector Grad Colors stream a tdmn record followed by the stream LIST:
//     LIST(GCst){ LIST(tdbs), [LIST(list){ lhd3, ldat x keys }], LIST(GCky){ Utf8 <prop.map> } } when the stream was written, and no
//     stream at all when it is the untouched default (measured p02 F0: untouched default streams are not serialized); a keyed stream no preset
//     wrote carries the default white-to-black blob (measured p02 L_probe0).
// Nothing else of AE's format is reproduced; the fake reopens its own saves from an in-memory snapshot.
import type { FakeAe } from './host.ts';
import type { ProjectApi } from './model/items.ts';
import { CompItemApi } from './model/items.ts';
import { propMapXml } from './model/presets.ts';
import type { PropNode } from './model/props.ts';

function chunk(id: string, payload: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.write(id, 0, 4, 'latin1');
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload, payload.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
}

function list(type: string, children: Buffer[]): Buffer {
  return chunk('LIST', Buffer.concat([Buffer.from(type, 'latin1'), ...children]));
}

const utf8 = (s: string): Buffer => chunk('Utf8', Buffer.from(s, 'utf8'));

function tdmn(mn: string): Buffer {
  const b = Buffer.alloc(40);
  b.write(mn, 0, 'latin1');
  return chunk('tdmn', b);
}

// AE's default gradient (white to black, both alphas 1): what a keyed stream that no preset touched carries (measured
// p02, L_probe0: addKey(0.5) on a fresh G-Fill saved this blob).
const DEFAULT_STOPS_XML = propMapXml({
  color: [{ pos: 0, mid: 0.5, rgb: [1, 1, 1] }, { pos: 1, mid: 0.5, rgb: [0, 0, 0] }],
  alpha: [{ pos: 0, mid: 0.5, a: 1 }, { pos: 1, mid: 0.5, a: 1 }],
});

function gradStream(host: FakeAe, p: PropNode): Buffer[] {
  const xml = p.grad?.xml ?? (p.keys.length > 0 ? DEFAULT_STOPS_XML : null);
  if (xml === null && p.keys.length === 0) {
    host._trap('grad-colors-untouched-absent', p.path(), 'untouched Grad Colors stream not serialized');
    host._trap('grad-untouched-no-stream', p.path(), 'its paint tdmn stands alone');
    return [];
  }
  const out: Buffer[] = [tdmn('ADBE Vector Grad Colors')];
  const parts: Buffer[] = [list('tdbs', [])];
  if (p.keys.length > 0) parts.push(list('list', [chunk('lhd3', Buffer.alloc(52)), ...p.keys.map(() => chunk('ldat', Buffer.alloc(64)))]));
  if (xml !== null) parts.push(list('GCky', [utf8(xml)]));
  out.push(list('GCst', parts));
  return out;
}

const PAINTS = new Set(['ADBE Vector Graphic - G-Fill', 'ADBE Vector Graphic - G-Stroke']);

/** A comment as AE saves it: UTF-8, CR and LF kept, and no chunk at all when it is empty (measured p45). */
const cmta = (comment: string): Buffer[] => (comment === '' ? [] : [chunk('cmta', Buffer.from(comment, 'utf8'))]);

export function serializeProject(host: FakeAe, project: ProjectApi): Buffer {
  const items: Buffer[] = [];
  for (const it of project._items) {
    const kids: Buffer[] = [utf8(it._name), ...cmta(it._comment)];
    if (it instanceof CompItemApi) {
      for (const l of it._layers) {
        const lk: Buffer[] = [utf8(l.name), ...cmta(l._comment)];
        if (/[\r\n]/.test(l._comment)) host._trap('cmta-keeps-comment', `layer#${l._id}`, 'a comment of two lines stands whole in its cmta');
        for (const n of l._root.descendants()) {
          if (n.isGroup() && PAINTS.has(n.mn)) lk.push(tdmn(n.mn));
          if (!n.isGroup() && n.mn === 'ADBE Vector Grad Colors') lk.push(...gradStream(host, n as PropNode));
        }
        kids.push(list('Layr', lk));
      }
    }
    items.push(list('Item', kids));
  }
  const body = Buffer.concat([Buffer.from('Egg!', 'latin1'), list('Fold', items)]);
  const header = Buffer.alloc(8);
  header.write('RIFX', 0, 4, 'latin1');
  header.writeUInt32BE(body.length, 4);
  return Buffer.concat([header, body]);
}

/** Deep copy of a project graph for reopen (app.open); host references are shared, everything else copied. */
export function cloneGraph<T>(root: T, host: FakeAe): T {
  const memo = new Map<object, unknown>();
  const go = (v: unknown): unknown => {
    if (v === null || typeof v !== 'object') return v;
    if (v === host || Buffer.isBuffer(v)) return v;
    const seen = memo.get(v);
    if (seen !== undefined) return seen;
    if (Array.isArray(v)) {
      const a: unknown[] = [];
      memo.set(v, a);
      for (const x of v) a.push(go(x));
      return a;
    }
    if (v instanceof Map) {
      const m = new Map();
      memo.set(v, m);
      for (const [k, x] of v) m.set(go(k), go(x));
      return m;
    }
    if (v instanceof Set) {
      const s = new Set();
      memo.set(v, s);
      for (const x of v) s.add(go(x));
      return s;
    }
    const o = Object.create(Object.getPrototypeOf(v) as object) as Record<string, unknown>;
    memo.set(v, o);
    for (const k of Object.keys(v)) o[k] = go((v as Record<string, unknown>)[k]);
    return o;
  };
  return go(root) as T;
}
