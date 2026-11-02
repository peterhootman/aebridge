// The Figma REST client (section 5.1 path B, section 9.1): `aeb figma fetch`. One Tier 3 /meta (skipped when --version pins
// it), then one Tier 1 `nodes?ids=...&geometry=paths` per batch the cache does not hold (ids batched up to 100 per request or
// 6,000 URL characters, split into the fewest calls, each cached under its own id list so a partial batch survives a later
// failure), then, when IMAGE paints exist, one Tier 2 `files/:key/images` (cached 14 days) and the image bytes from the
// URLs it returns (no Figma budget, and no token sent to them). Every call is counted in the ledger before it is sent.
// 400 "Request too large" and 504 are not retried: the split plan is printed (BUDGET_SPLIT_REQUIRED). The token comes from
// FIGMA_TOKEN or ~/.aeb/token (mode 600), never an argument and never logged.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FetchOptions, FetchResult, ReportItem } from '../../ir/types.ts';
import { FigmaError, item } from '../errors.ts';
import { normalizeNodeIds, parseFigmaRef } from '../ids.ts';
import { extFor, sniffMime } from '../image-info.ts';
import { aebHome } from '../../shared/home.ts';
import { fetchCommand, planCommand } from '../../shared/shell.ts';
import { isSafeName, safeChild } from '../safe-path.ts';
import { defaultFetch, effectiveProxy, get, makeDispatcher, proxyValuesOf, redact, type FetchLike, type HttpContext } from './http.ts';
import { adoptLedger, loadLedger, month, parsePlanInfo, remainingTier1, restCap, restEntry, restKey, spend, updateLedger, type PlanInfo } from './ledger.ts';

export const API = 'https://api.figma.com';
export const IDS_PER_REQUEST = 100;
export const URL_CHARS = 6000;
export const IMAGE_MAP_DAYS = 14;

/** Injected for tests and for the CLI: the HTTP implementation, the home and working directories, the clock, the report. */
export interface RestDeps {
  fetchImpl?: FetchLike;
  home?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  report?: ReportItem[];
  maxRetryWaitMs?: number;
}

/** The token from FIGMA_TOKEN or ~/.aeb/token; a token file readable by others is reported (it should be mode 600). */
export function readToken(env: NodeJS.ProcessEnv, home: string, report: ReportItem[]): string | null {
  const fromEnv = env['FIGMA_TOKEN'];
  if (fromEnv && fromEnv.trim() !== '') return fromEnv.trim();
  const file = path.join(home, '.aeb', 'token');
  if (!existsSync(file)) return null;
  try {
    const mode = statSync(file).mode & 0o777;
    if (process.platform !== 'win32' && (mode & 0o077) !== 0) {
      report.push(item('warn', 'FIGMA_TOKEN', `${file} is readable by other users (mode ${mode.toString(8)}); chmod 600 it`, undefined, undefined, 'fetch'));
    }
    const t = readFileSync(file, 'utf8').trim();
    return t === '' ? null : t;
  } catch {
    return null;
  }
}

/** Batches of ids: at most `perRequest` ids and URL_CHARS characters of encoded ids per request. */
export function batchIds(ids: string[], perRequest = IDS_PER_REQUEST, urlChars = URL_CHARS): string[][] {
  const out: string[][] = [];
  let cur: string[] = [];
  let chars = 0;
  for (const id of ids) {
    const len = encodeURIComponent(id).length + 1;
    if (cur.length > 0 && (cur.length >= perRequest || chars + len > urlChars)) {
      out.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(id);
    chars += len;
  }
  if (cur.length) out.push(cur);
  return out;
}

/** The cache key of a nodes request: {sorted ids, geometry, depth} (section 9.1); the version is the directory. */
export function nodesCacheName(ids: string[], geometry = 'paths', depth: number | null = null): string {
  const key = JSON.stringify({ ids: [...ids].sort(), geometry, depth });
  return `nodes-${createHash('sha256').update(key).digest('hex').slice(0, 16)}.json`;
}

export function cacheDir(cwd: string, fileKey: string, version: string): string {
  // one plain folder name: '.' and '..' (and names ending in a dot or space, which Windows strips) would leave the
  // version folder, so they fall back to a hash of the version
  let v = version.replace(/[^A-Za-z0-9._-]+/g, '_');
  if (/^\.+$/.test(v) || /[. ]$/.test(v) || v === '') v = `v-${createHash('sha256').update(version).digest('hex').slice(0, 16)}`;
  return path.join(cwd, '.aeb', 'cache', 'figma', fileKey.replace(/[^A-Za-z0-9]+/g, '_'), v);
}

function json(body: string, what: string): Record<string, unknown> {
  try {
    return JSON.parse(body) as Record<string, unknown>;
  } catch {
    throw new FigmaError('FIGMA_HTTP_ERROR', `${what}: the response is not JSON`);
  }
}

function imageRefs(v: unknown, out: Set<string>): void {
  if (Array.isArray(v)) {
    for (const x of v) imageRefs(x, out);
    return;
  }
  if (!v || typeof v !== 'object') return;
  const o = v as Record<string, unknown>;
  if (o['type'] === 'IMAGE' && typeof o['imageRef'] === 'string') out.add(o['imageRef'] as string);
  for (const x of Object.values(o)) if (x && typeof x === 'object') imageRefs(x, out);
}

function planInfoOf(opts: FetchOptions, ledgerHeaders: { planTier?: string } | undefined): PlanInfo {
  if (opts.planInfo) {
    try {
      return parsePlanInfo(JSON.parse(readFileSync(opts.planInfo, 'utf8')));
    } catch {
      throw new FigmaError('INPUT_UNREADABLE', `--plan-info ${opts.planInfo} is not a readable JSON file`);
    }
  }
  if (opts.seat || opts.plan) {
    const info: PlanInfo = { source: 'flags' };
    if (opts.seat) info.seat = opts.seat;
    if (opts.plan) info.plan = opts.plan;
    return info;
  }
  if (ledgerHeaders?.planTier) {
    // a 429 header set names the tier the account sits in (persisted from an earlier run)
    return { ...parsePlanInfo({ plan: ledgerHeaders.planTier, seat: ledgerHeaders.planTier }), source: 'headers' };
  }
  return { source: 'default' };
}

export async function figmaFetch(optsIn: FetchOptions, deps: RestDeps = {}): Promise<FetchResult> {
  const env = deps.env ?? process.env;
  const home = deps.home ?? aebHome(env);
  const cwd = deps.cwd ?? process.cwd();
  const now = deps.now ?? (() => new Date());
  const report = deps.report ?? [];
  const ref = parseFigmaRef(optsIn.fileKey);
  const fileKey = ref.fileKey;
  const ids = normalizeNodeIds([...ref.nodeIds, ...optsIn.nodeIds]);
  if (ids.length === 0) throw new FigmaError('FIGMA_NODE_ID_INVALID', 'no node ids: pass --nodes 12:34,56:78 (or a URL with node-id)');
  const token = readToken(env, home, report);
  if (!token && !optsIn.dryRun) {
    throw new FigmaError('FIGMA_TOKEN', `no Figma token: set FIGMA_TOKEN or write it to ~/.aeb/token (mode 600); scopes file_content:read, file_metadata:read, current_user:read. Without a token use the MCP dump (${planCommand(fileKey, ids)}).`);
  }
  const http: HttpContext = {
    fetchImpl: deps.fetchImpl ?? (await defaultFetch()),
    token,
    sleep: deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
    maxRetryWaitMs: deps.maxRetryWaitMs ?? 60000,
  };
  const proxy = effectiveProxy(env);
  if (proxy.url) http.proxyUrl = proxy.url;
  http.proxyValues = proxyValuesOf(env);
  if (!deps.fetchImpl) {
    const dispatcher = await makeDispatcher(optsIn.caFile, env);
    if (dispatcher !== undefined) http.dispatcher = dispatcher;
  }
  const spent = { tier1: 0, tier2: 0, tier3: 0 };
  const ledger = loadLedger(home);

  // the user, once per token (Tier 3, cached in the ledger under the token's hash, never the token)
  const tokenKey = token ? createHash('sha256').update(token).digest('hex').slice(0, 16) : 'no-token';
  let userId = ledger.users[tokenKey]?.id ?? null;
  const info = planInfoOf(optsIn, userId ? ledger.headers[userId] : undefined);
  const { planKey, cap } = restCap(info);
  const m = month(now());
  const tier3 = (): void => {
    spent.tier3++;
    if (userId) spend(home, ledger, restKey(userId, planKey, m), 3);
  };
  if (!userId && token && !optsIn.dryRun) {
    const me = await get(http, `${API}/v1/me`, { tier: 3, beforeSend: () => spent.tier3++ });
    if (me.status !== 200) throw new FigmaError('FIGMA_TOKEN', `GET /v1/me answered ${me.status}: the token is invalid or expired (PATs last 90 days; Settings > Security)`);
    const body = json(me.body, '/v1/me');
    userId = String(body['id'] ?? body['handle'] ?? tokenKey);
    const record = { id: userId, ...(typeof body['handle'] === 'string' ? { handle: body['handle'] as string } : {}), at: now().toISOString() };
    adoptLedger(ledger, updateLedger(home, (l) => {
      l.users[tokenKey] = record;
    }));
  }
  const user = userId ?? 'unknown';
  const key = restKey(user, planKey, m);
  // the /v1/me call is counted as a delta on the ledger on disk (another session may have spent meanwhile)
  const tier3Delta = spent.tier3;
  adoptLedger(ledger, updateLedger(home, (l) => {
    const e = restEntry(l, key, planKey, cap);
    if (tier3Delta > 0) e.tier3 += tier3Delta;
  }));
  const entry = restEntry(ledger, key, planKey, cap);
  const onRateLimit = (h: { planTier?: string; rateLimitType?: string; upgradeLink?: string }): void => {
    adoptLedger(ledger, updateLedger(home, (l) => {
      l.headers[user] = { ...h, at: now().toISOString() };
    }));
    if (h.upgradeLink) report.push(item('info', 'RATE_LIMITED', `Figma's upgrade link: ${h.upgradeLink}`, undefined, h, 'fetch'));
  };

  // the version: pinned, else the Tier 3 /meta
  let version = optsIn.version;
  if (!version) {
    if (optsIn.dryRun && !token) {
      version = 'unknown';
    } else {
      const meta = await get(http, `${API}/v1/files/${encodeURIComponent(fileKey)}/meta`, { tier: 3, beforeSend: tier3, onRateLimit });
      if (meta.status === 404) throw new FigmaError('FIGMA_HTTP_ERROR', `file ${fileKey} was not found or the token cannot read it (404)`);
      if (meta.status !== 200) throw new FigmaError('FIGMA_HTTP_ERROR', `GET /meta answered ${meta.status}: ${meta.body.slice(0, 200)}`);
      const body = json(meta.body, '/meta');
      const file = (body['file'] ?? body) as Record<string, unknown>;
      version = String(file['version'] ?? body['version'] ?? `lm:${String(file['last_touched_at'] ?? file['lastModified'] ?? 'unknown')}`);
    }
  }
  const dir = cacheDir(cwd, fileKey, version);
  const batches = batchIds(ids, optsIn.idsPerRequest ?? IDS_PER_REQUEST);
  const missing = batches.filter((b) => !existsSync(path.join(dir, nodesCacheName(b))));
  const remaining = remainingTier1(entry);
  if (optsIn.dryRun) {
    const meta = optsIn.version ? '1 Tier 3 /meta (skipped: version pinned)' : token ? '1 Tier 3 /meta, already sent to read the version' : '1 Tier 3 /meta';
    report.push(item('info', 'FIGMA_DRY_RUN', `would spend ${missing.length} Tier 1 call(s) (${batches.length - missing.length} batch(es) cached), ${meta}, and 1 Tier 2 images call when IMAGE paints exist; ${remaining === 'unknown' ? 'no monthly cap known' : `${remaining} Tier 1 call(s) left this month`}`, undefined, { batches: batches.map((b) => b.length), missing: missing.length }, 'fetch'));
    if (optsIn.rasters) report.push(rastersDeferred(fileKey, ids));
    return { nodesPath: path.join(dir, nodesCacheName(ids)), version, spent, remaining };
  }
  if (missing.length > 0 && !optsIn.fetch) {
    throw new FigmaError('BUDGET_BLOCKED', `${missing.length} nodes request(s) are not cached for version ${version}; fetching spends Tier 1 budget, so pass --fetch (or run ${fetchCommand(fileKey, ids)})`);
  }
  // aeb import figma takes neither --plan-info nor --seat, so the way out is the fetch by name, which is one command from either caller
  const wayOut = `use the MCP dump (${planCommand(fileKey, ids)}), or if your seat allows more run ${fetchCommand(fileKey, ids)} --plan-info whoami.json`;
  if (remaining !== 'unknown' && missing.length > remaining) {
    throw new FigmaError('BUDGET_BLOCKED', `this fetch needs ${missing.length} Tier 1 call(s) and ${remaining} remain this month (cap ${entry.cap}); ${wayOut}`);
  }
  mkdirSync(dir, { recursive: true });
  const responses: Record<string, unknown>[] = [];
  for (const b of batches) {
    const file = path.join(dir, nodesCacheName(b));
    if (existsSync(file)) {
      responses.push(JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>);
      continue;
    }
    const q = new URLSearchParams({ ids: b.join(','), geometry: 'paths' });
    if (optsIn.version) q.set('version', optsIn.version);
    const res = await get(http, `${API}/v1/files/${encodeURIComponent(fileKey)}/nodes?${q.toString()}`, {
      tier: 1,
      beforeSend: () => {
        spend(home, ledger, key, 1, wayOut);
        spent.tier1++;
      },
      onRateLimit,
    });
    if (res.status === 400 && /too large/i.test(res.body)) splitRequired(b, 'Request too large');
    if (res.status === 504) splitRequired(b, '504 Gateway Timeout');
    if (res.status !== 200) throw new FigmaError('FIGMA_HTTP_ERROR', `GET nodes answered ${res.status}: ${redact(res.body.slice(0, 200), token)}`);
    const body = json(res.body, 'nodes');
    writeFileSync(file, JSON.stringify(body));
    responses.push(body);
  }
  // one nodes file for the whole request
  let nodesPath = path.join(dir, nodesCacheName(batches[0] as string[]));
  if (batches.length > 1) {
    const merged = { ...(responses[0] ?? {}), nodes: Object.assign({}, ...responses.map((r) => (r['nodes'] ?? {}) as Record<string, unknown>)) };
    nodesPath = path.join(dir, nodesCacheName(ids));
    writeFileSync(nodesPath, JSON.stringify(merged));
  }
  for (const r of responses) {
    for (const [id, v] of Object.entries((r['nodes'] ?? {}) as Record<string, unknown>)) if (v === null) report.push(item('warn', 'FIGMA_NODE_MISSING', `node ${id} came back null (missing, deleted or unrenderable)`, `fig:${id}`, undefined, 'fetch'));
  }
  // image fills: the Tier 2 map (14 days) and the bytes
  const refs = new Set<string>();
  for (const r of responses) imageRefs(r['nodes'], refs);
  const result: FetchResult = { nodesPath, version, spent, remaining: remainingTier1(ledger.rest[key] ?? entry) };
  if (refs.size > 0) {
    const imagesPath = path.join(dir, 'images.json');
    let map: Record<string, string> | null = null;
    if (existsSync(imagesPath)) {
      const cached = JSON.parse(readFileSync(imagesPath, 'utf8')) as { fetchedAt?: string; images?: Record<string, string> };
      const age = cached.fetchedAt ? now().getTime() - Date.parse(cached.fetchedAt) : Infinity;
      if (age < IMAGE_MAP_DAYS * 86400000 && cached.images) map = cached.images;
    }
    const imgDir = path.join(dir, 'img');
    mkdirSync(imgDir, { recursive: true });
    const have = new Set(readdirSync(imgDir).map((f) => f.replace(/\.[^.]+$/, '')));
    const need = [...refs].filter((r) => !have.has(r));
    if (need.length > 0 && map === null) {
      const res = await get(http, `${API}/v1/files/${encodeURIComponent(fileKey)}/images`, {
        tier: 2,
        beforeSend: () => {
          spend(home, ledger, key, 2);
          spent.tier2++;
        },
        onRateLimit,
      });
      if (res.status !== 200) throw new FigmaError('FIGMA_HTTP_ERROR', `GET images answered ${res.status}`);
      const body = json(res.body, 'images');
      map = (((body['meta'] as Record<string, unknown> | undefined)?.['images'] ?? body['images']) ?? {}) as Record<string, string>;
      writeFileSync(imagesPath, JSON.stringify({ fetchedAt: now().toISOString(), images: map }, null, 2));
    }
    for (const r of need) {
      if (!isSafeName(r)) {
        report.push(item('error', 'FIGMA_UNSAFE_NAME', `imageRef ${JSON.stringify(r)} in the REST response is not a plain hash; it is not downloaded`, undefined, { imageRef: r }, 'fetch'));
        continue;
      }
      const url = map?.[r];
      if (!url) {
        report.push(item('warn', 'ASSET_MISSING', `image ${r} has no download URL in the image-fill map`, undefined, { imageRef: r }, 'fetch'));
        continue;
      }
      const res = await get(http, url, { tier: 3, binary: true, auth: false });
      if (res.status !== 200 || !res.bytes) {
        report.push(item('warn', 'ASSET_MISSING', `image ${r} could not be downloaded (${res.status})`, undefined, { imageRef: r }, 'fetch'));
        continue;
      }
      writeFileSync(safeChild(imgDir, r, `.${extFor(sniffMime(res.bytes))}`), res.bytes);
    }
    result.imagesPath = imagesPath;
    result.imgDir = imgDir;
  }
  if (optsIn.rasters) report.push(rastersDeferred(fileKey, ids));
  result.remaining = remainingTier1(ledger.rest[key] ?? entry);
  return result;
}

function rastersDeferred(fileKey: string, ids: readonly string[]): ReportItem {
  return item('warn', 'FIGMA_RASTERS_DEFERRED', `--rasters is not built: nothing calls GET /v1/images, so this fetch changed nothing for it. A reference raster comes from an MCP dump planned with its ids: ${planCommand(fileKey, ids)} --raster-ids <ids>`, undefined, undefined, 'fetch');
}

function splitRequired(batch: string[], why: string): never {
  const plan = batch.map((id) => [id]);
  const message = `${why} for ${batch.length} id(s); not retried. Split into ${plan.length} request(s), each one Tier 1 call (ids from the MCP get_metadata outline or the cached response): ${plan.map((p) => p.join(',')).join(' | ')}`;
  throw new FigmaError('BUDGET_SPLIT_REQUIRED', message, [item('error', 'BUDGET_SPLIT_REQUIRED', message, undefined, { split: plan }, 'fetch')]);
}
