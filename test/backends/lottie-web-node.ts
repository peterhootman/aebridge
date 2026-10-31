// The vendored lottie-web running in Node under a stub DOM, so "evaluates in lottie-web semantics" is lottie-web's own
// interpolation on every CI runner, with no browser and no port of it. The SVG renderer only needs elements to hold
// attributes; everything read back comes from its property objects. A render error is caught inside lottie-web and leaves
// a blank frame, so the stub turns it into a thrown error.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const LOTTIE_JS = path.resolve(import.meta.dirname, '..', '..', 'dist', 'vendor', 'lottie.min.js');

type Any = Record<string, any>;

function element(): Any {
  const out: Any = {
    style: {},
    childNodes: [],
    setAttribute() {},
    setAttributeNS() {},
    removeAttribute() {},
    getAttribute: () => null,
    appendChild: (c: unknown) => c,
    insertBefore: (c: unknown) => c,
    removeChild() {},
    addEventListener() {},
    removeEventListener() {},
    getContext: () => new Proxy({}, { get: () => () => ({ width: 0 }) }),
    getBBox: () => ({ x: 0, y: 0, width: 0, height: 0 }),
    getComputedTextLength: () => 0,
    cloneNode: () => element(),
    getElementsByTagName: () => [],
    firstChild: null,
    offsetWidth: 0,
    offsetHeight: 0,
    textContent: '',
  };
  return out;
}

function load(): Any {
  const document = {
    createElementNS: element,
    createElement: element,
    createTextNode: element,
    getElementsByTagName: () => [],
    getElementsByClassName: () => [],
    querySelector: () => null,
    body: element(),
    head: element(),
    documentElement: element(),
    addEventListener() {},
    readyState: 'complete',
    hidden: false,
    visibilityState: 'visible',
  };
  const ctx: Any = {
    document, navigator: { userAgent: 'node' }, console, setTimeout, clearTimeout, setInterval, clearInterval, performance,
    location: { origin: 'x', href: 'x' }, requestAnimationFrame: () => 0, cancelAnimationFrame: () => 0,
    XMLHttpRequest: function XMLHttpRequest() {}, Blob: function Blob() {}, URL: { createObjectURL: () => '' },
  };
  ctx.window = ctx;
  ctx.self = ctx;
  vm.runInContext(readFileSync(LOTTIE_JS, 'utf8'), vm.createContext(ctx));
  return ctx.lottie;
}

let cached: Any | undefined;

/** A document in lottie-web, driven frame by frame. */
export async function openInLottieWeb(doc: object): Promise<{ goTo(frame: number): void; elements: Any[] }> {
  cached ??= load();
  const anim = (cached as Any).loadAnimation({ container: element(), renderer: 'svg', autoplay: false, loop: false, animationData: structuredClone(doc) });
  let failure: unknown;
  anim.triggerRenderFrameError = (e: unknown): void => {
    failure = e;
  };
  anim.setSubframe(false);
  for (let i = 0; i < 400 && !anim.isLoaded; i++) await new Promise((r) => setTimeout(r, 5));
  if (!anim.isLoaded) throw new Error('lottie-web did not load the document');
  return {
    goTo(frame) {
      anim.goToAndStop(frame, true);
      if (failure) throw failure;
    },
    get elements() {
      return anim.renderer.elements as Any[];
    },
  };
}

const staticProp = (k: unknown): object => ({ a: 0, k });

/**
 * Evaluates Lottie properties as lottie-web does: each one becomes the Anchor of its own null layer (any length, no unit
 * multiplier), and the result is the value at each frame in the property's own units. `values[i][j]` is property i at
 * frames[j], always an array.
 */
export async function evaluate(props: object[], frames: number[], fps = 30, op = 240): Promise<number[][][]> {
  const layers = props.map((a, i) => {
    const raw = a as { a?: number; k: unknown };
    const prop = raw.a === 1 ? a : staticProp(Array.isArray(raw.k) ? raw.k : [raw.k]);
    return { ddd: 0, ind: i + 1, ty: 3, nm: `p${i}`, sr: 1, ao: 0, ip: 0, op, st: 0, bm: 0, ks: { o: staticProp(100), r: staticProp(0), p: staticProp([0, 0, 0]), a: prop, s: staticProp([100, 100, 100]) } };
  });
  const anim = await openInLottieWeb({ v: '5.12.2', fr: fps, ip: 0, op, w: 100, h: 100, assets: [], layers });
  const out: number[][][] = props.map(() => []);
  for (const f of frames) {
    anim.goTo(f);
    anim.elements.forEach((el, i) => (out[i] as number[][]).push(Array.from(el.finalTransform.mProp.a.v as ArrayLike<number>)));
  }
  return out;
}
