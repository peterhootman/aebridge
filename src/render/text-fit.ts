// Box text line counts as the preview's own engine (Skottie) breaks them (section 8: the preview shows what AE shows).
// The importer predicts Figma's line count and widens an AE box by up to 2 px when the resolved face is slightly wider than
// Figma's (TextPlacement.predicted.boxWidenPx); Skottie's shaper may still break a line the AE composer keeps whole. For
// every box text layer of a projected Lottie, the text alone is drawn by CanvasKit at a very large leading (so lines are
// separate ink bands) and the bands are counted. When Skottie breaks more lines than the IR predicts, the box is widened in
// 0.25 px steps up to 2 px until it does not; TEXT_REFLOW_RISK (info) names the widening, (warn) a box that still breaks.
// lottie-web breaks lines itself, from the chars[] advances alone: lottieWebLines is that loop (TextProperty.completeTextData),
// and the same widening keeps its lines too, so the browser backend's box text holds the predicted lines. Nothing is
// rendered for it, since the advances decide everything.
import { createRasterSurface, loadCanvasKit, renderAnimationFrame } from '../canvaskit/index.ts';
import { canvasKitAssets } from './backends/canvaskit.ts';
import { item } from './errors.ts';
import type { LottieDoc, RenderFont, ReportItem } from './types.ts';

type Rec = Record<string, unknown>;
const isRec = (x: unknown): x is Rec => typeof x === 'object' && x !== null && !Array.isArray(x);

export const TEXT_FIT_STEP = 0.25;
export const TEXT_FIT_MAX = 2;

/** Every box text document of the animation: the layer, its IR id and the text document objects carrying `sz`. */
function boxTexts(doc: LottieDoc): { layer: Rec; ln: string; docs: Rec[] }[] {
  const out: { layer: Rec; ln: string; docs: Rec[] }[] = [];
  const lists: unknown[][] = [];
  const d = doc as unknown as Rec;
  if (Array.isArray(d['layers'])) lists.push(d['layers'] as unknown[]);
  for (const a of Array.isArray(d['assets']) ? (d['assets'] as unknown[]) : []) if (isRec(a) && Array.isArray(a['layers'])) lists.push(a['layers'] as unknown[]);
  for (const list of lists) {
    for (const l of list) {
      if (!isRec(l) || l['ty'] !== 5 || typeof l['ln'] !== 'string' || !isRec(l['t'])) continue;
      const td = (l['t'] as Rec)['d'];
      const keys = isRec(td) && Array.isArray(td['k']) ? (td['k'] as unknown[]) : [];
      const docs = keys.map((k) => (isRec(k) && isRec(k['s']) ? (k['s'] as Rec) : null)).filter((s): s is Rec => s !== null && Array.isArray(s['sz']));
      if (docs.length) out.push({ layer: l, ln: l['ln'] as string, docs });
    }
  }
  return out;
}

/** The vertical centre of every separate ink band (rows with alpha, gaps up to 2 px joined) in an RGBA buffer. */
function inkBands(px: Uint8Array, w: number, h: number): number[] {
  const centres: number[] = [];
  let top = -1;
  let bottom = -1;
  for (let y = 0; y < h; y++) {
    let ink = false;
    for (let x = 0; x < w; x++) {
      if ((px[(y * w + x) * 4 + 3] as number) > 8) {
        ink = true;
        break;
      }
    }
    if (!ink) continue;
    if (top >= 0 && y - bottom > 3) {
      centres.push((top + bottom) / 2);
      top = -1;
    }
    if (top < 0) top = y;
    bottom = y;
  }
  if (top >= 0) centres.push((top + bottom) / 2);
  return centres;
}

/**
 * The composed line count of a probe drawn at leading `lh`: lines sit `lh` apart, so the first and last ink bands give
 * the lines between them, a blank line (an empty paragraph, which draws no ink) included, and a glyph whose parts are
 * separate bands (an accent above a capital) is not counted twice. Leading and trailing blank paragraphs draw nothing,
 * so they are counted from the text. A text with no ink at all counts its paragraphs.
 */
export function composedLines(centres: readonly number[], lh: number, text: string): number {
  const paragraphs = text.split(/\r\n|\r|\n|\u0003/);
  const blank = (p: string): boolean => p.trim() === '';
  if (centres.length === 0) return paragraphs.length;
  let lead = 0;
  while (lead < paragraphs.length && blank(paragraphs[lead] as string)) lead++;
  let trail = 0;
  while (trail < paragraphs.length - lead && blank(paragraphs[paragraphs.length - 1 - trail] as string)) trail++;
  const span = Math.round(((centres[centres.length - 1] as number) - (centres[0] as number)) / lh) + 1;
  return lead + span + trail;
}

/**
 * The lines lottie-web composes for a box text at `width`: the break loop of TextProperty.completeTextData, chars[] advances
 * at the document's size plus tracking, a line ends at the last space (or mid-word when it has none). null when a character
 * has no chars[] entry, since the page then measures with canvas text.
 */
export function lottieWebLines(doc: LottieDoc, s: Rec, width: number): number | null {
  const f = doc.fonts?.list?.find((x) => x.fName === s['f']);
  if (!f) return null;
  const advance = new Map<string, number>();
  for (const c of (doc.chars ?? []) as { ch?: string; fFamily?: string; style?: string; w?: number }[]) {
    if (c.fFamily === f.fFamily && c.style === f.fStyle && typeof c.ch === 'string' && typeof c.w === 'number') advance.set(c.ch, c.w);
  }
  const size = typeof s['s'] === 'number' ? s['s'] : 12;
  const tracking = ((typeof s['tr'] === 'number' ? s['tr'] : 0) / 1000) * size;
  const text = Array.from(typeof s['t'] === 'string' ? s['t'] : ''); // no `ca`: lottie-web reads none, and the projection has applied it
  let lines = 1;
  let lineWidth = 0;
  let lastSpace = -1;
  let len = text.length;
  for (let i = 0; i < len; i++) {
    const ch = text[i] as string;
    const code = ch.codePointAt(0);
    let newline = false;
    if (ch === ' ') lastSpace = i;
    else if (code === 13 || code === 3) {
      lineWidth = 0;
      newline = true;
      lines++;
    }
    const w = advance.get(ch);
    if (w === undefined && !newline) return null;
    const cLength = newline ? 0 : ((w as number) * size) / 100;
    if (lineWidth + cLength > width && ch !== ' ') {
      if (lastSpace === -1) len++;
      else i = lastSpace;
      lines++;
      text.splice(i, lastSpace === i ? 1 : 0, '\r');
      lastSpace = -1;
      lineWidth = 0;
    } else {
      lineWidth += cLength + tracking;
    }
  }
  return lines;
}

/**
 * Widens each box text's `sz[0]` (in place) until Skottie and lottie-web break no more lines than `predicted` says (keyed by
 * the IR layer id), up to TEXT_FIT_MAX px. Returns the report items. Layers without a prediction are left alone.
 */
export async function fitBoxText(doc: LottieDoc, predicted: ReadonlyMap<string, number>, fonts: RenderFont[], assets: Record<string, Uint8Array>, stage = 'render'): Promise<ReportItem[]> {
  const out: ReportItem[] = [];
  const boxes = boxTexts(doc).filter((b) => predicted.has(b.ln));
  if (boxes.length === 0) return out;
  const ck = await loadCanvasKit();
  const map = canvasKitAssets(doc, fonts, assets, []);
  const base = doc as unknown as Rec;
  for (const b of boxes) {
    const want = predicted.get(b.ln) as number;
    for (const s of b.docs) {
      const sz = s['sz'] as number[];
      const size = typeof s['s'] === 'number' ? (s['s'] as number) : 12;
      const lh = Math.max(4 * size, 8);
      const count = (width: number): number => {
        const probe = JSON.parse(JSON.stringify(b.layer)) as Rec;
        delete probe['parent'];
        delete probe['tt'];
        delete probe['tp'];
        delete probe['td'];
        delete probe['ef'];
        delete probe['sy'];
        delete probe['masksProperties'];
        probe['ip'] = 0;
        probe['op'] = 1;
        probe['st'] = 0;
        probe['ind'] = 1;
        probe['ks'] = { a: { a: 0, k: [0, 0] }, p: { a: 0, k: [8, 8] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } };
        const ps = { ...s, sz: [width, lh * 12], ps: [0, 0], lh, fc: [0, 0, 0] };
        delete (ps as Rec)['sc'];
        probe['t'] = { ...(probe['t'] as Rec), d: { k: [{ s: ps, t: 0 }] }, a: [] };
        const w = Math.ceil(width) + 24;
        const h = Math.ceil(lh * 12) + 16;
        const anim = ck.MakeManagedAnimation(JSON.stringify({ v: base['v'] ?? '5.7.0', fr: 30, ip: 0, op: 1, w, h, ddd: 0, assets: [], fonts: base['fonts'], chars: base['chars'], layers: [probe] }), map);
        if (!anim) return -1;
        const surface = createRasterSurface(ck, w, h);
        try {
          renderAnimationFrame(ck, surface, anim, 0);
          return composedLines(inkBands(surface.pixelsView(), surface.width, surface.height), lh, typeof s['t'] === 'string' ? (s['t'] as string) : '');
        } finally {
          surface.dispose();
          anim.delete();
        }
      };
      const w0 = sz[0] as number;
      const web = (width: number): number => lottieWebLines(doc, s, width) ?? 0;
      const measured = count(w0);
      if (measured < 0) continue;
      const lines = Math.max(measured, web(w0));
      // no width helps a shaper that keeps the text whole: the other engines break it, so this is one backend's picture, and it is said
      if (measured < want) out.push(item('info', 'TEXT_REFLOW_RISK', stage, `text "${typeof b.layer['nm'] === 'string' ? b.layer['nm'] : b.ln}": CanvasKit keeps ${measured} line(s) in the ${sz[0]} px box where the import predicts ${want}, so on --backend canvaskit it runs past its box; skottie-native and the browser break it`, { at: b.ln, data: { layer: b.ln, lines: measured, predicted: want, engine: 'canvaskit' } }));
      if (lines <= want) continue;
      let fit: number | null = null;
      for (let add = TEXT_FIT_STEP; add <= TEXT_FIT_MAX + 1e-9; add += TEXT_FIT_STEP) {
        if (Math.max(count(w0 + add), web(w0 + add)) <= want) {
          fit = add;
          break;
        }
      }
      const name = typeof b.layer['nm'] === 'string' ? b.layer['nm'] : b.ln;
      if (fit !== null) {
        sz[0] = Math.round((w0 + fit) * 1000) / 1000;
        // keep the box centred where the projection put it: ps[0] = -sz[0] / 2 moves by half the widening on each side;
        // the justification decides which edge stays, as in AE, so only centre-justified text keeps its centre
        const j = typeof s['j'] === 'number' ? (s['j'] as number) : 0;
        if (Array.isArray(s['ps'])) {
          const p = s['ps'] as number[];
          if (j === 1) p[0] = (p[0] as number) - fit; // right: the right edge stays
          else if (j === 2) p[0] = (p[0] as number) - fit / 2; // centre
        }
        out.push(item('info', 'TEXT_REFLOW_RISK', stage, `text "${name}": ${measured > want ? 'Skottie' : 'lottie-web'} broke ${lines} lines in the ${w0} px box where the import predicts ${want}; the preview box is ${fit} px wider so the preview keeps the predicted lines (After Effects composes its own)`, { at: b.ln, data: { preview: true, lines, predicted: want, widened: fit } }));
      } else {
        out.push(item('warn', 'TEXT_REFLOW_RISK', stage, `text "${name}": ${measured > want ? 'Skottie' : 'lottie-web'} breaks ${lines} lines where the import predicts ${want}, even ${TEXT_FIT_MAX} px wider; the preview's line breaks differ from After Effects'`, { at: b.ln, data: { preview: true, lines, predicted: want } }));
      }
    }
  }
  return out;
}
