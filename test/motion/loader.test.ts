// The script loader of section 7.1 and rulings P2-19: strip, the import surface, the slice transform, the context, the timeout and
// the console. What a script can reach from inside is at the end: hostile scripts refused.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import moduleNs from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import type { Comp } from '../../src/ir/types.ts';
import { createApi } from '../../src/motion/api.ts';
import { MotionError } from '../../src/motion/errors.ts';
import { runScript } from '../../src/motion/run.ts';
import { bindHelpers } from '../../src/motion/helpers.ts';
import { loadScript, type LoadedScript, type LoadOptions } from '../../src/motion/loader.ts';
import type { MotionState } from '../../src/motion/types.ts';
import { EXAMPLE_JS, EXAMPLE_TS, fixture, script } from './api-util.ts';

const HEADER = `import { motion, ease, spring, stagger, t, color, path } from 'aeb/motion';\n`;
const canStrip = typeof (moduleNs as unknown as { stripTypeScriptTypes?: unknown }).stripTypeScriptTypes === 'function';

function load(file: string, o: LoadOptions = {}): LoadedScript {
  return loadScript(file, bindHelpers(() => null, () => undefined), o);
}

/** Loads a script and runs its callback against the fixture; returns what the script stored in `result` through console.log. */
function run(body: string, o: LoadOptions = {}): string[] {
  const doc = fixture();
  const comp = doc.comps[0] as Comp;
  const report: MotionState['report'] = [];
  const loaded = loadScript(script(HEADER + body), bindHelpers(() => comp, () => undefined), o);
  const state: MotionState = { doc, comp, report, options: {}, script: 'x.js' };
  const api = createApi(state);
  loaded.runInContext(() => loaded.script.apply(doc, api));
  return loaded.console;
}

function refused(fn: () => unknown, code: string, text: RegExp): void {
  assert.throws(fn, (e: unknown) => {
    assert.ok(e instanceof MotionError, `expected a MotionError, got ${String(e)}`);
    assert.equal(e.code, code);
    assert.match(e.message, text);
    return true;
  });
}

test('a misspelt ease is refused at its line in a real script: the boundary keeps what the host Proxy does', () => {
  const body = (line: string): string => `export default motion('Home', ({ sel }) => {\n  ${line}\n});\n`;
  refused(() => run(body(`sel('Fab').opacity.keys([[0, 0], [10, 100]], { ease: ease.outQuintic });`)), 'MOTION_EASE_UNKNOWN', /ease\.outQuintic does not exist.*\(line 3\)$/);
  refused(() => run(body(`const e = ease.outQuintic;`)), 'MOTION_EASE_UNKNOWN', /\(line 3\)$/);
});

test('the committed example loads from .js, and from .ts where this Node strips types', () => {
  assert.equal(load(EXAMPLE_JS).script.name, 'Home');
  if (canStrip) assert.equal(load(EXAMPLE_TS).script.name, 'Home');
  else refused(() => load(EXAMPLE_TS), 'MOTION_TS_UNSUPPORTED', /Node 22\.13/);
});

test('a Node without stripTypeScriptTypes refuses .ts and still runs .js', () => {
  refused(() => load(EXAMPLE_TS, { strip: null }), 'MOTION_TS_UNSUPPORTED', /Node 22\.13 or later.*plain \.js/);
  assert.equal(load(EXAMPLE_JS, { strip: null }).script.name, 'Home');
});

test('the strip step gets strip mode, and syntax it cannot erase is MOTION_SCRIPT_INVALID', { skip: !canStrip }, () => {
  const seen: unknown[] = [];
  load(EXAMPLE_TS, {
    strip: (src, o) => {
      seen.push(o);
      return (moduleNs as unknown as { stripTypeScriptTypes: (s: string, o: unknown) => string }).stripTypeScriptTypes(src, o);
    },
  });
  assert.deepEqual(seen, [{ mode: 'strip' }]);
  refused(() => load(script(`${HEADER}enum E { A }\nexport default motion('x', () => {});\n`, '.ts')), 'MOTION_SCRIPT_INVALID', /cannot be stripped/);
  // type-only syntax disappears before the surface check
  assert.equal(load(script(`import type { Foo } from 'somewhere';\n${HEADER}const n: number = 1;\nexport type X = Foo;\nexport default motion('Home', (a: unknown) => { void n; void a; });\n`, '.ts')).script.name, 'Home');
});

test('a file that is not a script is MOTION_SCRIPT_INVALID', () => {
  refused(() => load(script('x', '.txt')), 'MOTION_SCRIPT_INVALID', /\.ts or a \.js file, not \.txt/);
  refused(() => load(path.join(path.dirname(EXAMPLE_JS), 'no-such-file.js')), 'MOTION_SCRIPT_INVALID', /cannot be read/);
  refused(() => load(script(`${HEADER}export default motion('x', () => {`)), 'MOTION_SCRIPT_INVALID', /does not parse/);
});

test('the import surface: exactly one import from aeb/motion, named, renaming refused', () => {
  const ok = `export default motion('x', () => {});\n`;
  refused(() => load(script(`import fs from 'node:fs';\n${HEADER}${ok}`)), 'MOTION_IMPORT_REJECTED', /line 1: import from "node:fs"/);
  refused(() => load(script(`${HEADER}import { x } from './other.js';\n${ok}`)), 'MOTION_IMPORT_REJECTED', /line 2: import from "\.\/other\.js"/);
  refused(() => load(script(`${HEADER}import { ease as e2 } from 'aeb/motion';\n${ok}`)), 'MOTION_IMPORT_REJECTED', /line 2: a second import/);
  refused(() => load(script(`import * as m from 'aeb/motion';\n${ok}`)), 'MOTION_IMPORT_REJECTED', /default or namespace import/);
  refused(() => load(script(`import m from 'aeb/motion';\n${ok}`)), 'MOTION_IMPORT_REJECTED', /default or namespace import/);
  refused(() => load(script(`import { motion, nope } from 'aeb/motion';\n${ok}`)), 'MOTION_IMPORT_REJECTED', /has no nope \(it has motion, ease, spring, stagger, t, color, path\)/);
  refused(() => load(script(`import { motion as m } from 'aeb/motion';\nexport default m('x', () => {});\n`)), 'MOTION_IMPORT_REJECTED', /renaming is not supported/);
  refused(() => load(script(ok)), 'MOTION_IMPORT_REJECTED', /no import from 'aeb\/motion'/);
});

test('exports other than the one default, dynamic import and the four identifiers are rejected with their line', () => {
  const ok = `export default motion('x', () => {});\n`;
  refused(() => load(script(`${HEADER}export const a = 1;\n${ok}`)), 'MOTION_IMPORT_REJECTED', /line 2: a named export/);
  refused(() => load(script(`${HEADER}export { ease };\n${ok}`)), 'MOTION_IMPORT_REJECTED', /line 2: a named export/);
  refused(() => load(script(`${HEADER}export * from 'x';\n${ok}`)), 'MOTION_IMPORT_REJECTED', /line 2: a named export/);
  refused(() => load(script(`${HEADER}\n\nconst f = () => import('node:fs');\n${ok}`)), 'MOTION_IMPORT_REJECTED', /line 4: a dynamic import\(\)/);
  for (const name of ['require', 'process', 'globalThis', 'eval']) {
    refused(() => load(script(`${HEADER}const f = () => ${name};\n${ok}`)), 'MOTION_IMPORT_REJECTED', new RegExp(`line 2: the identifier ${name}`));
  }
  refused(() => load(script(`${HEADER}export default motion('x', () => { eval('1'); require('fs'); });\n`)), 'MOTION_IMPORT_REJECTED', /line 2: the identifier eval/);
});

test('top-level await and import.meta are MOTION_SCRIPT_INVALID; await inside a function parses', () => {
  refused(() => load(script(`${HEADER}await 1;\nexport default motion('x', () => {});\n`)), 'MOTION_SCRIPT_INVALID', /line 2: top-level await/);
  refused(() => load(script(`${HEADER}for await (const a of []) {}\nexport default motion('x', () => {});\n`)), 'MOTION_SCRIPT_INVALID', /line 2: top-level await/);
  refused(() => load(script(`${HEADER}const u = import.meta.url;\nexport default motion('x', () => {});\n`)), 'MOTION_SCRIPT_INVALID', /line 2: import\.meta/);
  assert.equal(load(script(`${HEADER}const f = async () => { await 1; };\nvoid f;\nexport default motion('x', () => {});\n`)).script.name, 'x');
});

test('the default export must be what motion() returned', () => {
  refused(() => load(script(`${HEADER}export default 42;\n`)), 'MOTION_SCRIPT_INVALID', /must be what motion\(name, fn\) returns/);
  refused(() => load(script(`${HEADER}export default { name: 'Home', apply() {} };\n`)), 'MOTION_SCRIPT_INVALID', /must be what motion\(name, fn\) returns/);
  refused(() => load(script(`${HEADER}const x = 1;\nvoid x;\n`)), 'MOTION_SCRIPT_INVALID', /must be what motion\(name, fn\) returns/);
  refused(() => load(script(`${HEADER}export default motion('x');\n`)), 'MOTION_SCRIPT_INVALID', /fn is the script's callback/);
  refused(() => load(script(`${HEADER}export default motion(3, () => {});\n`)), 'MOTION_SCRIPT_INVALID', /name is the comp's name/);
});

test('every export default form lands in the slot, and line numbers survive the slicing', () => {
  assert.equal(load(script(`import {\n  motion,\n} from 'aeb/motion';\nconst s = motion('multi', () => {});\nexport default s\n`)).script.name, 'multi');
  assert.equal(load(script(`${HEADER}export default /* a\n comment */ motion('after', () => {});\n`)).script.name, 'after');
  // the import spans three lines and the throw is on line 5 of the file
  refused(() => load(script(`import {\n  motion,\n} from 'aeb/motion';\n\nthrow new Error('boom');\nexport default motion('x', () => {});\n`)), 'MOTION_SCRIPT_INVALID', /threw at line 5: boom/);
});

test('a script may declare its own t, path or color: they shadow the helpers it did not import', () => {
  const body = `import { motion } from 'aeb/motion';\nconst t = 1, path = 2, color = 3;\nexport default motion('Home', () => { console.log(t + path + color); });\n`;
  const doc = fixture();
  const loaded = load(script(body));
  loaded.runInContext(() => loaded.script.apply(doc, {} as never));
  assert.deepEqual(loaded.console, ['6']);
});

test('the console lands in the report lines and nothing else of the host is in scope', () => {
  const lines = run(`export default motion('Home', () => {
    console.log('plain', 1, { a: [1, 2] });
    console.warn('careful');
    console.error(new Error('x').message);
    console.info(typeof fetch, typeof setTimeout, typeof Buffer, typeof module, typeof __dirname, typeof exports);
  });\n`);
  assert.deepEqual(lines, ['plain 1 { a: [ 1, 2 ] }', 'warn: careful', 'error: x', 'info: undefined undefined undefined undefined undefined undefined']);
});

test('a long console is capped, and says so', () => {
  const lines = run(`export default motion('Home', () => { for (let i = 0; i < 1500; i++) console.log(i); });\n`);
  assert.equal(lines.length, 1000);
  assert.equal(lines[999], '(501 more console lines dropped)');
});

test('an error from the API keeps its code and names the script line', () => {
  refused(() => run(`\nexport default motion('Home', ({ sel }) => {\n  sel('Nope');\n});\n`), 'SELECTOR_NO_MATCH', /\(line 4\)$/);
});

test('a script error thrown in the callback is MOTION_SCRIPT_INVALID with its line', () => {
  refused(() => run(`export default motion('Home', () => {\n  throw new TypeError('nope');\n});\n`), 'MOTION_SCRIPT_INVALID', /threw at line 3: nope/);
  refused(() => run(`export default motion('Home', () => {\n  undefinedName.x = 1;\n});\n`), 'MOTION_SCRIPT_INVALID', /threw at line 3: undefinedName is not defined/);
  refused(() => run(`export default motion('Home', ({ selAll }) => {\n  selAll('Item *').each(() => { throw new RangeError('inside each'); });\n});\n`), 'MOTION_SCRIPT_INVALID', /threw at line 3: inside each/);
  refused(() => run(`export default motion('Home', () => { throw 'a string'; });\n`), 'MOTION_SCRIPT_INVALID', /threw: a string/);
});

test('a value of the wrong shape that breaks host code reads as the script at its line, the original on cause', () => {
  assert.throws(() => run(`export default motion('Home', ({ sel }) => {\n  sel('Card title').text.doc.hold(0, { text: 5 });\n});\n`), (e: unknown) => {
    assert.ok(e instanceof MotionError);
    assert.equal(e.code, 'MOTION_SCRIPT_INVALID');
    assert.match(e.message, /threw at line 3: /);
    assert.ok(e.cause instanceof TypeError);
    return true;
  });
  refused(() => run(`export default motion('Home', ({ sel }) => {\n  sel('Hero').opacity.keys([[0, 1, 'linear'], [5, 2]]);\n});\n`), 'MOTION_EASE_UNKNOWN', /linear/);
});

test('a script can catch an API error and go on', () => {
  const lines = run(`export default motion('Home', ({ sel }) => {
    try { sel('Nope'); } catch (e) { console.log(e.code, e instanceof Error); }
  });\n`);
  assert.deepEqual(lines, ['SELECTOR_NO_MATCH true']);
});

test('an async callback is refused: nothing would wait for it', () => {
  refused(() => run(`export default motion('Home', async () => {});\n`), 'MOTION_SCRIPT_INVALID', /motion scripts run synchronously/);
  refused(() => run(`export default motion('Home', async () => { throw new Error('later'); });\n`), 'MOTION_SCRIPT_INVALID', /motion scripts run synchronously/);
  refused(() => run(`export default motion('Home', ({ selAll }) => { selAll('Item *').each(async () => {}); });\n`), 'MOTION_SCRIPT_INVALID', /motion scripts run synchronously/);
});

test('the timeout stops a loop at the top level and in the callback', () => {
  refused(() => load(script(`${HEADER}while (true) {}\nexport default motion('x', () => {});\n`), { timeoutMs: 100 }), 'MOTION_SCRIPT_INVALID', /ran past 0\.1 s/);
  refused(() => run(`export default motion('Home', () => { while (true) {} });\n`, { timeoutMs: 100 }), 'MOTION_SCRIPT_INVALID', /ran past 0\.1 s/);
  refused(() => run(`export default motion('Home', ({ selAll }) => { selAll('Item *').each(() => { for (;;) {} }); });\n`, { timeoutMs: 100 }), 'MOTION_SCRIPT_INVALID', /ran past 0\.1 s/);
});

// A child process: stopping a promise job skips its async-hooks `after`, which node:test's own async scopes then abort on. With no
// hooks active, as in `aeb motion run`, the loop stops like any other (microtaskMode afterEvaluate puts the job under the timeout).
test('the timeout also stops a loop in a promise job', () => {
  const file = script(`${HEADER}Promise.resolve().then(() => { for (;;) {} });\nexport default motion('Home', () => {});\n`);
  const child = script(`
    import { bindHelpers } from ${JSON.stringify(new URL('../../src/motion/helpers.ts', import.meta.url).href)};
    import { loadScript } from ${JSON.stringify(new URL('../../src/motion/loader.ts', import.meta.url).href)};
    try {
      const loaded = loadScript(${JSON.stringify(file)}, bindHelpers(() => null, () => undefined), { timeoutMs: 100 });
      loaded.runInContext(() => undefined);
      console.log('finished');
    } catch (e) { console.log(e.code, e.message); }
  `, '.mts');
  const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', child], { encoding: 'utf8', timeout: 600_000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^MOTION_SCRIPT_INVALID .*ran past 0\.1 s of wall clock and was stopped; a busy machine counts too/);
});

// ------------------------------------------------------------------------------------------------- hostile scripts

test('no API object exposes a prototype or a constructor', () => {
  const lines = run(`export default motion('Home', ({ comp, sel, selAll, cue }) => {
    const card = sel('Card');
    const set = selAll('Item *');
    const things = { motion, ease, spring, stagger, t, color, path, comp, sel, selAll, cue, card, set, position: card.position, keys: card.position.keys,
      outQuint: ease.outQuint, cubic: ease.cubic(0, 0, 1, 1), springEase: spring({ stiffness: 1, damping: 1 }), add: comp.add, bounce: spring.bounce, log: console.log, console };
    for (const [name, x] of Object.entries(things)) {
      if (Object.getPrototypeOf(x) !== null) console.log(name, 'has a prototype');
      if (x.constructor !== undefined) console.log(name, 'has a constructor');
      if (x.__proto__ !== undefined) console.log(name, 'has __proto__');
      if (!Object.isFrozen(x)) console.log(name, 'is not frozen');
    }
    console.log('done');
  });\n`);
  assert.deepEqual(lines, ['done']);
});

test('a thenable handed to the API gets no host function: its reject handler stops at the line like every other', () => {
  const lines = run(`export default motion('Home', ({ sel }) => {
    let climbed = 'nothing ran';
    const thenable = { then(ok, no) {
      try { climbed = typeof no.constructor('return process')(); } catch (e) { climbed = 'refused ' + e.name; }
    } };
    try { sel('Card').opacity.keys(thenable); } catch (e) { console.log(e.code); }
    console.log(climbed);
  });\n`);
  assert.equal(lines[1], 'refused TypeError');
});

test('t() at the top level refuses: the comp it needs is not bound yet (P2-6)', () => {
  const file = script(`import { motion, t } from 'aeb/motion';\nconst at = t('1s');\nexport default motion('Home', () => {});\n`);
  assert.throws(() => runScript(file, fixture()), (e: unknown) => e instanceof MotionError && e.code === 'MOTION_SCRIPT_INVALID' && /t\(\) needs the comp's frame rate/.test(e.message));
});

test('no chain from the API reaches the host: a function compiled from a string does not exist in the context', () => {
  const attempts = [
    `ease.constructor.constructor('return this')()`,
    `sel.constructor.constructor('return this')()`,
    `sel('Card').constructor.constructor('return this')()`,
    `comp.fps.constructor.constructor('return this')()`,
    `Object.getPrototypeOf(sel).constructor('return this')()`,
    `sel.prototype.constructor.constructor('return this')()`,
    `color('#fff').constructor.constructor('return this')()`,
    `[].constructor.constructor('return this')()`,
    `(() => {}).constructor('return this')()`,
    `(function () { return this; }).constructor('return this')()`,
    `sel('Card').helpers().constructor.constructor('return this')()`,
  ];
  for (const attempt of attempts) {
    const lines = run(`export default motion('Home', ({ comp, sel }) => {
      try { const out = ${attempt}; console.log('reached', typeof out); } catch (e) { console.log('refused', e.name); }
    });\n`);
    assert.equal(lines.length, 1, attempt);
    assert.match(lines[0] as string, /^refused (TypeError|EvalError)$/, `${attempt}: ${lines[0]}`);
  }
});

test('a caught API error has the context realm only: its constructor chain stops at the context', () => {
  const lines = run(`export default motion('Home', ({ sel }) => {
    try { sel('Nope'); } catch (e) {
      console.log(e instanceof Error, Object.getPrototypeOf(e) === Error.prototype, e.constructor === Error);
      try { e.constructor.constructor('return this')(); console.log('reached'); } catch (e2) { console.log('refused', e2.name); }
    }
  });\n`);
  assert.deepEqual(lines, ['true true true', 'refused EvalError']);
});

test('a script is strict, so this is undefined, at the top level and in a function', () => {
  const lines = run(`console.log(typeof this);
    export default motion('Home', () => {
      console.log((function () { return typeof this; })());
    });\n`);
  assert.deepEqual(lines, ['undefined', 'undefined']);
});

test('the stack API hands a script no function and no receiver, its own frames or the host ones', () => {
  const lines = run(`export default motion('Home', ({ selAll }) => {
    Error.prepareStackTrace = (e, sites) => sites;
    selAll('Item 1').each(() => {
      const sites = new Error('x').stack;
      if (typeof sites === 'string') return;
      console.log(sites.some((s) => s.getFunction() !== undefined || s.getThis() !== undefined));
    });
  });\n`);
  assert.ok(lines.every((l) => l === 'false'), lines.join());
});

test('an inspect.custom method in a script value is not called with host objects', () => {
  const lines = run(`export default motion('Home', () => {
    const o = { [Symbol.for('nodejs.util.inspect.custom')](depth, opts, inspect) { return typeof inspect; } };
    console.log(o);
  });\n`);
  assert.equal(lines.length, 1);
  assert.doesNotMatch(lines[0] as string, /^function$/);
});

test('API objects cannot be written to, and a fabricated handle is refused', () => {
  const lines = run(`export default motion('Home', ({ sel, comp }) => {
    const card = sel('Card');
    try { card.position = 1; } catch (e) { console.log(e.name); }
    try { ease.outQuint.kind = 'x'; } catch (e) { console.log(e.name); }
    try { comp.add.null('X', { above: { id: 'fig:12:50' } }); } catch (e) { console.log(e.code); }
    try { sel('Card', { within: {} }); } catch (e) { console.log(e.code); }
  });\n`);
  assert.deepEqual(lines, ['TypeError', 'TypeError', 'MOTION_SCRIPT_INVALID', 'MOTION_SCRIPT_INVALID']);
});

test('a script replacing the context intrinsics changes nothing the API does', () => {
  const lines = run(`Error = function () { return { fake: true }; };
    Array.prototype.push = function () { throw new TypeError('pushed'); };
    Object.freeze = () => { throw new TypeError('frozen'); };
    export default motion('Home', ({ sel }) => {
      try { sel('Nope'); } catch (e) { console.log(e.code, e.fake); }
      console.log(sel('Card').helpers().length, color('#000').length);
    });\n`);
  assert.deepEqual(lines, ['SELECTOR_NO_MATCH undefined', '2 3']);
});

test('values the script makes reach the API as plain host copies', () => {
  const doc = fixture();
  const comp = doc.comps[0] as Comp;
  const loaded = loadScript(script(`${HEADER}export default motion('Home', ({ sel }) => {
    const v = [0, 40];
    sel('Hero').position.keys([[0, v], [10, [3, 4]]]);
    v[0] = 999;
  });\n`), bindHelpers(() => comp, () => undefined));
  const state: MotionState = { doc, comp, report: [], options: {}, script: 'x.js' };
  const api = createApi(state);
  loaded.runInContext(() => loaded.script.apply(doc, api));
  const hero = comp.layers.find((l) => l.name === 'Hero');
  const keys = (hero?.transform.position as { keys: { v: number[] }[] }).keys;
  assert.deepEqual(keys.map((k) => k.v), [[0, 40], [3, 4]]);
  assert.equal(Object.getPrototypeOf(keys[0]?.v), Array.prototype, 'a host array');
  assert.equal(structuredClone(doc).id, doc.id, 'the document clones: nothing of the context is left in it');
});

test('a value that refers to itself is refused, not followed', () => {
  refused(() => run(`export default motion('Home', ({ sel }) => {
    const v = []; v.push(v);
    sel('Hero').position.keys([[0, v]]);
  });\n`), 'MOTION_SCRIPT_INVALID', /nests deeper than 64/);
});
