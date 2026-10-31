// The browser backend (section 8): lottie-web 5.13.0 inlined into a page driven by puppeteer-core in the
// installed Chrome or Edge. New headless, a temporary --user-data-dir (Chrome 136+ refuses the default one for
// remote debugging), deterministic font flags, setSubframe(false), document.fonts.ready, element screenshots
// with omitBackground. Faces are registered with the FontFace API under unique families before loadAnimation
// (assets.pageDocument). The launch is bounded at 5 s; a failure names the enterprise policies that block it.
// openBrowser keeps one Chrome for several documents (a page each), which is what the probes and the two-backend contract
// need; startBrowser is one document in a browser of its own. An exception inside lottie-web after the page has loaded
// leaves the frame blank with no other sign, so it is reported as RENDER_PAGE_ERROR.
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { item, RenderError } from '../errors.ts';
import { missingAssets, pageDocument, scriptJson, scriptSource, WIDEN_FILTERS } from '../assets.ts';
import { findBrowser, importOptional, resolveOptional } from '../optional.ts';
import { LOTTIE_WEB_VERSION, lottieWebSource } from '../vendor.ts';
import { checkFrames, outputSize, type BackendRun } from './canvaskit.ts';
import type { LottieDoc, RenderedFrame, RenderFont, ReportItem } from '../types.ts';

interface PptrElement {
  screenshot(opts: { type: 'png'; omitBackground: boolean }): Promise<Uint8Array>;
}
interface PptrPage {
  setViewport(v: { width: number; height: number; deviceScaleFactor: number }): Promise<void>;
  setContent(html: string, opts: { waitUntil: 'load'; timeout: number }): Promise<void>;
  waitForFunction(fn: string, opts: { timeout: number }): Promise<unknown>;
  evaluate<T>(fn: string): Promise<T>;
  $(sel: string): Promise<PptrElement | null>;
  on(event: 'pageerror', cb: (err: Error) => void): void;
  close(): Promise<void>;
}
interface PptrBrowser {
  newPage(): Promise<PptrPage>;
  close(): Promise<void>;
}
interface PptrModule {
  launch(opts: Record<string, unknown>): Promise<PptrBrowser>;
}

export const BROWSER_ARGS = [
  '--disable-gpu',
  '--font-render-hinting=none',
  '--disable-lcd-text',
  '--disable-font-subpixel-positioning',
  '--force-device-scale-factor=1',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--hide-scrollbars',
  '--mute-audio',
];

export const POLICY_HINT =
  'check the enterprise policies RemoteDebuggingAllowed, DeveloperToolsAvailability (Chrome) and HeadlessModeEnabled (Edge); chrome://policy lists them';

/** Executable: explicit path, AEB_CHROME, @puppeteer/browsers computeSystemExecutablePath (stable Chrome), then the known-path table. */
export async function browserExecutable(explicit?: string): Promise<string | null> {
  if (explicit) return findBrowser(explicit);
  if (process.env.AEB_CHROME) return findBrowser(process.env.AEB_CHROME);
  const browsers = await importOptional<{ computeSystemExecutablePath?: (o: { browser: string; channel: string }) => string; Browser?: { CHROME: string }; ChromeReleaseChannel?: { STABLE: string } }>('@puppeteer/browsers');
  if (browsers?.computeSystemExecutablePath) {
    try {
      const p = browsers.computeSystemExecutablePath({ browser: browsers.Browser?.CHROME ?? 'chrome', channel: browsers.ChromeReleaseChannel?.STABLE ?? 'stable' });
      const found = findBrowser(p);
      if (found) return found;
    } catch {
      // not at the documented location; fall through to the table
    }
  }
  return findBrowser();
}

/** The render page: transparent stage of the comp size, lottie-web inline, the document and faces as escaped JSON. */
export function renderPageHtml(doc: LottieDoc, fonts: { family: string; b64: string; label: string }[], lottieJs: string): string {
  const payload = scriptJson({ doc, fonts });
  return [
    '<!doctype html><html><head><meta charset="utf-8"><title>aeb render</title>',
    `<style>html,body{margin:0;padding:0;background:transparent;overflow:hidden}#stage{width:${doc.w}px;height:${doc.h}px;overflow:hidden;position:relative}</style>`,
    '</head><body><div id="stage"></div>',
    `<script>${scriptSource(lottieJs)}</script>`,
    `<script type="application/json" id="aeb-data">${payload}</script>`,
    `<script>${WIDEN_FILTERS}</script>`,
    '<script>',
    '(async function () {',
    "  var data = JSON.parse(document.getElementById('aeb-data').textContent);",
    '  window.__aebFontErrors = [];',
    '  for (var i = 0; i < data.fonts.length; i++) {',
    '    var f = data.fonts[i];',
    '    var bin = atob(f.b64); var bytes = new Uint8Array(bin.length);',
    '    for (var j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);',
    '    try { var face = new FontFace(f.family, bytes.buffer); await face.load(); document.fonts.add(face); } catch (e) { window.__aebFontErrors.push(f.label + ": " + e); }',
    '  }',
    '  await document.fonts.ready;',
    '  for (var k = 0; k < data.fonts.length; k++) if (!document.fonts.check(\'16px "\' + data.fonts[k].family + \'"\')) window.__aebFontErrors.push(data.fonts[k].label + ": document.fonts.check is false");',
    "  var anim = lottie.loadAnimation({ container: document.getElementById('stage'), renderer: 'svg', autoplay: false, loop: false, animationData: data.doc, rendererSettings: { preserveAspectRatio: 'xMidYMid meet' } });",
    '  anim.setSubframe(false);',
    "  if (!anim.isLoaded) await new Promise(function (r) { anim.addEventListener('DOMLoaded', r); });",
    "  aebWidenFilters(document.getElementById('stage'), data.doc.w, data.doc.h);",
    '  window.__aeb = anim; window.__aebReady = true;',
    '})().catch(function (e) { window.__aebError = String(e && e.stack || e); });',
    '</script></body></html>',
  ].join('\n');
}

export interface BrowserSession {
  /** Engine identification for the manifest. */
  readonly engine: string;
  /** Opens one document in a page of its own; the frames close that page when drained. */
  render(doc: LottieDoc, opts: { frames: number[]; scale: number; fonts: RenderFont[]; assets: Record<string, Uint8Array> }, report: ReportItem[]): Promise<{ width: number; height: number; frames: AsyncGenerator<RenderedFrame> }>;
  close(): Promise<void>;
}

/** Launches Chrome or Edge once (RENDER_BACKEND_FAILED when it cannot), for any number of documents. */
export async function openBrowser(opts: { browserPath?: string; launchTimeoutMs?: number } = {}): Promise<BrowserSession> {
  if (!resolveOptional('puppeteer-core')) throw new RenderError('RENDER_BACKEND_FAILED', 'puppeteer-core is not installed', { backend: 'browser' });
  const pptr = await importOptional<PptrModule & { default?: PptrModule }>('puppeteer-core');
  const launcher = pptr?.default?.launch ? pptr.default : pptr;
  if (!launcher?.launch) throw new RenderError('RENDER_BACKEND_FAILED', 'puppeteer-core could not be loaded', { backend: 'browser' });
  const exe = await browserExecutable(opts.browserPath);
  if (!exe) throw new RenderError('RENDER_BACKEND_FAILED', 'no Chrome or Edge executable found (set AEB_CHROME)', { backend: 'browser' });
  const userDataDir = mkdtempSync(path.join(os.tmpdir(), 'aeb-chrome-'));
  const timeout = opts.launchTimeoutMs ?? 5000;
  let browser: PptrBrowser;
  try {
    browser = await launcher.launch({ executablePath: exe, headless: true, pipe: true, userDataDir, args: BROWSER_ARGS, timeout, protocolTimeout: Math.max(60000, timeout) });
  } catch (err) {
    removeProfile(userDataDir);
    throw new RenderError('RENDER_BACKEND_FAILED', `the browser at ${exe} did not start within ${timeout} ms: ${err instanceof Error ? err.message : String(err)}; ${POLICY_HINT}`, { backend: 'browser', executable: exe });
  }
  const close = async (): Promise<void> => {
    await browser.close().catch(() => undefined);
    removeProfile(userDataDir);
  };
  const render: BrowserSession['render'] = async (doc, r, report) => {
    checkFrames(r.frames);
    const prepared = pageDocument(doc, r.fonts, r.assets);
    report.push(...prepared.plan.report, ...missingAssets(doc, r.assets));
    const { width, height } = outputSize(doc, r.scale);
    let page: PptrPage;
    const errors: string[] = [];
    try {
      page = await browser.newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      await page.setViewport({ width: Math.ceil(prepared.doc.w), height: Math.ceil(prepared.doc.h), deviceScaleFactor: r.scale });
      await page.setContent(renderPageHtml(prepared.doc, prepared.fonts, lottieWebSource()), { waitUntil: 'load', timeout: Math.max(30000, timeout) });
      await page.waitForFunction('window.__aebReady === true || typeof window.__aebError === "string"', { timeout: Math.max(30000, timeout) });
      const pageError = await page.evaluate<string | undefined>('window.__aebError');
      if (pageError) throw new Error(`lottie-web failed in the page: ${pageError}`);
      const fontErrors = await page.evaluate<string[]>('window.__aebFontErrors');
      if (fontErrors.length) throw new Error(`font registration failed in the page: ${fontErrors.join('; ')}`);
    } catch (err) {
      throw new RenderError('RENDER_BACKEND_FAILED', `the browser page did not load: ${err instanceof Error ? err.message : String(err)}`, { backend: 'browser' });
    }
    async function* frames(): AsyncGenerator<RenderedFrame> {
      try {
        const stage = await page.$('#stage');
        if (!stage) throw new RenderError('RENDER_BACKEND_FAILED', 'the render page has no #stage element', { backend: 'browser' });
        let seen = 0;
        for (const frame of r.frames) {
          await page.evaluate(`window.__aeb.goToAndStop(${JSON.stringify(frame)}, true)`);
          const shot = await stage.screenshot({ type: 'png', omitBackground: true });
          for (; seen < errors.length; seen++) report.push(item('warn', 'RENDER_PAGE_ERROR', 'render', `lottie-web threw on frame ${frame}, which may be blank: ${errors[seen] as string}`, { data: { frame } }));
          yield { frame, png: new Uint8Array(shot.buffer, shot.byteOffset, shot.byteLength) };
        }
      } finally {
        await page.close().catch(() => undefined);
      }
    }
    return { width, height, frames: frames() };
  };
  return { engine: `lottie-web ${LOTTIE_WEB_VERSION} svg (${path.basename(exe)})`, render, close };
}

export async function startBrowser(
  doc: LottieDoc,
  opts: { frames: number[]; scale: number; fonts: RenderFont[]; assets: Record<string, Uint8Array>; browserPath?: string; launchTimeoutMs?: number },
  report: ReportItem[],
): Promise<BackendRun> {
  checkFrames(opts.frames);
  const session = await openBrowser(opts);
  let run: Awaited<ReturnType<BrowserSession['render']>>;
  try {
    run = await session.render(doc, opts, report);
  } catch (err) {
    await session.close();
    throw err;
  }
  async function* frames(): AsyncGenerator<RenderedFrame> {
    try {
      yield* run.frames;
    } finally {
      await session.close();
    }
  }
  return { engine: session.engine, width: run.width, height: run.height, frames: frames() };
}

/**
 * Removes the throwaway Chrome profile. On Windows Chrome's helper processes hold files in it for a moment after
 * browser.close() resolves (EBUSY, EPERM), so the removal retries, and a profile that still cannot be removed is left in
 * the temp folder rather than failing a render that already succeeded.
 */
function removeProfile(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    // a leftover temp profile is harmless
  }
}
