// The svg op (section 9.2, the --fallback svg safety net): one SVG_STRING export per node id the importer cannot build from
// the dump (an unknown node type), with the options the spec names: svgIdAttribute true (layer names survive as ids),
// svgOutlineText false (text stays text), svgSimplifyStroke false (strokes keep their alignment). Read-only: exportAsync
// draws the node, it changes nothing. A string longer than maxChars comes back { omitted: 'size' } so the reply stays under
// the use_figma cap.

import { message, platformError } from './errors.ts';
import { EXTRACTOR, type Ctx, type FNode, type Rec } from './types.ts';
import { ensurePage, getNode } from './walk.ts';

export async function svgOp(ctx: Ctx): Promise<Rec> {
  const a = ctx.args;
  const svgs: Rec[] = [];
  const out: Rec = { aebDump: 1, extractor: EXTRACTOR, fileKey: a.fileKey, planHash: a.planHash, warnings: ctx.warnings, op: 'svg', ids: a.ids, svgs };
  for (const id of a.ids) {
    const n: FNode = await getNode(id);
    if (!n) {
      svgs.push({ id, omitted: 'missing' });
      continue;
    }
    try {
      await ensurePage(n);
      const text = await n.exportAsync({ format: 'SVG_STRING', svgIdAttribute: true, svgOutlineText: false, svgSimplifyStroke: false });
      if (typeof text !== 'string') svgs.push({ id, omitted: 'error', error: 'exportAsync returned no string' });
      else if (text.length > a.maxChars) svgs.push({ id, omitted: 'size', chars: text.length });
      else svgs.push({ id, svg: text });
    } catch (e) {
      platformError(ctx, id, 'exportAsync', e);
      svgs.push({ id, omitted: 'error', error: message(e) });
    }
  }
  return out;
}
