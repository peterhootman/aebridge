// fit-p13.mjs : probe P10 (blur and shadow calibration, script scripts/p13_blur_shadow.jsx) fitting in Node.
//
//   node probes/ae-26.5-macos/fit-p13.mjs figma [--dump <dir>] [--png1 <file>] [--png2 <file>] [--out <json>]
//       Fits the Figma side: every effect node of the committed Calibration dump (test/fixtures/figma/mcp/calibration)
//       is located in the Figma exports (test/fixtures/figma/screens/calibration@1x.png and @2x.png) and fitted with a
//       Gaussian model. Writes probes/ae-26.5-macos/data/p13_figma_fits.json and prints a table.
//   node probes/ae-26.5-macos/fit-p13.mjs ae [--results <dir>] [--figma <json>] [--out <json>]
//       Fits the After Effects side: reads the probe payload <results>/p13_blur_shadow.json (written by
//       `aeb probe run p13_blur_shadow`, default results dir probes/results/26.5-mac) and the PNG frames it lists, fits
//       every case with the same models, inverts the AE parameter-to-sigma curves at the Figma fits and prints the
//       calibration multipliers (blur, background blur, shadow softness, shadow opacity scale, layer-style opacity scale,
//       layer-style size). Writes <results>/p13_fit.json. calibration.json is never edited here.
//       Retired group: `bgblur` fits the background blur as p13 built it (Gaussian Blur 2 through the adjustment layer),
//       a construction the bridge no longer emits; effects.bgBlurMultiplier comes from p15_bgblur_kernel (Gaussian Blur
//       (Legacy), REPORT.md section 14), and the bgblur numbers this writes are not a calibration source.
//   node probes/ae-26.5-macos/fit-p13.mjs selftest
//       Renders synthetic cases with known parameters through the same models and checks that the fitters recover them.
//
// Models (all separable, each pixel integrated over its unit square, so a sharp edge is sigma 0 and not half a pixel):
//   edge(e, i, s)   = mean over x in [i, i+1] of Phi((e - x) / s)
//   box(a, b, i, s) = edge(b, i, s) - edge(a, i, s)              (a 1D interval [a, b] blurred by a Gaussian of sigma s)
//   blur      coverage(i, j) = A box(x0-g+dx, x1+g+dx, i) box(y0-g+dy, y1+g+dy, j)         coverage = (bg - I) / (bg - fg)
//   shadow    alpha(i, j)    = A box(x0-s+ox, x1+s+ox, i) box(y0-s+oy, y1+s+oy, j)          alpha = (bg - I) / bg, outside the node
//   inner     alpha(i, j)    = A (1 - box(x0+s+ox, x1-s+ox, i) box(y0+s+oy, y1-s+oy, j))    alpha = (F - I) / F, inside the node
//   bgblur    I(i)           = a + b sum_k box(k0+dx, k1+dx, i)                               mean over the panel's middle rows
// The fitted sigma is reported in 1x pixels (image pixels divided by the export scale).
import fs from 'node:fs';
import path from 'node:path';
import { decodePng } from './png.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(HERE, '..', '..');

// ------------------------------------------------------------------------------------------------ math

/** erf, W. J. Cody's rational approximations through the complementary error function (abs error below 1e-14). */
export function erf(x) {
  const ax = Math.abs(x);
  if (ax < 0.5) {
    const t = x * x;
    const p = [3.16112374387056560, 113.864154151050156, 377.485237685302021, 3209.37758913846947, 0.185777706184603153];
    const q = [23.6012909523441209, 244.024637934444173, 1282.61652607737228, 2844.23683343917062];
    const num = (((p[4] * t + p[0]) * t + p[1]) * t + p[2]) * t + p[3];
    const den = (((t + q[0]) * t + q[1]) * t + q[2]) * t + q[3];
    return (x * num) / den;
  }
  return x > 0 ? 1 - erfc(ax) : erfc(ax) - 1;
}

function erfc(x) {
  // x >= 0.5
  if (x > 26) return 0;
  let r;
  if (x <= 4) {
    const c = [0.564188496988670089, 8.88314979438837594, 66.1191906371416295, 298.635138197400131, 881.952221241769090, 1712.04761263407058, 2051.07837782607147, 1230.33935479799725, 2.15311535474403846e-8];
    const d = [15.7449261107098347, 117.693950891312499, 537.181101862009858, 1621.38957456669019, 3290.79923573345963, 4362.61909014324716, 3439.36767414372164, 1230.33935480374942];
    let num = c[8] * x;
    let den = x;
    for (let i = 0; i < 7; i++) {
      num = (num + c[i]) * x;
      den = (den + d[i]) * x;
    }
    r = (num + c[7]) / (den + d[7]);
  } else {
    const p = [0.305326634961232344, 0.360344899949804439, 0.125781726111229246, 0.0160837851487422766, 6.58749161529837803e-4, 0.0163153871373020978];
    const q = [2.56852019228982242, 1.87295284992346725, 0.527905102951428412, 0.0605183413124413191, 0.00233520497626869185];
    const z = 1 / (x * x);
    let num = p[5] * z;
    let den = z;
    for (let i = 0; i < 4; i++) {
      num = (num + p[i]) * z;
      den = (den + q[i]) * z;
    }
    r = (z * (num + p[4])) / (den + q[4]);
    r = (1 / Math.sqrt(Math.PI) - r) / x;
  }
  const xs = Math.trunc(x * 16) / 16;
  const del = (x - xs) * (x + xs);
  return Math.exp(-xs * xs) * Math.exp(-del) * r;
}

const SQRT2 = Math.SQRT2;
const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);
export const Phi = (z) => 0.5 * (1 + erf(z / SQRT2));
const phi = (z) => INV_SQRT_2PI * Math.exp(-0.5 * z * z);
/** Antiderivative of Phi: G'(u) = Phi(u). */
const G = (u) => u * Phi(u) + phi(u);
const MIN_SIGMA = 0.02;

/** Mean over x in [i, i + 1] of Phi((e - x) / s). */
export function edge(e, i, s) {
  const sg = Math.max(MIN_SIGMA, s);
  return sg * (G((e - i) / sg) - G((e - i - 1) / sg));
}
/** The interval [a, b] blurred with sigma s, averaged over pixel i. */
export function box(a, b, i, s) {
  return b > a ? edge(b, i, s) - edge(a, i, s) : 0;
}

// ------------------------------------------------------------------------------------------------ Nelder-Mead

/** Minimizes f over R^n from x0 with initial steps; returns { x, f }. Restarts once from the best point. */
export function nelderMead(f, x0, steps, opts = {}) {
  const maxIter = opts.maxIter ?? 4000;
  const tol = opts.tol ?? 1e-12;
  let best = { x: x0.slice(), f: f(x0) };
  for (let restart = 0; restart < (opts.restarts ?? 3); restart++) {
    const n = best.x.length;
    let simplex = [best.x.slice()];
    for (let k = 0; k < n; k++) {
      const p = best.x.slice();
      p[k] += steps[k] * (restart === 0 ? 1 : 0.3);
      simplex.push(p);
    }
    let vals = simplex.map(f);
    for (let it = 0; it < maxIter; it++) {
      const order = vals.map((v, i) => i).sort((a, b) => vals[a] - vals[b]);
      simplex = order.map((i) => simplex[i]);
      vals = order.map((i) => vals[i]);
      if (Math.abs(vals[n] - vals[0]) <= tol * (Math.abs(vals[0]) + 1e-30)) break;
      const c = new Array(n).fill(0);
      for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) c[k] += simplex[i][k] / n;
      const lerp = (t) => c.map((ck, k) => ck + t * (simplex[n][k] - ck));
      const xr = lerp(-1);
      const fr = f(xr);
      if (fr < vals[0]) {
        const xe = lerp(-2);
        const fe = f(xe);
        if (fe < fr) {
          simplex[n] = xe;
          vals[n] = fe;
        } else {
          simplex[n] = xr;
          vals[n] = fr;
        }
      } else if (fr < vals[n - 1]) {
        simplex[n] = xr;
        vals[n] = fr;
      } else {
        const xc = fr < vals[n] ? lerp(-0.5) : lerp(0.5);
        const fc = f(xc);
        if (fc < Math.min(fr, vals[n])) {
          simplex[n] = xc;
          vals[n] = fc;
        } else {
          for (let i = 1; i <= n; i++) {
            simplex[i] = simplex[i].map((v, k) => simplex[0][k] + 0.5 * (v - simplex[0][k]));
            vals[i] = f(simplex[i]);
          }
        }
      }
    }
    const i0 = vals.indexOf(Math.min(...vals));
    if (vals[i0] < best.f) best = { x: simplex[i0].slice(), f: vals[i0] };
  }
  return best;
}

// ------------------------------------------------------------------------------------------------ images

/** An image accessor over a decoded PNG: lum(x, y) is the mean of R, G, B in 0..255; alpha(x, y) in 0..255. */
export function imageOf(png) {
  const ch = png.channels;
  return {
    width: png.width,
    height: png.height,
    lum(x, y) {
      const p = png.px8 ? png.px8(x, y) : png.px(x, y);
      return ch >= 3 ? (p[0] + p[1] + p[2]) / 3 : p[0];
    },
    alpha(x, y) {
      const p = png.px8 ? png.px8(x, y) : png.px(x, y);
      return ch === 4 ? p[3] : ch === 2 ? p[1] : 255;
    },
  };
}

export function loadImage(file) {
  return imageOf(decodePng(fs.readFileSync(file)));
}

function clampWin(img, x0, y0, x1, y1) {
  return [Math.max(0, Math.floor(x0)), Math.max(0, Math.floor(y0)), Math.min(img.width, Math.ceil(x1)), Math.min(img.height, Math.ceil(y1))];
}

// ------------------------------------------------------------------------------------------------ fitters
//
// Every fitter takes the image, the export scale k (image pixels per 1x pixel), the case in 1x units and returns
// { sigma, A, ..., rms, n } with sigma and offsets in 1x pixels.

const sq = (v) => v * v;

/**
 * A rectangular window of observations with a mask. The 2D models are separable, so one evaluation computes a column
 * profile and a row profile (W + H erf calls) and combines them per pixel.
 */
function grid(img, win, value, keep) {
  const [x0, y0, x1, y1] = win;
  const W = x1 - x0;
  const H = y1 - y0;
  const v = new Float64Array(W * H);
  const m = new Uint8Array(W * H);
  let n = 0;
  for (let j = y0; j < y1; j++) {
    for (let i = x0; i < x1; i++) {
      const q = (j - y0) * W + (i - x0);
      if (keep && !keep(i, j)) continue;
      v[q] = value(i, j);
      m[q] = 1;
      n++;
    }
  }
  return { x0, y0, W, H, v, m, n };
}

/** Sum of squares of A * X(i) * Y(j) (or A * (1 - X Y) when inverse) against the grid. */
function sse(g, A, X, Y, inverse) {
  let s = 0;
  for (let r = 0; r < g.H; r++) {
    const yr = Y[r];
    const base = r * g.W;
    for (let c = 0; c < g.W; c++) {
      const q = base + c;
      if (!g.m[q]) continue;
      const xy = X[c] * yr;
      const d = (inverse ? A * (1 - xy) : A * xy) - g.v[q];
      s += d * d;
    }
  }
  return s;
}

function profile(n, origin, a, b, sigma) {
  const out = new Float64Array(n);
  for (let k = 0; k < n; k++) out[k] = box(a, b, origin + k, sigma);
  return out;
}

/** Layer blur of an opaque rectangle of luminance fg over a background bg. */
export function fitBlur(img, k, c) {
  const [x, y, w, h] = c.rect.map((v) => v * k);
  const m = (c.margin ?? 44) * k;
  const bg = c.bg ?? 255;
  const fg = c.fg ?? 32;
  const g = grid(img, clampWin(img, x - m, y - m, x + w + m, y + h + m), (i, j) => (bg - img.lum(i, j)) / (bg - fg));
  const f = (p) => {
    if (p[1] < MIN_SIGMA) return 1e30;
    const X = profile(g.W, g.x0, x - p[4] + p[2], x + w + p[4] + p[2], p[1]);
    const Y = profile(g.H, g.y0, y - p[4] + p[3], y + h + p[4] + p[3], p[1]);
    return sse(g, p[0], X, Y, false);
  };
  const s0 = Math.max(0.5, (c.guess ?? 4) * k);
  const r = nelderMead(f, [1, s0, 0, 0, 0], [0.05, s0 * 0.4, 0.5, 0.5, 0.5]);
  return { sigma: r.x[1] / k, A: r.x[0], dx: r.x[2] / k, dy: r.x[3] / k, grow: r.x[4] / k, rms: Math.sqrt(r.f / g.n), n: g.n };
}

/** Drop shadow of an opaque rectangle (black shadow over a white background); the rectangle's own pixels are excluded. */
export function fitShadow(img, k, c) {
  const [x, y, w, h] = c.rect.map((v) => v * k);
  const m = (c.margin ?? 44) * k;
  const bg = c.bg ?? 255;
  const g = grid(img, clampWin(img, x - m, y - m, x + w + m, y + h + m), (i, j) => (bg - img.lum(i, j)) / bg, (i, j) => !(i >= x - 1 && i < x + w + 1 && j >= y - 1 && j < y + h + 1));
  const fixS = typeof c.fixSpread === 'number' ? c.fixSpread * k : null;
  const unpack = (p) => ({ A: p[0], s: p[1], ox: p[2], oy: p[3], sp: fixS === null ? p[4] : fixS });
  const f = (p) => {
    const q = unpack(p);
    if (q.s < MIN_SIGMA || q.A < 0) return 1e30;
    const X = profile(g.W, g.x0, x - q.sp + q.ox, x + w + q.sp + q.ox, q.s);
    const Y = profile(g.H, g.y0, y - q.sp + q.oy, y + h + q.sp + q.oy, q.s);
    return sse(g, q.A, X, Y, false);
  };
  const s0 = Math.max(0.5, (c.guess ?? 4) * k);
  const x0 = [0.5, s0, (c.offset?.[0] ?? 0) * k, (c.offset?.[1] ?? 8) * k];
  const st = [0.1, s0 * 0.4, 1, 1];
  if (fixS === null) {
    x0.push(0);
    st.push(1);
  }
  const r = nelderMead(f, x0, st);
  const q = unpack(r.x);
  return { sigma: q.s / k, A: q.A, ox: q.ox / k, oy: q.oy / k, spread: q.sp / k, spreadFixed: fixS !== null, rms: Math.sqrt(r.f / g.n), n: g.n };
}

/** Inner shadow (black) inside an opaque rectangle of luminance fill; only the rectangle's interior is fitted. */
export function fitInner(img, k, c) {
  const [x, y, w, h] = c.rect.map((v) => v * k);
  const F = c.fill ?? 217;
  const g = grid(img, clampWin(img, x + 1, y + 1, x + w - 1, y + h - 1), (i, j) => (F - img.lum(i, j)) / F);
  const fixS = typeof c.fixSpread === 'number' ? c.fixSpread * k : null;
  const unpack = (p) => ({ A: p[0], s: p[1], ox: p[2], oy: p[3], sp: fixS === null ? p[4] : fixS });
  const f = (p) => {
    const q = unpack(p);
    if (q.s < MIN_SIGMA || q.A < 0) return 1e30;
    const X = profile(g.W, g.x0, x + q.sp + q.ox, x + w - q.sp + q.ox, q.s);
    const Y = profile(g.H, g.y0, y + q.sp + q.oy, y + h - q.sp + q.oy, q.s);
    return sse(g, q.A, X, Y, true);
  };
  const s0 = Math.max(0.5, (c.guess ?? 4) * k);
  const x0 = [0.5, s0, (c.offset?.[0] ?? 4) * k, (c.offset?.[1] ?? 4) * k];
  const st = [0.1, s0 * 0.4, 1, 1];
  if (fixS === null) {
    x0.push(0);
    st.push(1);
  }
  const r = nelderMead(f, x0, st);
  const q = unpack(r.x);
  return { sigma: q.s / k, A: q.A, ox: q.ox / k, oy: q.oy / k, spread: q.sp / k, spreadFixed: fixS !== null, rms: Math.sqrt(r.f / g.n), n: g.n };
}

/** Background blur: the panel's middle rows over vertical stripes; I(i) = a + b * sum of the blurred stripes. */
export function fitBgBlur(img, k, c) {
  const [x, y, w, h] = c.rect.map((v) => v * k);
  const inset = (c.inset ?? 12) * k;
  const rows = [];
  for (let j = Math.round(y + h * 0.3); j < Math.round(y + h * 0.7); j++) rows.push(j);
  const [wx0, , wx1] = clampWin(img, x + inset, 0, x + w - inset, 1);
  const pts = [];
  for (let i = wx0; i < wx1; i++) {
    let s = 0;
    for (const j of rows) s += img.lum(i, j);
    pts.push([i, s / rows.length]);
  }
  const bars = c.stripes.map(([a, b]) => [a * k, b * k]);
  const model = (p, i) => {
    let s = 0;
    for (const [a, b] of bars) s += box(a + p[3], b + p[3], i, p[2]);
    return p[0] + p[1] * s;
  };
  const f = (p) => {
    if (p[2] < MIN_SIGMA) return 1e30;
    let s = 0;
    for (const [i, v] of pts) s += sq(model(p, i) - v);
    return s;
  };
  const s0 = Math.max(0.5, (c.guess ?? 6) * k);
  const r = nelderMead(f, [255, -178, s0, 0], [5, 10, s0 * 0.4, 0.5]);
  let minAlpha = 255;
  for (let j = Math.ceil(y); j < Math.floor(y + h); j++) for (let i = Math.ceil(x); i < Math.floor(x + w); i++) minAlpha = Math.min(minAlpha, img.alpha(i, j));
  return { sigma: r.x[2] / k, a: r.x[0], b: r.x[1], dx: r.x[3] / k, rms: Math.sqrt(r.f / pts.length), n: pts.length, minAlphaInPanel: minAlpha };
}

const FITTERS = { blur: fitBlur, shadow: fitShadow, inner: fitInner, bgblur: fitBgBlur };

export function fitCase(img, k, c) {
  const fn = FITTERS[c.kind];
  if (!fn) throw new Error(`unknown case kind ${c.kind}`);
  return fn(img, k, c);
}

// ------------------------------------------------------------------------------------------------ Figma side

const lum255 = (col) => Math.round(((col.r + col.g + col.b) / 3) * 255);

/** The Figma cases from the committed MCP dump: one per effect node, in the frame's 1x pixel space. */
export function figmaCases(dumpDir) {
  const nodes = [];
  for (const f of fs.readdirSync(dumpDir).filter((n) => /^nodes-\d+\.json$/.test(n))) nodes.push(...JSON.parse(fs.readFileSync(path.join(dumpDir, f), 'utf8')).nodes);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const plan = JSON.parse(fs.readFileSync(path.join(dumpDir, 'plan.json'), 'utf8'));
  const frame = byId.get(plan.roots[0].id);
  const fx = frame.absoluteTransform[0][2];
  const fy = frame.absoluteTransform[1][2];
  const rectOf = (n) => [n.absoluteTransform[0][2] - fx, n.absoluteTransform[1][2] - fy, n.size[0], n.size[1]];
  const stripes = [];
  for (const n of nodes) if (/^Stripe /.test(n.name)) stripes.push([rectOf(n)[0], rectOf(n)[0] + n.size[0]]);
  stripes.sort((a, b) => a[0] - b[0]);
  const cases = [];
  for (const n of nodes) {
    for (const e of n.effects ?? []) {
      if (e.visible === false) continue;
      const base = { id: n.id, name: n.name, rect: rectOf(n), radius: e.radius };
      const fill = n.fills?.find((p) => p.type === 'SOLID');
      if (e.type === 'LAYER_BLUR') cases.push({ ...base, kind: 'blur', fg: fill ? lum255(fill.color) : 32, guess: e.radius / 2 });
      else if (e.type === 'DROP_SHADOW') cases.push({ ...base, kind: 'shadow', offset: [e.offset.x, e.offset.y], spread: e.spread ?? 0, fixSpread: e.spread ?? 0, alpha: e.color.a, guess: e.radius / 2 });
      else if (e.type === 'INNER_SHADOW') cases.push({ ...base, kind: 'inner', offset: [e.offset.x, e.offset.y], spread: e.spread ?? 0, fixSpread: e.spread ?? 0, alpha: e.color.a, fill: fill ? lum255(fill.color) : 217, guess: e.radius / 2 });
      else if (e.type === 'BACKGROUND_BLUR') cases.push({ ...base, kind: 'bgblur', stripes, fillAlpha: fill?.opacity ?? 1, guess: e.radius / 2 });
    }
  }
  return cases;
}

function runFigma(opts) {
  const dump = opts.dump ?? path.join(ROOT, 'test/fixtures/figma/mcp/calibration');
  const exports = [
    { scale: 1, file: opts.png1 ?? path.join(ROOT, 'test/fixtures/figma/screens/calibration@1x.png') },
    { scale: 2, file: opts.png2 ?? path.join(ROOT, 'test/fixtures/figma/screens/calibration@2x.png') },
  ];
  const cases = figmaCases(dump);
  const out = { probe: 'p13_blur_shadow (P10)', source: path.relative(ROOT, dump), model: 'separable Gaussian, pixel-integrated (fit-p13.mjs)', exports: [], cases: [] };
  const imgs = exports.map((e) => ({ ...e, img: loadImage(e.file) }));
  for (const e of imgs) out.exports.push({ scale: e.scale, file: path.relative(ROOT, e.file), size: [e.img.width, e.img.height] });
  for (const c of cases) {
    const rec = { id: c.id, name: c.name, kind: c.kind, radius: c.radius, rect: c.rect, fits: {} };
    if (c.offset) rec.offset = c.offset;
    if (c.spread !== undefined) rec.spread = c.spread;
    if (c.alpha !== undefined) rec.alpha = c.alpha;
    for (const e of imgs) rec.fits[`${e.scale}x`] = round(fitCase(e.img, e.scale, c));
    // free-spread diagnostic for shadows (is the plateau a spread or a wider kernel?)
    if (c.kind === 'shadow' || c.kind === 'inner') rec.freeSpread1x = round(fitCase(imgs[0].img, 1, { ...c, fixSpread: undefined }));
    rec.sigmaPerRadius = round((rec.fits['1x'].sigma + rec.fits['2x'].sigma) / 2 / c.radius);
    out.cases.push(rec);
  }
  const outFile = opts.out ?? path.join(HERE, 'data', 'p13_figma_fits.json');
  fs.writeFileSync(outFile, JSON.stringify(out, null, 1) + '\n');
  console.log(`Figma fits -> ${path.relative(ROOT, outFile)}`);
  console.log(table(out.cases.map((c) => [c.name, c.kind, c.radius, c.fits['1x'].sigma, c.fits['2x'].sigma, c.sigmaPerRadius, c.fits['1x'].A ?? c.fits['1x'].b, c.fits['1x'].oy ?? '', c.fits['1x'].rms]), ['node', 'kind', 'radius', 'sigma 1x', 'sigma 2x', 'sigma/radius', 'A (or b)', 'oy 1x', 'rms 1x']));
  return out;
}

// ------------------------------------------------------------------------------------------------ AE side

/** Piecewise-linear inverse of a monotone (value -> sigma) table at sigma s; extrapolates through the end segments. */
export function invert(table, s) {
  const t = table.filter((r) => Number.isFinite(r.sigma)).sort((a, b) => a.value - b.value);
  if (t.length < 2) return NaN;
  for (let i = 0; i < t.length - 1; i++) {
    const a = t[i];
    const b = t[i + 1];
    if ((s >= a.sigma && s <= b.sigma) || i === t.length - 2 || (i === 0 && s < a.sigma)) {
      if (b.sigma === a.sigma) return a.value;
      return a.value + ((s - a.sigma) * (b.value - a.value)) / (b.sigma - a.sigma);
    }
  }
  return NaN;
}

/** Least squares slope through the origin of sigma against value. */
function slope(table) {
  let sxy = 0;
  let sxx = 0;
  for (const r of table) {
    if (!Number.isFinite(r.sigma) || r.value <= 0) continue;
    sxy += r.value * r.sigma;
    sxx += r.value * r.value;
  }
  return sxx > 0 ? sxy / sxx : NaN;
}

const median = (a) => {
  const s = a.filter(Number.isFinite).sort((x, y) => x - y);
  if (!s.length) return NaN;
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

function runAe(opts) {
  const dir = opts.results ?? path.join(ROOT, 'probes', 'results', '26.5-mac');
  const payloadFile = path.join(dir, 'p13_blur_shadow.json');
  if (!fs.existsSync(payloadFile)) throw new Error(`no ${payloadFile}: run \`node bin/aeb.js probe run p13_blur_shadow\` first (see docs/dev-notes/phase1-closeout-calibration.md)`);
  const payload = JSON.parse(fs.readFileSync(payloadFile, 'utf8'));
  const figmaFile = opts.figma ?? path.join(HERE, 'data', 'p13_figma_fits.json');
  const figma = JSON.parse(fs.readFileSync(figmaFile, 'utf8'));
  return aeReport(payload, figma, (f) => loadImage(path.join(dir, f)), opts.out ?? path.join(dir, 'p13_fit.json'));
}

/** Fits every AE case of the payload and derives the multipliers against the Figma fits. */
export function aeReport(payload, figma, load, outFile) {
  const cases = payload.cases ?? [];
  const errors = Object.keys(payload).filter((k) => k.startsWith('ERROR_')).map((k) => `${k}: ${payload[k]}`);
  const fitted = [];
  for (const c of cases) {
    const frames = [];
    for (const f of c.files ?? []) {
      try {
        frames.push({ file: f, fit: round(fitCase(load(f), 1, c)) });
      } catch (e) {
        frames.push({ file: f, error: String(e.message ?? e) });
      }
    }
    const ok = frames.filter((fr) => fr.fit);
    const fit = ok.length ? ok[0].fit : null;
    // the two saved frames are the same static scene; a difference means an incomplete asynchronous write
    const frameDelta = ok.length > 1 ? round(Math.abs(ok[0].fit.sigma - ok[1].fit.sigma)) : null;
    fitted.push({ ...c, fit, frames, frameDelta });
  }
  const pick = (group) => fitted.filter((c) => c.group === group && c.fit).map((c) => ({ value: c.value, sigma: c.fit.sigma, A: c.fit.A, c }));
  const fig = (kind, pred = () => true) => figma.cases.filter((c) => c.kind === kind && pred(c));
  const figSigma = (c) => (c.fits['1x'].sigma + c.fits['2x'].sigma) / 2;
  const result = { probe: payload.probe, app_version: payload.app_version, errors, curves: {}, multipliers: {}, checks: {}, cases: fitted.map((c) => ({ id: c.id, group: c.group, value: c.value, opacity: c.opacity, fit: c.fit, frameDelta: c.frameDelta, frames: c.frames.filter((f) => f.error) })) };

  const curve = (name, group) => {
    const t = pick(group);
    result.curves[name] = { group, points: t.map((r) => ({ value: r.value, sigma: r.sigma, A: r.A })), sigmaPerValue: round(slope(t)) };
    return t;
  };
  const per = (t, figCases, unit) =>
    figCases.map((c) => {
      const s = figSigma(c);
      const v = invert(t, s);
      return { figma: c.name, radius: c.radius, figmaSigma: round(s), aeValue: round(v), multiplier: round(v / c.radius), linearMultiplier: round(s / slope(t) / c.radius), unit };
    });

  // layer blur: Gaussian Blur blurriness
  const blurT = curve('gaussianBlur', 'blur');
  const blurPer = per(blurT, fig('blur'), 'blurriness');
  result.multipliers['effects.blurMultiplier'] = { value: round(median(blurPer.map((r) => r.multiplier))), per: blurPer };
  result.multipliers['effects.aeBlurSigmaFactor'] = { value: result.curves.gaussianBlur.sigmaPerValue, note: 'AE sigma per unit of blurriness (M3 measured 0.2625 on the UI Card glow)' };

  // background blur: the runtime's adjustment-layer construction
  const bgT = curve('backgroundBlur', 'bgblur');
  const bgPer = per(bgT, fig('bgblur'), 'blurriness');
  result.multipliers['effects.bgBlurMultiplier'] = { value: round(median(bgPer.map((r) => r.multiplier))), per: bgPer };
  result.checks.bgBlurMinAlpha = pick('bgblur').map((r) => ({ value: r.value, minAlphaInPanel: r.c.fit.minAlphaInPanel }));

  // Drop Shadow effect: softness at the raw opacity 127.5
  const fxT = curve('dropShadowEffect', 'fxshadow');
  const figShadows = fig('shadow', (c) => !c.spread);
  const fxPer = per(fxT, figShadows, 'softness');
  result.multipliers['effects.shadowSoftnessMultiplier'] = { value: round(median(fxPer.map((r) => r.multiplier))), per: fxPer };
  const figA = median(figShadows.map((c) => c.fits['1x'].A));
  const fxA = median(fxT.filter((r) => r.c.opacity === 127.5 && r.value > 0).map((r) => r.A));
  const fxFull = fitted.find((c) => c.group === 'fxshadow-opacity' && c.fit);
  // raw needed for Figma's peak, per unit of IR alpha (the Figma shadows are alpha 0.5)
  result.multipliers['effects.dropShadowOpacityScale'] = {
    value: round((127.5 * figA) / fxA / 0.5),
    figmaPeak: round(figA),
    aePeakAtRaw127_5: round(fxA),
    aePeakAtRaw255: fxFull ? fxFull.fit.A : null,
    note: '255 means the measured p06 rule (raw = alpha x 255) also matches Figma peak opacity',
  };
  result.checks.dropShadowEffectOffset = fxT.map((r) => ({ softness: r.value, ox: r.c.fit.ox, oy: r.c.fit.oy }));

  // Drop Shadow layer style: size and opacity
  const stT = curve('dropShadowStyle', 'styleshadow');
  const stPer = per(stT, figShadows, 'size');
  result.multipliers['styles.dropShadowSizeMultiplier'] = { value: round(median(stPer.map((r) => r.multiplier))), per: stPer, note: 'proposed new key: the importer writes style size = radius x effects.shadowSoftnessMultiplier today' };
  const opT = fitted.filter((c) => c.group === 'styleshadow-opacity' && c.fit).map((c) => ({ opacity: c.opacity, A: c.fit.A }));
  const stA = stT.filter((r) => r.c.opacity === 50).map((r) => r.A / 50);
  const perUnit = median(stA.concat(opT.map((r) => r.A / r.opacity)));
  result.multipliers['styles.shadowOpacityScale'] = { value: round(figA / perUnit / 0.5), aePeakPerOpacityUnit: round(perUnit), points: opT, note: '100 means percent (the default)' };
  result.checks.dropShadowStyleOffset = stT.map((r) => ({ size: r.value, ox: r.c.fit.ox, oy: r.c.fit.oy }));
  const figSpread = fig('shadow', (c) => c.spread > 0).map((c) => ({ figma: c.name, sigma: round(figSigma(c)), spread: c.spread, freeSpread1x: c.freeSpread1x }));
  result.checks.spread = { figma: figSpread, ae: fitted.filter((c) => c.group === 'styleshadow-spread' && c.fit).map((c) => ({ size: c.value, chokeMatte: c.spread, fit: c.fit })) };

  // Inner Shadow layer style: size
  const inT = curve('innerShadowStyle', 'styleinner');
  const inPer = per(inT, fig('inner'), 'size');
  result.multipliers['styles.innerShadowSizeMultiplier'] = { value: round(median(inPer.map((r) => r.multiplier))), per: inPer, note: 'proposed new key (see styles.dropShadowSizeMultiplier)' };
  result.checks.innerShadowOffset = inT.map((r) => ({ size: r.value, ox: r.c.fit.ox, oy: r.c.fit.oy, A: r.A }));
  result.checks.styleReadback = payload.styleReadback ?? null;

  if (outFile) fs.writeFileSync(outFile, JSON.stringify(result, null, 1) + '\n');
  if (outFile) console.log(`AE fits -> ${outFile}`);
  console.log(table(Object.entries(result.multipliers).map(([k, v]) => [k, v.value, v.note ?? '']), ['calibration key', 'measured', 'note']));
  if (errors.length) console.log('probe errors:\n  ' + errors.join('\n  '));
  return result;
}

// ------------------------------------------------------------------------------------------------ self test

/** A synthetic image from a model function. */
function synth(width, height, fn) {
  return { width, height, lum: (i, j) => Math.round(fn(i, j)), alpha: () => 255 };
}

function selftest() {
  const fails = [];
  const check = (label, got, want, tol) => {
    const ok = Math.abs(got - want) <= tol;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}: ${round(got)} (want ${want} +- ${tol})`);
    if (!ok) fails.push(label);
  };
  for (const k of [1, 2]) {
    for (const s of [0.3, 1, 4, 12]) {
      const rect = [50, 40, 80, 80];
      const [x, y, w, h] = rect.map((v) => v * k);
      const img = synth(240 * k, 200 * k, (i, j) => 255 - 223 * box(x, x + w, i, s * k) * box(y, y + h, j, s * k));
      const r = fitBlur(img, k, { rect, guess: s });
      check(`blur ${k}x sigma ${s}`, r.sigma, s, 0.05 + s * 0.02);
    }
    for (const [s, sp] of [[2, 0], [6, 0], [4, 6]]) {
      const rect = [60, 40, 80, 80];
      const [x, y, w, h] = rect.map((v) => v * k);
      const o = 8 * k;
      const S = sp * k;
      const img = synth(260 * k, 220 * k, (i, j) => {
        if (i >= x && i < x + w && j >= y && j < y + h) return 32;
        return 255 * (1 - 0.5 * box(x - S, x + w + S, i, s * k) * box(y - S + o, y + h + S + o, j, s * k));
      });
      const r = fitShadow(img, k, { rect, offset: [0, 8], fixSpread: sp, guess: s });
      check(`shadow ${k}x sigma ${s} spread ${sp}`, r.sigma, s, 0.05 + s * 0.02);
      check(`shadow ${k}x A`, r.A, 0.5, 0.01);
      check(`shadow ${k}x oy`, r.oy, 8, 0.1);
    }
    {
      const rect = [40, 40, 80, 80];
      const [x, y, w, h] = rect.map((v) => v * k);
      const s = 4;
      const img = synth(160 * k, 160 * k, (i, j) => {
        if (!(i >= x && i < x + w && j >= y && j < y + h)) return 255;
        return 217 * (1 - 0.5 * (1 - box(x + 4 * k, x + w + 4 * k, i, s * k) * box(y + 4 * k, y + h + 4 * k, j, s * k)));
      });
      const r = fitInner(img, k, { rect, offset: [4, 4], fixSpread: 0, fill: 217, guess: s });
      check(`inner ${k}x sigma`, r.sigma, s, 0.1);
      check(`inner ${k}x ox`, r.ox, 4, 0.1);
    }
    {
      const stripes = [];
      for (let q = 0; q < 8; q++) stripes.push([220 + 80 * q, 260 + 80 * q]);
      const rect = [400, 60, 320, 70];
      const s = 6;
      const img = synth(900 * k, 200 * k, (i) => {
        let c = 0;
        for (const [a, b] of stripes) c += box(a * k, b * k, i, s * k);
        return 255 - 178.4 * c;
      });
      const r = fitBgBlur(img, k, { rect, stripes, guess: 5 });
      check(`bgblur ${k}x sigma`, r.sigma, s, 0.1);
    }
  }
  check('invert', invert([{ value: 2, sigma: 1 }, { value: 4, sigma: 2 }, { value: 8, sigma: 4 }], 3), 6, 1e-9);
  check('erf(1)', erf(1), 0.8427007929497149, 1e-12);
  console.log(fails.length ? `${fails.length} failure(s)` : 'selftest passed');
  return fails.length === 0;
}

// ------------------------------------------------------------------------------------------------ helpers, CLI

function round(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 10000) / 10000 : v;
  if (Array.isArray(v)) return v.map(round);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x)]));
  return v;
}

function table(rows, head) {
  const all = [head, ...rows].map((r) => r.map((c) => String(c)));
  const w = head.map((_, i) => Math.max(...all.map((r) => (r[i] ?? '').length)));
  return all.map((r, n) => r.map((c, i) => c.padEnd(w[i])).join('  ') + (n === 0 ? '\n' + w.map((x) => '-'.repeat(x)).join('  ') : '')).join('\n');
}

function parseOpts(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--(.+)$/.exec(argv[i]);
    if (m) o[m[1]] = argv[++i];
  }
  return o;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const [cmd, ...rest] = process.argv.slice(2);
  const opts = parseOpts(rest);
  if (cmd === 'figma') runFigma(opts);
  else if (cmd === 'ae') runAe(opts);
  else if (cmd === 'selftest') process.exit(selftest() ? 0 : 1);
  else {
    console.error('usage: node probes/ae-26.5-macos/fit-p13.mjs figma | ae [--results <dir>] | selftest');
    process.exit(2);
  }
}
