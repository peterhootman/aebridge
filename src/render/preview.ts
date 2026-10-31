// preview.html (section 8, research preview-render): one self-contained file with lottie-web 5.13.0 inlined, the
// document as escaped JSON, every face registered through the FontFace API under a unique family before
// loadAnimation (a loud banner when document.fonts.check() is false), a frame scrubber, play and pause, loop, and
// a layer list whose checkboxes hide layers (CSS visibility on the layer's SVG group, re-applied after each drawn
// frame because lottie-web owns `display`). Images are embedded as data URLs (e: 1). Nothing is fetched, so the
// same file works from `aeb preview --serve`, from disk and as a Claude Artifact.
import { pageDocument, scriptJson, scriptSource, WIDEN_FILTERS } from './assets.ts';
import { parseLottie, walkLayers } from './lottie-scan.ts';
import { fpsLabel } from './sheet.ts';
import { lottieWebSource } from './vendor.ts';
import type { LottieDoc, PreviewOptions } from './types.ts';

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const LAYER_TYPES: Record<number, string> = { 0: 'precomp', 1: 'solid', 2: 'image', 3: 'null', 4: 'shape', 5: 'text', 6: 'audio', 13: 'camera', 15: 'data' };

/** The layer tree the page lists: name, type and index path, in stacking order (top first). */
export function layerTree(doc: LottieDoc): { name: string; type: string; path: number[]; depth: number }[] {
  const out: { name: string; type: string; path: number[]; depth: number }[] = [];
  walkLayers(doc, (v) => out.push({ name: v.layer.nm ?? `layer ${v.path.join('.')}`, type: LAYER_TYPES[v.layer.ty] ?? `ty ${v.layer.ty}`, path: v.path, depth: v.depth }));
  return out;
}

const STYLE = `
:root{color-scheme:light dark;--bg:#f4f4f5;--fg:#18181b;--muted:#71717a;--panel:#ffffff;--line:#e4e4e7;--accent:#2563eb}
@media (prefers-color-scheme:dark){:root{--bg:#18181b;--fg:#f4f4f5;--muted:#a1a1aa;--panel:#27272a;--line:#3f3f46;--accent:#60a5fa}}
*{box-sizing:border-box}html,body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif}
header{padding:12px 16px;border-bottom:1px solid var(--line);display:flex;gap:12px;align-items:baseline;flex-wrap:wrap}
header h1{font-size:16px;margin:0}header .meta{color:var(--muted);font-size:12px}
main{display:flex;gap:16px;padding:16px;flex-wrap:wrap;align-items:flex-start}
#left{flex:1 1 480px;min-width:0}
#stageWrap{background-color:#fff;background-image:linear-gradient(45deg,#e6e6e6 25%,transparent 25%),linear-gradient(-45deg,#e6e6e6 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#e6e6e6 75%),linear-gradient(-45deg,transparent 75%,#e6e6e6 75%);background-size:16px 16px;background-position:0 0,0 8px,8px -8px,-8px 0;border:1px solid var(--line);max-width:100%}
#stage{width:100%;height:100%}
#controls{display:flex;gap:8px;align-items:center;margin-top:10px;flex-wrap:wrap}
#controls input[type=range]{flex:1 1 200px}
button{font:inherit;padding:4px 12px;border:1px solid var(--line);border-radius:6px;background:var(--panel);color:var(--fg);cursor:pointer}
#frame{font-variant-numeric:tabular-nums;min-width:120px;color:var(--muted)}
aside{flex:0 1 300px;min-width:220px;background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:10px;max-height:80vh;overflow:auto}
aside h2{font-size:13px;margin:0 0 6px;color:var(--muted);font-weight:600}
aside ul{list-style:none;margin:0;padding:0}aside li{padding:2px 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
aside label{cursor:pointer}aside .type{color:var(--muted);font-size:11px;margin-left:4px}
#fontError{display:none;background:#b91c1c;color:#fff;padding:10px 16px;font-weight:600}
`;

const SCRIPT = `
(async function () {
  var data = JSON.parse(document.getElementById('aeb-data').textContent);
  var errors = [];
  for (var i = 0; i < data.fonts.length; i++) {
    var f = data.fonts[i];
    try {
      var bin = atob(f.b64); var bytes = new Uint8Array(bin.length);
      for (var j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);
      var face = new FontFace(f.family, bytes.buffer);
      await face.load();
      document.fonts.add(face);
    } catch (e) { errors.push(f.label + ' (' + e + ')'); }
  }
  await document.fonts.ready;
  for (var k = 0; k < data.fonts.length; k++) {
    if (!document.fonts.check('16px "' + data.fonts[k].family + '"')) errors.push(data.fonts[k].label + ': document.fonts.check() is false');
  }
  if (data.missingFaces.length) errors.push('no font supplied for ' + data.missingFaces.join(', ') + ' (the browser substitutes silently)');
  if (errors.length) {
    var banner = document.getElementById('fontError');
    banner.textContent = 'Font registration failed: ' + errors.join('; ');
    banner.style.display = 'block';
    console.error('aeb preview: ' + banner.textContent);
    document.body.setAttribute('data-font-error', 'true');
  }
  var doc = data.doc;
  var wrap = document.getElementById('stageWrap');
  wrap.style.width = doc.w + 'px';
  wrap.style.aspectRatio = doc.w + ' / ' + doc.h;
  var anim = lottie.loadAnimation({ container: document.getElementById('stage'), renderer: 'svg', autoplay: false, loop: data.loop, animationData: doc, rendererSettings: { preserveAspectRatio: 'xMidYMid meet' } });
  window.aebAnimation = anim;
  var scrub = document.getElementById('scrub');
  var label = document.getElementById('frame');
  var play = document.getElementById('play');
  var loop = document.getElementById('loop');
  var total = Math.max(1, Math.round(doc.op - doc.ip));
  scrub.max = String(total - 1);
  loop.checked = !!data.loop;
  var hidden = {};
  function elementAt(path) {
    var el = anim.renderer && anim.renderer.elements ? anim.renderer.elements[path[0]] : null;
    for (var p = 1; el && p < path.length; p++) el = el.elements ? el.elements[path[p]] : null;
    return el;
  }
  function applyHidden() {
    for (var key in hidden) {
      var el = elementAt(key.split('.').map(Number));
      var node = el && (el.baseElement || el.layerElement);
      if (node && node.style) node.style.visibility = hidden[key] ? 'hidden' : '';
    }
  }
  // between two frames while playing (lottie-web subframes), and at most the last frame: currentFrame runs up to op
  function show() {
    var f = Math.min(total - 1, Math.floor(anim.currentFrame));
    scrub.value = String(f);
    label.textContent = 'frame ' + f + ' / ' + (total - 1) + '  ' + (f / doc.fr).toFixed(2) + ' s';
  }
  anim.addEventListener('drawnFrame', applyHidden);
  anim.addEventListener('enterFrame', show);
  anim.addEventListener('complete', function () { play.textContent = 'Play'; show(); });
  scrub.addEventListener('input', function () { anim.goToAndStop(Number(scrub.value), true); play.textContent = 'Play'; applyHidden(); show(); });
  play.addEventListener('click', function () {
    if (!anim.isPaused) { anim.pause(); play.textContent = 'Play'; return; }
    // a finished animation that does not loop would complete again at once: start over
    if (!anim.loop && anim.currentFrame >= total - 1) anim.goToAndPlay(0, true); else anim.play();
    play.textContent = 'Pause';
  });
  loop.addEventListener('change', function () { anim.loop = loop.checked; });
  var list = document.getElementById('layers');
  data.layers.forEach(function (l) {
    var li = document.createElement('li');
    li.style.paddingLeft = (l.depth * 14) + 'px';
    var lab = document.createElement('label');
    var box = document.createElement('input');
    box.type = 'checkbox'; box.checked = true;
    box.addEventListener('change', function () { hidden[l.path.join('.')] = !box.checked; applyHidden(); });
    lab.appendChild(box);
    lab.appendChild(document.createTextNode(' ' + l.name));
    var t = document.createElement('span'); t.className = 'type'; t.textContent = l.type;
    lab.appendChild(t);
    li.appendChild(lab);
    list.appendChild(li);
  });
  function ready() {
    aebWidenFilters(document.getElementById('stage'), doc.w, doc.h);
    anim.goToAndStop(0, true);
    show();
    if (data.autoplay) { anim.play(); play.textContent = 'Pause'; }
    document.body.setAttribute('data-ready', 'true');
  }
  if (anim.isLoaded) ready(); else anim.addEventListener('DOMLoaded', ready);
})().catch(function (e) {
  var banner = document.getElementById('fontError');
  banner.textContent = 'Preview failed: ' + e;
  banner.style.display = 'block';
  console.error(e);
});
`;

/** Builds the self-contained preview page. */
export function previewHtml(lottie: LottieDoc | string | Uint8Array, opts: PreviewOptions = {}): string {
  const doc = parseLottie(lottie);
  const prepared = pageDocument(doc, opts.fonts ?? [], opts.assets ?? {}, 'preview');
  const missingFaces = prepared.plan.faces.filter((f) => f.match === 'none').map((f) => f.face.fName);
  const title = opts.title ?? doc.nm ?? 'aeb preview';
  const payload = scriptJson({
    doc: prepared.doc,
    fonts: prepared.fonts,
    missingFaces,
    layers: layerTree(doc),
    autoplay: opts.autoplay ?? false,
    loop: opts.loop ?? true,
  });
  const lottieJs = scriptSource(opts.lottieJs ?? lottieWebSource());
  const bg = opts.background && /^#[0-9a-f]{3,8}$/i.test(opts.background) ? `#stageWrap{background:${opts.background}}` : '';
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>${STYLE}${bg}</style>`,
    '</head>',
    '<body>',
    '<div id="fontError" role="alert"></div>',
    `<header><h1>${escapeHtml(title)}</h1><span class="meta">${doc.w}x${doc.h}, ${fpsLabel(doc.fr)} fps, ${Math.round(doc.op - doc.ip)} frames, lottie-web svg</span></header>`,
    '<main><div id="left"><div id="stageWrap"><div id="stage"></div></div>',
    '<div id="controls"><button id="play" type="button">Play</button><input id="scrub" type="range" min="0" max="0" step="1" value="0" aria-label="frame"><span id="frame">frame 0</span><label><input id="loop" type="checkbox"> loop</label></div></div>',
    '<aside><h2>Layers</h2><ul id="layers"></ul></aside></main>',
    `<script>${lottieJs}</script>`,
    `<script type="application/json" id="aeb-data">${payload}</script>`,
    `<script>${WIDEN_FILTERS}\n${SCRIPT}</script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
