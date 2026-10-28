import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { arityAt, fromMatchPath, parsePointer, plainPointer, qualifyPointer, toMatchPath, TypedMapError, EFFECT_GROUP, ITEM_GROUP, STYLE_GROUP } from './typed-map.ts';
import { lookup } from './matchnames.ts';

const ROOT = new URL('../../', import.meta.url);

// Every property-bearing leaf of the typed IR, derived by hand from docs/ARCHITECTURE.md section 3.2 (and the
// landed src/ir/types.ts). One template per (layer kind, field); {i} {j} {n} stand for any index. The schema walk
// below replaces this list once src/ir/schema.json exists; until then it is the inventory the CI test checks.
const LAYER_LEAVES = [
  '/transform/anchor', '/transform/position', '/transform/position/x', '/transform/position/y', '/transform/scale', '/transform/rotation', '/opacity', '/markers',
  '/masks/{i}/path', '/masks/{i}/opacity', '/masks/{i}/feather', '/masks/{i}/expansion',
  '/effects/{i}@dropShadow/color', '/effects/{i}@dropShadow/opacity', '/effects/{i}@dropShadow/direction', '/effects/{i}@dropShadow/distance', '/effects/{i}@dropShadow/softness', '/effects/{i}@dropShadow/shadowOnly',
  '/effects/{i}@gaussianBlur/blurriness', '/effects/{i}@gaussianBlur/dimensions', '/effects/{i}@gaussianBlur/repeatEdge',
  '/effects/{i}@fill/color', '/effects/{i}@fill/opacity',
  '/effects/{i}@tint/black', '/effects/{i}@tint/white', '/effects/{i}@tint/amount',
  '/effects/{i}@setMatte/source', '/effects/{i}@setMatte/channel', '/effects/{i}@setMatte/invert',
  '/effects/{i}@motionTile/outputWidth', '/effects/{i}@motionTile/outputHeight', '/effects/{i}@motionTile/tileCenter', '/effects/{i}@motionTile/tileWidth', '/effects/{i}@motionTile/tileHeight',
  '/styles/innerShadow/color', '/styles/innerShadow/opacity', '/styles/innerShadow/angle', '/styles/innerShadow/distance', '/styles/innerShadow/size', '/styles/innerShadow/choke', '/styles/innerShadow/blend',
  '/styles/dropShadow/color', '/styles/dropShadow/opacity', '/styles/dropShadow/angle', '/styles/dropShadow/distance', '/styles/dropShadow/size', '/styles/dropShadow/spread', '/styles/dropShadow/blend',
];
const ITEM_FIELDS: Record<string, string[]> = {
  group: ['blend', 'transform/anchor', 'transform/position', 'transform/scale', 'transform/rotation', 'transform/skew', 'transform/skewAxis', 'transform/opacity'],
  path: ['path', 'direction'],
  rect: ['size', 'position', 'roundness', 'direction'],
  ellipse: ['size', 'position', 'direction'],
  polystar: ['star', 'points', 'position', 'rotation', 'outerRadius', 'innerRadius', 'outerRoundness', 'innerRoundness'],
  fill: ['color', 'opacity', 'fillRule', 'blend'],
  stroke: ['color', 'opacity', 'width', 'cap', 'join', 'miterLimit', 'dashes/{n}/dash', 'dashes/{n}/gap', 'dashOffset', 'blend'],
  gradientFill: ['type', 'start', 'end', 'highlightLength', 'highlightAngle', 'stops', 'opacity', 'fillRule', 'blend'],
  gradientStroke: ['type', 'start', 'end', 'highlightLength', 'highlightAngle', 'stops', 'opacity', 'width', 'cap', 'join', 'miterLimit', 'dashes/{n}/dash', 'dashes/{n}/gap', 'dashOffset', 'blend'],
  merge: ['mode'],
  trim: ['start', 'end', 'offset', 'multiple'],
  roundCorners: ['radius'],
  offset: ['amount', 'join', 'miterLimit'],
  // RepeaterItem.transform is typed as ShapeGroup['transform'] plus start and end opacity, but AE's Repeater
  // Transform has no Skew, Skew Axis or Opacity (measured p06), so those three fields have no row by design.
  repeater: ['copies', 'offset', 'composite', 'transform/anchor', 'transform/position', 'transform/scale', 'transform/rotation', 'transform/startOpacity', 'transform/endOpacity'],
};
const TEXT_LEAVES = [
  '/doc',
  ...['opacity', 'position', 'scale', 'rotation', 'tracking', 'fillColor', 'strokeWidth', 'lineSpacing'].map((f) => `/animators/{i}/props/${f}`),
  ...['start', 'end', 'offset', 'units', 'basedOn', 'shape', 'mode'].map((f) => `/animators/{i}/selectors/{j}/${f}`),
  ...['start', 'end', 'offset'].map((f) => `/animators/{i}/selectors/{j}@index/${f}`),
];
const PRECOMP_LEAVES = ['/timeRemap'];

function instantiate(template: string, i = 0, j = 1, n = 0): string {
  return template.replace('{i}', String(i)).replace('{j}', String(j)).replace('{n}', String(n));
}
function* specLeaves(): Generator<string> {
  for (const t of LAYER_LEAVES) yield instantiate(t);
  for (const [kind, fields] of Object.entries(ITEM_FIELDS)) {
    for (const f of fields) {
      yield `/contents/0@${kind}/${instantiate(f)}`; // directly in Contents
      yield `/contents/0@group/items/2@${kind}/${instantiate(f, 0, 1, 2)}`; // inside a group
      yield `/contents/1@group/items/0@group/items/3@${kind}/${instantiate(f, 0, 1, 1)}`; // two levels down
    }
  }
  for (const t of TEXT_LEAVES) yield instantiate(t, 2, 0);
  for (const t of PRECOMP_LEAVES) yield t;
}

test('every leaf of the typed IR (3.2) has a row and round-trips', () => {
  let count = 0;
  for (const p of specLeaves()) {
    const path = toMatchPath(p);
    assert.ok(path.length >= 1, p);
    const leaf = path[path.length - 1] as string;
    const row = lookup(leaf.replace(/:\d+$/, ''));
    assert.ok(row && row.ir, `${p} -> ${leaf} has no typed row`);
    assert.equal(fromMatchPath(path), p, `round trip of ${p} through ${path.join(' / ')}`);
    count++;
  }
  assert.ok(count > 200, `leaves checked: ${count}`);
});

test('the examples of section 4 and 6 map to the measured matchName structure', () => {
  assert.deepEqual(toMatchPath('/transform/position'), ['ADBE Transform Group', 'ADBE Position']);
  assert.deepEqual(toMatchPath('/transform/position/x'), ['ADBE Transform Group', 'ADBE Position_0']);
  assert.deepEqual(toMatchPath('/transform/scale'), ['ADBE Transform Group', 'ADBE Scale']);
  assert.deepEqual(toMatchPath('/transform/rotation'), ['ADBE Transform Group', 'ADBE Rotate Z']);
  assert.deepEqual(toMatchPath('/opacity'), ['ADBE Transform Group', 'ADBE Opacity']);
  assert.deepEqual(toMatchPath('/contents/0@group/transform/opacity'), ['ADBE Root Vectors Group', 'ADBE Vector Group:1', 'ADBE Vector Transform Group', 'ADBE Vector Group Opacity']);
  assert.deepEqual(toMatchPath('/contents/0@group/items/1@fill/color'), ['ADBE Root Vectors Group', 'ADBE Vector Group:1', 'ADBE Vectors Group', 'ADBE Vector Graphic - Fill:2', 'ADBE Vector Fill Color']);
  assert.deepEqual(toMatchPath('/contents/0@group/items/1@stroke/color'), ['ADBE Root Vectors Group', 'ADBE Vector Group:1', 'ADBE Vectors Group', 'ADBE Vector Graphic - Stroke:2', 'ADBE Vector Stroke Color']);
  assert.deepEqual(toMatchPath('/contents/0@group/items/1@stroke/dashes/1/dash'), ['ADBE Root Vectors Group', 'ADBE Vector Group:1', 'ADBE Vectors Group', 'ADBE Vector Graphic - Stroke:2', 'ADBE Vector Stroke Dashes', 'ADBE Vector Stroke Dash 2']);
  assert.deepEqual(toMatchPath('/contents/0@group/items/1@stroke/dashes/0/gap').pop(), 'ADBE Vector Stroke Gap 1');
  assert.deepEqual(toMatchPath('/contents/0@group/items/1@gradientStroke/dashOffset').slice(-2), ['ADBE Vector Stroke Dashes', 'ADBE Vector Stroke Offset']);
  assert.deepEqual(toMatchPath('/contents/0@group/items/0@path/path'), ['ADBE Root Vectors Group', 'ADBE Vector Group:1', 'ADBE Vectors Group', 'ADBE Vector Shape - Group:1', 'ADBE Vector Shape']);
  assert.deepEqual(toMatchPath('/contents/3@rect/size'), ['ADBE Root Vectors Group', 'ADBE Vector Shape - Rect:4', 'ADBE Vector Rect Size']);
  assert.deepEqual(toMatchPath('/contents/0@group/items/2@gradientFill/stops').pop(), 'ADBE Vector Grad Colors');
  assert.deepEqual(toMatchPath('/contents/0@group/items/2@repeater/transform/startOpacity').slice(-2), ['ADBE Vector Repeater Transform', 'ADBE Vector Repeater Opacity 1']);
  assert.deepEqual(toMatchPath('/masks/0/path'), ['ADBE Mask Parade', 'ADBE Mask Atom:1', 'ADBE Mask Shape']);
  assert.deepEqual(toMatchPath('/masks/2/expansion'), ['ADBE Mask Parade', 'ADBE Mask Atom:3', 'ADBE Mask Offset']);
  assert.deepEqual(toMatchPath('/effects/0@dropShadow/distance'), ['ADBE Effect Parade', 'ADBE Drop Shadow:1', 'ADBE Drop Shadow-0004']);
  assert.deepEqual(toMatchPath('/effects/1@dropShadow/opacity'), ['ADBE Effect Parade', 'ADBE Drop Shadow:2', 'ADBE Drop Shadow-0002']);
  assert.deepEqual(toMatchPath('/effects/0@gaussianBlur/blurriness'), ['ADBE Effect Parade', 'ADBE Gaussian Blur 2:1', 'ADBE Gaussian Blur 2-0001']);
  assert.deepEqual(toMatchPath('/effects/0@fill/opacity').pop(), 'ADBE Fill-0005');
  assert.deepEqual(toMatchPath('/effects/0@setMatte/source'), ['ADBE Effect Parade', 'ADBE Set Matte3:1', 'ADBE Set Matte3-0001']);
  assert.deepEqual(toMatchPath('/effects/0@motionTile/outputWidth'), ['ADBE Effect Parade', 'ADBE Tile:1', 'ADBE Tile-0004']);
  assert.deepEqual(toMatchPath('/styles/innerShadow/choke'), ['ADBE Layer Styles', 'innerShadow/enabled', 'innerShadow/chokeMatte']);
  assert.deepEqual(toMatchPath('/styles/dropShadow/size'), ['ADBE Layer Styles', 'dropShadow/enabled', 'dropShadow/blur']);
  assert.deepEqual(toMatchPath('/doc'), ['ADBE Text Properties', 'ADBE Text Document']);
  assert.deepEqual(toMatchPath('/animators/0/props/tracking'), ['ADBE Text Properties', 'ADBE Text Animators', 'ADBE Text Animator:1', 'ADBE Text Animator Properties', 'ADBE Text Tracking Amount']);
  assert.deepEqual(toMatchPath('/animators/0/selectors/1/start'), ['ADBE Text Properties', 'ADBE Text Animators', 'ADBE Text Animator:1', 'ADBE Text Selectors', 'ADBE Text Selector:2', 'ADBE Text Percent Start']);
  assert.deepEqual(toMatchPath('/animators/0/selectors/1@index/start').pop(), 'ADBE Text Index Start');
  assert.deepEqual(toMatchPath('/animators/0/selectors/0/basedOn').slice(-2), ['ADBE Text Range Advanced', 'ADBE Text Range Type2']);
  assert.deepEqual(toMatchPath('/timeRemap'), ['ADBE Time Remapping']);
  assert.deepEqual(toMatchPath('/markers'), ['ADBE Marker']);
});

test('fromMatchPath inverts the same table and reads the :n suffixes as IR indexes', () => {
  assert.equal(fromMatchPath(['ADBE Transform Group', 'ADBE Position']), '/transform/position');
  assert.equal(fromMatchPath(['ADBE Transform Group', 'ADBE Position_1']), '/transform/position/y');
  assert.equal(fromMatchPath(['ADBE Root Vectors Group', 'ADBE Vector Group:3', 'ADBE Vectors Group', 'ADBE Vector Graphic - G-Fill:1', 'ADBE Vector Grad Start Pt']), '/contents/2@group/items/0@gradientFill/start');
  assert.equal(fromMatchPath(['ADBE Root Vectors Group', 'ADBE Vector Graphic - Fill:1', 'ADBE Vector Fill Opacity']), '/contents/0@fill/opacity');
  assert.equal(fromMatchPath(['ADBE Root Vectors Group', 'ADBE Vector Group:1', 'ADBE Vectors Group', 'ADBE Vector Graphic - Stroke:2', 'ADBE Vector Stroke Dashes', 'ADBE Vector Stroke Gap 3']), '/contents/0@group/items/1@stroke/dashes/2/gap');
  assert.equal(fromMatchPath(['ADBE Root Vectors Group', 'ADBE Vector Group:1', 'ADBE Vector Blend Mode']), '/contents/0@group/blend');
  assert.equal(fromMatchPath(['ADBE Mask Parade', 'ADBE Mask Atom:2', 'ADBE Mask Feather']), '/masks/1/feather');
  assert.equal(fromMatchPath(['ADBE Effect Parade', 'ADBE Tint:3', 'ADBE Tint-0002']), '/effects/2@tint/white');
  assert.equal(fromMatchPath(['ADBE Layer Styles', 'dropShadow/enabled', 'dropShadow/chokeMatte']), '/styles/dropShadow/spread');
  assert.equal(fromMatchPath(['ADBE Text Properties', 'ADBE Text Document']), '/doc');
  assert.equal(fromMatchPath(['ADBE Text Properties', 'ADBE Text Animators', 'ADBE Text Animator:2', 'ADBE Text Selectors', 'ADBE Text Selector:1', 'ADBE Text Range Advanced', 'ADBE Text Range Units']), '/animators/1/selectors/0/units');
  assert.equal(fromMatchPath(['ADBE Text Properties', 'ADBE Text Animators', 'ADBE Text Animator:2', 'ADBE Text Selectors', 'ADBE Text Selector:1', 'ADBE Text Index Offset']), '/animators/1/selectors/0@index/offset');
  assert.equal(fromMatchPath(['ADBE Time Remapping']), '/timeRemap');
});

test('both directions throw on unmapped input and never guess a kind', () => {
  const bad = (fn: () => unknown, re: RegExp): void => assert.throws(fn, (e: unknown) => e instanceof TypedMapError && re.test((e as Error).message));
  bad(() => toMatchPath('/contents/0/items/1/color'), /needs an @kind qualifier/);
  bad(() => toMatchPath('/effects/0/opacity'), /needs an @kind qualifier/);
  bad(() => toMatchPath('/styles/0@innerShadow/choke'), /keyed by kind/);
  bad(() => toMatchPath('/styles/outerGlow/color'), /unknown style kind/);
  bad(() => toMatchPath('/contents/0@fill/width'), /no matchName row for fill field width/);
  bad(() => toMatchPath('/contents/0@fill/items/0@fill/color'), /only a group holds items/);
  bad(() => toMatchPath('/contents/0@group/items/1@repeater/transform/skew'), /no matchName row for repeater transform field skew/);
  bad(() => toMatchPath('/contents/0@group/items/1@stroke/dashes/3/dash'), /dashes\[3\]/);
  bad(() => toMatchPath('/effects/0@dropShadow/blurriness'), /no matchName row/);
  bad(() => toMatchPath('/effects/0@raw/params/0/value'), /unknown effect kind/);
  bad(() => toMatchPath('/transform/skew'), /no matchName row/);
  bad(() => toMatchPath('/name'), /unmapped pointer root/);
  bad(() => toMatchPath('/ae/label'), /unmapped pointer root/);
  bad(() => toMatchPath('/crop/mode'), /unmapped pointer root/);
  bad(() => toMatchPath('/animators/0/selectors/0@index/units'), /has no @index form/);
  bad(() => toMatchPath('/animators/0/selectors/0@percent/start'), /unknown selector qualifier/);
  bad(() => toMatchPath('transform/position'), /starts with/);
  bad(() => toMatchPath(''), /empty pointer/);
  bad(() => toMatchPath('/masks/x/path'), /needs an array index/);
  bad(() => fromMatchPath([]), /empty match path/);
  bad(() => fromMatchPath(['ADBE Root Vectors Group', 'ADBE Vector Group', 'ADBE Vector Blend Mode']), /needs a :n suffix/);
  bad(() => fromMatchPath(['ADBE Transform Group:1', 'ADBE Position']), /drop the :n suffix/);
  bad(() => fromMatchPath(['ADBE Transform Group', 'ADBE Orientation']), /no typed IR field/);
  bad(() => fromMatchPath(['ADBE Effect Parade', 'ADBE Ramp:1', 'ADBE Ramp-0001']), /not a typed effect/);
  bad(() => fromMatchPath(['ADBE Effect Parade', 'ADBE Fill:1', 'ADBE Fill-0001']), /no typed IR field/);
  bad(() => fromMatchPath(['ADBE Layer Styles', 'outerGlow/enabled', 'outerGlow/color']), /not a typed layer style/);
  bad(() => fromMatchPath(['ADBE Root Vectors Group', 'ADBE Vector Graphic - Fill:1', 'ADBE Vector Stroke Color']), /not a child of/);
  bad(() => fromMatchPath(['ADBE Root Vectors Group', 'ADBE Vector Graphic - Fill:1', 'ADBE Vector Stroke Dashes', 'ADBE Vector Stroke Dash 1']), /belongs to a stroke/);
  bad(() => fromMatchPath(['ADBE Root Vectors Group', 'ADBE Vector Graphic - G-Fill:1', 'ADBE Vector Grad Scale']), /no typed IR field/);
  bad(() => fromMatchPath(['ADBE Text Properties', 'ADBE Text Animators', 'ADBE Text Animator:1', 'ADBE Text Selectors', 'ADBE Text Wiggly Selector:1', 'ADBE Text Wiggly Max Amount']), /wiggly and expression selectors/);
  bad(() => fromMatchPath(['ADBE Layer Overrides', 'x']), /unmapped match path root/);
});

test('plainPointer strips the qualifiers and qualifyPointer restores them from a layer', () => {
  assert.equal(plainPointer('/contents/0@group/items/1@fill/color'), '/contents/0/items/1/color');
  assert.equal(plainPointer('/effects/2@dropShadow/distance'), '/effects/2/distance');
  assert.equal(plainPointer('/animators/0/selectors/1@index/start'), '/animators/0/selectors/1/start');
  assert.equal(plainPointer('/styles/innerShadow/choke'), '/styles/innerShadow/choke');
  const layer = {
    contents: [{ kind: 'group', items: [{ kind: 'rect' }, { kind: 'fill', color: { k: [1, 0, 0] } }] }],
    effects: [{ kind: 'gaussianBlur' }, { kind: 'dropShadow', distance: { k: 4 } }],
    animators: [{ selectors: [{ units: 1 }, { units: 2, start: { k: 0 } }] }],
  };
  assert.equal(qualifyPointer(layer, '/contents/0/items/1/color'), '/contents/0@group/items/1@fill/color');
  assert.equal(qualifyPointer(layer, '/effects/1/distance'), '/effects/1@dropShadow/distance');
  assert.equal(qualifyPointer(layer, '/animators/0/selectors/1/start'), '/animators/0/selectors/1@index/start');
  assert.equal(qualifyPointer(layer, '/animators/0/selectors/0/units'), '/animators/0/selectors/0/units');
  assert.throws(() => qualifyPointer(layer, '/contents/0/items/5/color'), TypedMapError);
  assert.deepEqual(parsePointer('/a~1b/0@kind'), [{ raw: 'a/b', index: null, kind: null }, { raw: '0@kind', index: 0, kind: 'kind' }]);
  // the kind tables cover the IR unions of 3.2
  assert.deepEqual(Object.keys(ITEM_GROUP).sort(), ['ellipse', 'fill', 'gradientFill', 'gradientStroke', 'group', 'merge', 'offset', 'path', 'polystar', 'rect', 'repeater', 'roundCorners', 'stroke', 'trim']);
  assert.deepEqual(Object.keys(EFFECT_GROUP).sort(), ['dropShadow', 'fill', 'gaussianBlur', 'motionTile', 'setMatte', 'tint']);
  assert.deepEqual(Object.keys(STYLE_GROUP).sort(), ['dropShadow', 'innerShadow']);
});

// ---------------------------------------------------------------- the schema walk (src/ir/schema.json)
// Walks the generated JSON Schema for AeirProject, finds every Animated<T> leaf and every static property field
// under a layer, qualifies the pointer with the `kind` const of the enclosing oneOf branch, and asserts toMatchPath
// finds a row. Fields that are not AE properties (ids, names, flags, origin, plan metadata) are listed in
// NON_PROPERTY_FIELDS; whole-value properties (a gradient's stops, the marker list) are leaves as a unit.
const NON_PROPERTY_FIELDS = new Set([
  'id', 'name', 'figmaName', 'role', 'parent', 'helperOf', 'inPoint', 'outPoint', 'startTime', 'stretch', 'ae', 'matte', 'extra', 'isolate', 'createdBy',
  'origin', 'kind', 'enabled', 'place', 'pivot', 'footage', 'comp', 'crop', 'squircle', 'cornerRadii', 'preset', 'params', 'matchName', 'group', 'separated',
]);
// MaskPropertyGroup attributes (maskMode, inverted, locked), not matchName properties; scoped to /masks because a
// MergeItem.mode is a real property (ADBE Vector Merge Type)
const MASK_ATTRIBUTES = new Set(['mode', 'inverted', 'locked', 'derivedFrom']);
const WHOLE_VALUE_FIELDS = new Set(['stops', 'markers']);
const LAYER_ROOT_FIELDS = new Set(['transform', 'opacity', 'masks', 'effects', 'styles', 'markers', 'contents', 'doc', 'animators', 'timeRemap']);
// Typed-IR leaves that have no AE property by design (two IR over-specifications the ir owner can narrow):
//  - RepeaterItem.transform is typed as ShapeGroup['transform'] plus start and end opacity, but AE's Repeater
//    Transform holds only Anchor, Position, Scale, Rotation, Start Opacity and End Opacity (measured p06).
//  - ShapeItemBase.blend sits on every item, but ADBE Vector Blend Mode exists only on Group, Fill, Stroke,
//    G-Fill and G-Stroke (measured p06); a rect, path, operator or repeater has no blend mode in AE.
const NO_BLEND_KINDS = ['ellipse', 'merge', 'offset', 'path', 'polystar', 'rect', 'repeater', 'roundCorners', 'trim'];
const KNOWN_UNMAPPED = [
  ...NO_BLEND_KINDS.map((k) => `/contents/{n}@${k}/blend`),
  ...['opacity', 'skew', 'skewAxis'].map((f) => `/contents/{n}@repeater/transform/${f}`),
].sort();
// Collapse any nesting of shape groups and every index so leaves compare by shape, not by depth or position.
const shapeOf = (p: string): string => p.replace(/^\/contents\/\d+@group(\/items\/\d+@group)*\/items\//, '/contents/').replace(/\/\d+(@\w+)?/g, (m, k: string | undefined) => `/{n}${k ?? ''}`);
const SCHEMA = new URL('src/ir/schema.json', ROOT);
const schemaPresent = existsSync(SCHEMA);

test('every property leaf of src/ir/schema.json has a row and round-trips', { skip: !schemaPresent && 'src/ir/schema.json not committed yet' }, () => {
  const schema = JSON.parse(readFileSync(SCHEMA, 'utf8')) as Record<string, unknown>;
  const defs = ((schema.$defs ?? schema.definitions) as Record<string, unknown>) ?? {};
  type Node = Record<string, unknown>;
  const deref = (node: unknown): Node => {
    let cur = node as Node;
    for (let guard = 0; guard < 20 && cur && typeof cur.$ref === 'string'; guard++) {
      const ref = cur.$ref as string;
      const key = decodeURIComponent(ref.split('/').pop() as string);
      cur = defs[key] as Node;
      if (!cur) throw new Error(`unresolved $ref ${ref}`);
    }
    return cur;
  };
  const branchesOf = (n: Node): Node[] | null => {
    const b = (n.anyOf ?? n.oneOf) as unknown[] | undefined;
    return b ? b.map(deref) : null;
  };
  const props = (n: Node): Record<string, unknown> => (n.properties ?? {}) as Record<string, unknown>;
  const isAnimated = (n: Node): boolean => {
    const b = branchesOf(n);
    return !!b && b.some((x) => 'k' in props(x)) && b.some((x) => 'keys' in props(x));
  };
  const discriminant = (n: Node): string | null => {
    const k = props(n).kind as Node | undefined;
    return k && typeof k.const === 'string' ? k.const : null;
  };
  const isStatic = (n: Node): boolean => n.type === 'number' || n.type === 'boolean' || n.type === 'string' || Array.isArray(n.enum);
  const leaves = new Set<string>();
  const walk = (node: Node, pointer: string): void => {
    const n = deref(node);
    if ((pointer.match(/\/items\//g) ?? []).length > 2) return; // three nesting levels of shape groups cover the hand list
    if (isAnimated(n)) {
      leaves.add(pointer);
      return;
    }
    const branches = branchesOf(n);
    if (branches && !n.properties) {
      for (const b of branches) walk(b, pointer);
      return;
    }
    if (n.type === 'array' && n.items) {
      const item = deref(n.items);
      const itemBranches = branchesOf(item);
      if (itemBranches) for (const b of itemBranches) walk(b, `${pointer}/0${discriminant(b) ? `@${discriminant(b)}` : ''}`);
      else walk(item, `${pointer}/0`);
      return;
    }
    for (const [field, sub] of Object.entries(props(n))) {
      if (NON_PROPERTY_FIELDS.has(field)) continue;
      if (pointer.startsWith('/masks') && MASK_ATTRIBUTES.has(field)) continue;
      if (pointer === '' && !LAYER_ROOT_FIELDS.has(field)) continue;
      const child = deref(sub);
      if (WHOLE_VALUE_FIELDS.has(field)) {
        leaves.add(`${pointer}/${field}`);
      } else if (field === 'styles') {
        for (const b of branchesOf(deref(child.items)) ?? []) {
          const kind = discriminant(b);
          if (!kind || kind === 'raw') continue;
          for (const f of Object.keys(props(b))) if (!NON_PROPERTY_FIELDS.has(f)) leaves.add(`/styles/${kind}/${f}`);
        }
      } else if (field === 'props' && pointer.startsWith('/animators')) {
        for (const f of Object.keys(props(child))) leaves.add(`${pointer}/props/${f}`);
      } else if (field === 'position' && pointer === '/transform') {
        for (const p of ['/transform/position', '/transform/position/x', '/transform/position/y']) leaves.add(p);
      } else if (isAnimated(child) || (isStatic(child) && pointer !== '')) {
        leaves.add(`${pointer}/${field}`);
      } else {
        walk(child, `${pointer}/${field}`);
      }
    }
  };
  const root = deref(schema);
  const comp = deref((deref(props(root).comps) as Node).items);
  const layer = deref((deref(props(comp).layers) as Node).items);
  for (const b of branchesOf(layer) ?? [layer]) walk(b, '');
  assert.ok(leaves.size > 150, `the schema walker found only ${leaves.size} leaves; adapt it to the generated schema shape`);
  const missing = new Set<string>();
  for (const p of [...leaves].sort()) {
    try {
      assert.equal(fromMatchPath(toMatchPath(p)), p);
    } catch {
      missing.add(shapeOf(p));
    }
  }
  assert.deepEqual([...missing].sort(), KNOWN_UNMAPPED, `typed IR leaves without a matchnames.json row (beyond the known IR over-specifications):\n${[...missing].sort().join('\n')}`);
  // every hand-listed leaf of the 3.2 inventory is also reached by the schema walk, so the two lists cannot drift
  const walked = new Set([...leaves].map(shapeOf));
  for (const p of specLeaves()) {
    const norm = shapeOf(p);
    if (norm.includes('@index')) continue; // the Index triple is a units-dependent view the schema cannot express
    assert.ok(walked.has(norm), `hand-listed leaf ${p} is not a leaf of schema.json`);
  }
});

test('arityAt resolves the ease arity of a plain pointer through the layer', () => {
  const layer = {
    transform: {}, contents: [{ kind: 'group', items: [{ kind: 'rect' }, { kind: 'fill' }] }],
    effects: [{ kind: 'dropShadow' }], animators: [{ selectors: [{ units: 2 }] }],
  };
  assert.equal(arityAt(layer, '/transform/position'), 1);
  assert.equal(arityAt(layer, '/transform/scale'), 3);
  assert.equal(arityAt(layer, '/contents/0/items/0/size'), 2);
  assert.equal(arityAt(layer, '/contents/0/items/1/color'), 1);
  assert.equal(arityAt(layer, '/contents/0/transform/scale'), 2);
  assert.equal(arityAt(layer, '/effects/0/color'), 1);
  assert.equal(arityAt(layer, '/animators/0/selectors/0/start'), 1);
  assert.equal(arityAt(layer, '/doc'), 0);
  assert.equal(arityAt(layer, '/name'), undefined);
  assert.equal(arityAt(layer, '/contents/0/items/7/color'), undefined);
});
