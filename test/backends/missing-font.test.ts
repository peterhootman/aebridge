// Section 8 preview contract, test/backends/missing-font: a document whose font exists nowhere must still draw ink inside
// every text layer's bounds, report FONT_SUBSTITUTED, and count the layer in the contact sheet's fallback header. Runs on
// CanvasKit always and on the browser backend when puppeteer and a Chrome are installed (skipped otherwise).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { FIXTURE, run, tempDir } from '../../src/cli/test-util.ts';
import type { AeirProject } from '../../src/ir/types.ts';
import * as render from '../../src/render/index.ts';
import { bounds } from '../../src/shared/index.ts';

async function missingFontCase(backend: 'canvaskit' | 'browser'): Promise<{ code: number; report: string; manifest: string; sheet: string; textLayers: number; ink: number; skipped?: string }> {
  const dir = tempDir('aeb-missing-font-');
  const doc = JSON.parse(readFileSync(FIXTURE, 'utf8')) as AeirProject;
  for (const f of doc.fonts) {
    f.family = 'No Such Font Pro';
    f.postScriptName = 'NoSuchFontPro-Regular';
    delete (f as { resolved?: unknown }).resolved;
  }
  writeFileSync(path.join(dir, 'mf.aeir.json'), JSON.stringify(doc));
  const r = await run(['render', 'mf.aeir.json', '-o', 'r', '--frames', '0', '--sheet', '--backend', backend], dir);
  const report = readFileSync(path.join(dir, 'r', 'report.json'), 'utf8');
  const manifest = readFileSync(path.join(dir, 'r', 'manifest.json'), 'utf8');
  const textLayers = doc.comps.flatMap((c) => c.layers).filter((l) => l.kind === 'text').length;
  if (backend === 'browser' && /BACKEND_FALLBACK/.test(report)) return { code: r.code, report, manifest, sheet: '', textLayers, ink: 0, skipped: 'no browser backend on this machine' };
  const png = render.decodePng(new Uint8Array(readFileSync(path.join(dir, 'r', 'frames', 'frame-0000.png'))));
  const text = doc.comps[0]!.layers.find((l) => l.kind === 'text')!;
  const rect = bounds(doc, doc.comps[0]!.id, text.id, { space: 'comp' });
  // ink = pixels inside the text bounds that differ clearly from the most common colour there (the card behind the text)
  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(png.width, Math.ceil(rect.x + rect.width));
  const y1 = Math.min(png.height, Math.ceil(rect.y + rect.height));
  const counts = new Map<number, number>();
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const o = (y * png.width + x) * 4;
    const key = ((png.data[o] as number) << 16) | ((png.data[o + 1] as number) << 8) | (png.data[o + 2] as number);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const modeKey = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
  const mode = [(modeKey >> 16) & 255, (modeKey >> 8) & 255, modeKey & 255];
  let ink = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const o = (y * png.width + x) * 4;
    const d = Math.abs((png.data[o] as number) - (mode[0] as number)) + Math.abs((png.data[o + 1] as number) - (mode[1] as number)) + Math.abs((png.data[o + 2] as number) - (mode[2] as number));
    if (d > 30) ink++;
  }
  // the header line the contact sheet printed (the CLI records it in the manifest beside contact.png)
  const sheet = (JSON.parse(manifest) as { sheet?: { header?: string } }).sheet?.header ?? '';
  return { code: r.code, report, manifest, sheet, textLayers, ink };
}

function assertContract(res: Awaited<ReturnType<typeof missingFontCase>>): void {
  assert.equal(res.code, 0, `render exit ${res.code}`);
  assert.match(res.report, /FONT_SUBSTITUTED/);
  assert.match(res.manifest, /FONT_SUBSTITUTED/, 'the render manifest records the substitution (section 8)');
  assert.equal(res.sheet, `${res.textLayers} text layer${res.textLayers === 1 ? '' : 's'} in fallback font`, 'the sheet header counts every text layer');
  assert.ok(res.ink > 20, `${res.ink} ink pixels`);
}

test('missing font on CanvasKit: ink inside the text bounds, FONT_SUBSTITUTED in the report and the manifest, the sheet header counts it', async () => {
  assertContract(await missingFontCase('canvaskit'));
});

// The browser case fails CI when lottie-web draws nothing (section 8); it is skipped only where no browser exists. It drew
// nothing until fix round 2: pageDocument renamed the face's fFamily to the registered page font but left chars[] under
// the old family, so every glyph lookup missed (src/render/assets.ts now moves the chars with their face).
test('missing font on the browser backend (when available)', async (t) => {
  const res = await missingFontCase('browser');
  if (res.skipped) {
    t.skip(res.skipped);
    return;
  }
  assertContract(res);
});
