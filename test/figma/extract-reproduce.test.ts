// Sections 9.2 and 12.1: the built extract.plugin.js, run against a mock Plugin API document rebuilt from a committed
// capture, reproduces the captured replies (plan.json and every nodes-<k>.json) with the captured planHash and args.
// The mock is rebuilt from the dump itself: every recorded field becomes a property of a mock node (size becomes width
// and height, the `unknown` bag is spread back, parentId and childIds rebuild the tree), so a change to the extractor
// that alters what it reads or writes for these real frames (field names, MIXED handling, split thresholds) fails here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../../src/cli/test-util.ts';
import { DEFAULT_ARGS, mcpScript, type AebArgs } from '../../src/figma/mcp.ts';
import { runPaste } from './mock-plugin-api.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
// the extractor's UTF-8 count (src/figma/extract/nodes.ts utf8Bytes, which lives in the sandbox build): Node's own
const utf8Bytes = (text: string): number => Buffer.byteLength(text, 'utf8');
type Any = any;

const MCP = path.join(ROOT, 'test', 'fixtures', 'figma', 'mcp');

/** A mock figma global whose document holds exactly the nodes a dump recorded. */
function mockFromDump(dir: string): { figma: Any; plan: Any; replies: { file: string; reply: Any }[] } {
  const plan = JSON.parse(readFileSync(path.join(dir, 'plan.json'), 'utf8'));
  const replies = readdirSync(dir)
    .filter((f) => /^nodes-\d+\.json$/.test(f))
    .sort((a, b) => Number(/\d+/.exec(a)?.[0]) - Number(/\d+/.exec(b)?.[0]))
    .map((f) => ({ file: f, reply: JSON.parse(readFileSync(path.join(dir, f), 'utf8')) }));
  const records = new Map<string, Any>();
  for (const { reply } of replies) for (const n of reply.nodes ?? []) if (!records.has(n.id)) records.set(n.id, n);
  const byId = new Map<string, Any>();
  const MIXED = Symbol('figma.mixed');
  const make = (rec: Any): Any => {
    const node: Any = { parent: null, removed: false };
    let mixed: string[] = [];
    for (const [k, v] of Object.entries(rec)) {
      if (k === 'size') {
        node.width = (v as number[])[0];
        node.height = (v as number[])[1];
      } else if (k === 'unknown') {
        const { mixed: m, ...rest } = v as { mixed?: string[] };
        mixed = m ?? [];
        for (const [uk, uv] of Object.entries(rest)) {
          // <key>None holds the open (windingRule NONE) entries of a geometry list at their original index
          const base = /^(fillGeometry|strokeGeometry|vectorPaths)None$/.exec(uk)?.[1];
          if (!base) {
            node[uk] = uv;
            continue;
          }
          const arr = [...((rec[base] as Any[] | undefined) ?? [])];
          for (const e of uv as { index: number; data: string }[]) arr.splice(e.index, 0, { windingRule: 'NONE', data: e.data });
          node[base] = arr;
        }
      } else if (k === 'text') {
        const { segments, measured, ...props } = v as Any;
        Object.assign(node, props);
        node.getStyledTextSegments = (fields: string[]) =>
          (segments as Any[]).map((sg) => {
            const out: Any = { start: sg.start, end: sg.end, characters: sg.characters };
            for (const f of fields) if (f in sg) out[f] = sg[f];
            return out;
          });
        node.getRangeAllFontNames = (a: number, b: number) => {
          const out: Any[] = [];
          for (const sg of segments as Any[]) if (sg.end > a && sg.start < b && sg.fontName && !out.some((f) => f.family === sg.fontName.family && f.style === sg.fontName.style)) out.push(sg.fontName);
          return out;
        };
        node.clone = () => measuringClone(node, measured);
      } else if (k !== 'parentId' && k !== 'childIds' && !(Array.isArray(node[k]) && node[k].some((e: Any) => e && e.windingRule === 'NONE'))) node[k] = v;
    }
    for (const key of mixed) node[key.replace(/^text\./, '')] = MIXED;
    if (rec.type === 'INSTANCE' && typeof rec.mainComponentId === 'string') {
      const main = { id: rec.mainComponentId, parent: typeof rec.componentSetId === 'string' ? { id: rec.componentSetId, type: 'COMPONENT_SET' } : null };
      node.getMainComponentAsync = async () => main;
    }
    if (rec.type === 'GROUP') {
      for (const k of ['fillGeometry', 'strokeGeometry']) {
        Object.defineProperty(node, k, {
          get() {
            throw new Error(`in get_${k}: no such property '${k}' on GROUP node`);
          },
        });
      }
    }
    node.exportAsync = async () => {
      throw new Error('export is not part of this capture');
    };
    byId.set(rec.id, node);
    return node;
  };
  for (const rec of records.values()) make(rec);
  // Motion: the timelines on the nodes that own them (the plan's list), and each node's animations, manual keyframe
  // tracks and reactions from the nodes replies' motion blocks
  // (a node inside a frame with a timeline reports that timeline too, as the live capture shows)
  const under = (id: string): string[] => [id, ...((records.get(id)?.childIds ?? []) as string[]).flatMap(under)];
  for (const t of plan.motion?.timelines ?? []) {
    for (const id of under(t.id)) {
      const n = byId.get(id);
      if (n) n.timelines = [...(n.timelines ?? []), t];
    }
  }
  for (const { reply } of replies) {
    for (const t of reply.motion?.tracks ?? []) {
      const n = byId.get(t.nodeId);
      if (!n) continue;
      for (const k of ['animations', 'manualKeyframeTracks', 'reactions']) if (t[k] !== null && t[k] !== undefined) n[k] = t[k];
    }
  }
  // the frames' own parent as the capture recorded it (a page, or a section the extractor walks through)
  const topParent = [...records.values()].find((r) => !records.has(r.parentId))?.parentId ?? '0:1';
  const page: Any = { id: topParent, name: 'Page 1', type: 'PAGE', children: [] };
  page.appendChild = (c: Any) => {
    c.parent = page;
  };
  const doc: Any = { id: '0:0', name: plan.fileName, type: 'DOCUMENT', children: [page], documentColorProfile: plan.documentColorProfile, getPluginData: () => '' };
  page.parent = doc;
  for (const rec of records.values()) {
    const node = byId.get(rec.id);
    const kids = (rec.childIds ?? []).map((id: string) => byId.get(id)).filter(Boolean);
    if (rec.childIds) node.children = kids;
    for (const k of kids) k.parent = node;
    if (!byId.has(rec.parentId)) {
      node.parent = page;
      page.children.push(node);
    }
  }
  const images = new Map<string, Uint8Array>();
  for (const f of readdirSync(dir).filter((x) => /^image-.*\.json$/.test(x))) {
    const r = JSON.parse(readFileSync(path.join(dir, f), 'utf8'));
    if (typeof r.base64 === 'string') images.set(r.hash, new Uint8Array(Buffer.from(r.base64, 'base64')));
  }
  const figma: Any = {
    mixed: MIXED,
    root: doc,
    currentPage: page,
    async setCurrentPageAsync(p: Any) {
      figma.currentPage = p;
    },
    async getNodeByIdAsync(id: string) {
      return byId.get(id) ?? (id === page.id ? page : null);
    },
    getImageByHash: (h: string) => (images.has(h) ? { hash: h, getBytesAsync: async () => images.get(h) } : null),
    base64Encode: (b: Uint8Array) => Buffer.from(b).toString('base64'),
    async loadFontAsync() {},
  };
  return { figma, plan, replies };
}

/**
 * The text-measurement probe rebuilt from what it measured (src/figma/extract/text.ts measure): the HEIGHT pass returns
 * contentHeight, 'H' has its bottom on the first baseline, 'd' its top at the ascent above it, and the final height is
 * the line height. The page-root clone is appended and removed like the live one.
 */
function measuringClone(node: Any, m: Any): Any {
  if (!m) throw new Error('this capture recorded no measurement for the node');
  const align = node.textAutoResize === 'NONE' || node.textAutoResize === 'TRUNCATE' ? (node.textAlignVertical === 'CENTER' ? (node.height - m.contentHeight) / 2 : node.textAlignVertical === 'BOTTOM' ? node.height - m.contentHeight : 0) : 0;
  const base = m.firstBaselineFromTop - align;
  const probe: Any = { characters: node.characters, textAutoResize: node.textAutoResize, leadingTrim: 'NONE', parent: null };
  Object.defineProperty(probe, 'height', { get: () => (probe.textAutoResize === 'HEIGHT' ? m.contentHeight : probe.characters === 'H' || probe.characters === 'd' ? m.lineHeightPx : node.height) });
  Object.defineProperty(probe, 'absoluteBoundingBox', { get: () => ({ x: 0, y: 0, width: 10, height: probe.height }) });
  Object.defineProperty(probe, 'absoluteRenderBounds', { get: () => (probe.characters === 'H' ? { x: 0, y: 0, width: 5, height: base } : { x: 0, y: base - m.aeAscent, width: 5, height: m.aeAscent }) });
  probe.remove = () => {
    probe.parent = null;
  };
  return probe;
}

/** Numbers rounded to 1e-9 (the rebuilt probe reproduces the measurement up to float rounding). */
function settle(v: Any): Any {
  if (typeof v === 'number') return Math.round(v * 1e9) / 1e9;
  if (Array.isArray(v)) return v.map(settle);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, settle(x)]));
  return v;
}

function argsFor(plan: Any, over: Partial<AebArgs> & { op: AebArgs['op'] }): AebArgs {
  return { ...DEFAULT_ARGS, ...plan.args, fileKey: plan.fileKey, roots: plan.roots.map((r: Any) => r.id), planHash: plan.planHash, ...over };
}

for (const frame of ['root', 'ui-card', 'feature-grid', 'motion', 'calibration']) {
  test(`${frame}: the committed extractor reproduces the captured plan, nodes and image replies`, async () => {
    const dir = path.join(MCP, frame);
    const { figma, plan, replies } = mockFromDump(dir);
    const gotPlan = await runPaste(mcpScript(argsFor(plan, { op: 'plan', planHash: '' })), figma);
    // the plan's own fields: planHash over every node's id, type, name, size and transform; the top-level chunks
    assert.equal(gotPlan.planHash, plan.planHash, 'planHash');
    assert.deepEqual(gotPlan.roots, plan.roots);
    assert.deepEqual(gotPlan.imageHashes, plan.imageHashes);
    assert.deepEqual(gotPlan.args, plan.args);
    assert.deepEqual(gotPlan.motion, plan.motion);
    // LEGACY and UNKNOWN are one profile here: the four older captures say UNKNOWN where the replayed extractor reports LEGACY, the Calibration capture says LEGACY
    const profile = (p: unknown): unknown => (p === 'LEGACY' ? 'UNKNOWN' : p);
    assert.deepEqual(profile(gotPlan.documentColorProfile), profile(plan.documentColorProfile));
    for (const { file, reply } of replies) {
      const got = await runPaste(mcpScript(argsFor(plan, { op: 'nodes', ids: reply.ids })), figma);
      if (reply.split) {
        assert.deepEqual(got.split, reply.split, `${file}: the same split at maxChars ${plan.args.maxChars}`);
        continue;
      }
      assert.deepEqual(settle(got.nodes), settle(reply.nodes), `${file}: nodes`);
      assert.deepEqual(got.warnings, reply.warnings, `${file}: warnings`);
      assert.deepEqual(got.motion, reply.motion, `${file}: motion`);
      // the reply size is UTF-8 bytes since fix round 2 (the captures were sized in UTF-16 code units): equal for an
      // ASCII reply, and always the byte length of the reply as sent
      assert.equal(got.chars, utf8Bytes(JSON.stringify({ ...got, chars: 0 })), `${file}: chars is the reply's UTF-8 size`);
      if (/^[\x00-\x7f]*$/.test(JSON.stringify(reply))) assert.equal(got.chars, reply.chars, `${file}: the measured reply size`);
    }
    for (const f of readdirSync(dir).filter((x) => /^image-.*\.json$/.test(x))) {
      const reply = JSON.parse(readFileSync(path.join(dir, f), 'utf8'));
      const got = await runPaste(mcpScript(argsFor(plan, { op: 'image', hash: reply.hash })), figma);
      assert.deepEqual(got, reply, f);
    }
  });
}

test('a CJK-heavy reply under maxChars in UTF-16 units but over it in UTF-8 bytes is split, not sent over the cap', async () => {
  const { createMock } = await import('./mock-plugin-api.ts');
  const mock = createMock({ bodyText: '日本語の本文'.repeat(400) });
  const base = { ...DEFAULT_ARGS, fileKey: 'MOCKKEY', roots: ['1:2'] };
  const plan = await runPaste(mcpScript({ ...base, op: 'plan' }), mock.figma);
  const big = await runPaste(mcpScript({ ...base, op: 'nodes', ids: ['1:17'], planHash: plan.planHash, maxChars: 1_000_000 }), mock.figma);
  const text = JSON.stringify(big);
  const units = text.length;
  const bytes = utf8Bytes(text);
  assert.ok(bytes > units + 1000, `${units} units, ${bytes} bytes`);
  assert.equal(big.chars, utf8Bytes(JSON.stringify({ ...big, chars: 0 })));
  const mid = Math.round((units + bytes) / 2);
  const capped = await runPaste(mcpScript({ ...base, op: 'nodes', ids: ['1:17'], planHash: plan.planHash, maxChars: mid }), mock.figma);
  assert.ok(Array.isArray(capped.split), `a ${bytes}-byte reply against maxChars ${mid} must split: ${JSON.stringify(capped).slice(0, 200)}`);
});
