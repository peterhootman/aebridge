// Shared helpers for the ir tests: the Phase 0 fixture and typed access to its layers.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { AeirProject, ShapeLayer, TextLayer } from './types.ts';

export const PHASE0_PATH = fileURLToPath(new URL('../../test/fixtures/ir/phase0.aeir.json', import.meta.url));

export function loadPhase0(): AeirProject {
  return JSON.parse(readFileSync(PHASE0_PATH, 'utf8')) as AeirProject;
}

export function textLayer(doc: AeirProject): TextLayer {
  const layer = doc.comps[0]!.layers[0];
  if (layer === undefined || layer.kind !== 'text') throw new Error('fixture: layers[0] is not the text layer');
  return layer;
}

export function cardLayer(doc: AeirProject): ShapeLayer {
  const layer = doc.comps[0]!.layers[1];
  if (layer === undefined || layer.kind !== 'shape') throw new Error('fixture: layers[1] is not the card layer');
  return layer;
}

export function bgLayer(doc: AeirProject): ShapeLayer {
  const layer = doc.comps[0]!.layers[2];
  if (layer === undefined || layer.kind !== 'shape') throw new Error('fixture: layers[2] is not the BG layer');
  return layer;
}
