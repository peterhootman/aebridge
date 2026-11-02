// HTTP for the REST client (sections 9.1 and 9.3): the bundled undici EnvHttpProxyAgent (HTTPS_PROXY, NO_PROXY), extra CAs
// from NODE_EXTRA_CA_CERTS and --ca-file, Retry-After for 429s, and the proxy authentication classification: a 407 whose
// Proxy-Authenticate names NTLM or Negotiate is PROXY_AUTH_UNSUPPORTED (undici has no NTLM), any other 407 is
// PROXY_AUTH_REQUIRED with the basic-credentials form. The token travels only in the X-Figma-Token header and never appears
// in a message: every error text goes through redact().
import { readFileSync } from 'node:fs';
import nodeHttp from 'node:http';
import nodeHttps from 'node:https';
import tls from 'node:tls';
import { PLAN_COMMAND } from '../../shared/shell.ts';
import { FigmaError, item } from '../errors.ts';

export type FetchLike = (url: string, init: { method?: string; headers?: Record<string, string>; dispatcher?: unknown; signal?: AbortSignal; redirect?: 'follow' | 'manual' | 'error' }) => Promise<{
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

export interface HttpContext {
  fetchImpl: FetchLike;
  dispatcher?: unknown;
  token: string | null;
  sleep: (ms: number) => Promise<void>;
  maxRetryWaitMs: number;
  /** The proxy that applies to api.figma.com (normalized, credentials included), for the 407 and TLS diagnosis. */
  proxyUrl?: string;
  /** Raw proxy values (HTTPS_PROXY, HTTP_PROXY) whose credentials every error text is scrubbed of. */
  proxyValues?: string[];
}

/**
 * A proxy URL with its credentials replaced, for messages: everything between the scheme's '://' (or the start) and the
 * LAST '@' is credentials, so a password holding '/', '@', '#', '?' or ':' never leaks in part.
 */
export function redactProxy(u: string): string {
  const at = u.lastIndexOf('@');
  if (at < 0) return u;
  const s = u.indexOf('://');
  return (s >= 0 && s < at ? u.slice(0, s + 3) : '') + '<credentials>' + u.slice(at);
}

/** The credentials part of a proxy value ('user:pass'), or null. */
function proxyCredentials(u: string): string | null {
  const at = u.lastIndexOf('@');
  if (at < 0) return null;
  const s = u.indexOf('://');
  const c = u.slice(s >= 0 && s < at ? s + 3 : 0, at);
  return c.length > 0 ? c : null;
}

/** Removes every proxy credential (raw and percent-decoded) from a text: messages, error chains, doctor lines. */
export function scrubProxy(text: string, values: readonly (string | undefined)[]): string {
  let out = text;
  for (const v of values) {
    if (!v) continue;
    out = out.split(v).join(redactProxy(v));
    const c = proxyCredentials(v);
    if (!c) continue;
    const forms = new Set([c]);
    try {
      forms.add(decodeURIComponent(c));
    } catch {
      // a malformed escape: the raw form is scrubbed
    }
    for (const f of forms) if (f.length >= 3) out = out.split(f).join('<credentials>');
  }
  return out;
}

/** The raw proxy values of an env, for scrubProxy. */
export function proxyValuesOf(env: NodeJS.ProcessEnv): string[] {
  return [env['HTTPS_PROXY'], env['https_proxy'], env['HTTP_PROXY'], env['http_proxy']].filter((v): v is string => typeof v === 'string' && v.length > 0);
}

/** 'host:port' (the curl form many Windows and corporate setups use) becomes 'http://host:port'. */
export function normalizeProxy(v: string | undefined): string | undefined {
  const t = (v ?? '').trim();
  if (!t) return undefined;
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `http://${t}`;
}

/** NO_PROXY match for one host: '*', exact names, '.suffix' and 'suffix' domain forms (ports ignored). */
export function noProxyMatches(noProxy: string | undefined, host: string): boolean {
  for (const raw of (noProxy ?? '').split(/[,\s]+/)) {
    const e = raw.trim().toLowerCase().replace(/:\d+$/, '');
    if (!e) continue;
    if (e === '*') return true;
    const d = e.startsWith('.') ? e.slice(1) : e.startsWith('*.') ? e.slice(2) : e;
    if (host === d || host.endsWith(`.${d}`)) return true;
  }
  return false;
}

/** The proxy for https://api.figma.com: HTTPS_PROXY (or https_proxy), else HTTP_PROXY (undici's fallback), unless NO_PROXY. */
export function effectiveProxy(env: NodeJS.ProcessEnv, host = 'api.figma.com'): { url?: string; noProxy?: string; httpProxy?: string } {
  const https = normalizeProxy(env['HTTPS_PROXY'] ?? env['https_proxy']);
  const http = normalizeProxy(env['HTTP_PROXY'] ?? env['http_proxy']);
  const noProxy = env['NO_PROXY'] ?? env['no_proxy'];
  const out: { url?: string; noProxy?: string; httpProxy?: string } = {};
  if (noProxy) out.noProxy = noProxy;
  if (http) out.httpProxy = http;
  const chosen = https ?? http;
  if (chosen && !noProxyMatches(noProxy, host)) out.url = chosen;
  return out;
}

export function redact(text: string, token: string | null): string {
  if (!token) return text;
  return text.split(token).join('<token>');
}

/** The CA list for --ca-file: Node's bundled roots, NODE_EXTRA_CA_CERTS and the given file. */
export function caList(caFile: string | undefined, env: NodeJS.ProcessEnv): string[] | undefined {
  if (!caFile) return undefined;
  const out = [...tls.rootCertificates];
  const extra = env['NODE_EXTRA_CA_CERTS'];
  for (const f of [extra, caFile]) {
    if (!f) continue;
    try {
      out.push(readFileSync(f, 'utf8'));
    } catch {
      throw new FigmaError('INPUT_UNREADABLE', `cannot read the CA file ${f}`);
    }
  }
  return out;
}

/**
 * The undici dispatcher (loaded lazily, Node 20.18+), or undefined when undici cannot be loaded. The proxy settings are
 * read from the passed env (not process.env) and handed to EnvHttpProxyAgent explicitly, with a scheme added to the
 * host:port form; a proxy value undici refuses is PROXY_CONFIG_INVALID, never a silent direct connection.
 */
export async function makeDispatcher(caFile: string | undefined, env: NodeJS.ProcessEnv): Promise<unknown> {
  const ca = caList(caFile, env);
  const raw = proxyValuesOf(env);
  let undici: { EnvHttpProxyAgent: new (o: Record<string, unknown>) => unknown };
  try {
    undici = (await import('undici')) as unknown as { EnvHttpProxyAgent: new (o: Record<string, unknown>) => unknown };
  } catch (err) {
    // without undici the global fetch is used, and before Node 24 it ignores HTTPS_PROXY: a silent direct connection
    // that 9.3 forbids, so a configured proxy refuses instead
    if (raw.length > 0) {
      const shown = raw.map(redactProxy).join(', ');
      throw new FigmaError('PROXY_CONFIG_INVALID', `a proxy is set (${shown}) but the bundled undici could not be loaded (${scrubProxy((err as Error).message, raw)}); the built-in fetch would ignore the proxy. Use Node 22.19 or newer`, [
        item('error', 'PROXY_CONFIG_INVALID', `undici unavailable with a proxy set (${shown})`, undefined, { proxy: shown }, 'fetch'),
      ]);
    }
    return undefined;
  }
  const opts: Record<string, unknown> = {};
  if (ca) {
    opts['connect'] = { ca };
    opts['requestTls'] = { ca };
    opts['proxyTls'] = { ca };
  }
  const https = normalizeProxy(env['HTTPS_PROXY'] ?? env['https_proxy']);
  const http = normalizeProxy(env['HTTP_PROXY'] ?? env['http_proxy']);
  const noProxy = env['NO_PROXY'] ?? env['no_proxy'];
  if (http) opts['httpProxy'] = http;
  if (https ?? http) opts['httpsProxy'] = https ?? http;
  if (noProxy) opts['noProxy'] = noProxy;
  try {
    return new undici.EnvHttpProxyAgent(opts);
  } catch (err) {
    const shown = [https, http].filter((x): x is string => !!x).map(redactProxy).join(', ');
    const why = scrubProxy((err as Error).message, [...raw, https, http]);
    throw new FigmaError('PROXY_CONFIG_INVALID', `the proxy setting ${shown || '(none)'} is not usable: ${why}. Set HTTPS_PROXY=http://host:port (or http://user:pass@host:port)`, [
      item('error', 'PROXY_CONFIG_INVALID', `HTTPS_PROXY / HTTP_PROXY ${shown} could not be used: ${why}`, undefined, { proxy: shown }, 'fetch'),
    ]);
  }
}

const TLS_CODES = new Set(['UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'UNABLE_TO_GET_ISSUER_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'CERT_UNTRUSTED', 'ERR_TLS_CERT_ALTNAME_INVALID', 'CERT_HAS_EXPIRED']);

/** The causes of a thrown fetch error (undici wraps the real one: TypeError('fetch failed').cause). */
export function errorChain(err: unknown): { message: string; code?: string }[] {
  const out: { message: string; code?: string }[] = [];
  let e: unknown = err;
  for (let i = 0; i < 8 && e; i++) {
    const o = e as { message?: unknown; code?: unknown; cause?: unknown };
    const entry: { message: string; code?: string } = { message: String(o.message ?? e) };
    if (typeof o.code === 'string') entry.code = o.code;
    out.push(entry);
    e = o.cause;
  }
  return out;
}

/** The commands that export the OS trust store for --ca-file (section 9.3). */
export function caExportHelp(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'darwin') return 'mkdir -p ~/.aeb && security find-certificate -a -p /Library/Keychains/System.keychain /System/Library/Keychains/SystemRootCertificates.keychain > ~/.aeb/ca.pem, then aeb figma fetch <key> --nodes <ids> --ca-file ~/.aeb/ca.pem';
  if (platform === 'win32') return 'certutil -generateSSTFromWU roots.sst is not enough for a corporate root: export it with certmgr.msc (Trusted Root Certification Authorities, Base-64 .cer) to %USERPROFILE%\\.aeb\\ca.pem, then aeb figma fetch <key> --nodes <ids> --ca-file %USERPROFILE%\\.aeb\\ca.pem';
  return 'mkdir -p ~/.aeb && cat /etc/ssl/certs/ca-certificates.crt > ~/.aeb/ca.pem (or your distribution\'s bundle), then aeb figma fetch <key> --nodes <ids> --ca-file ~/.aeb/ca.pem';
}

function tlsError(code: string, detail: string): FigmaError {
  const msg = `TLS to api.figma.com failed with ${code}: a proxy or security product is inspecting HTTPS with a certificate this Node does not trust. aeb re-runs itself under Node's own --use-system-ca where it can (Node 22.15+), so what is left is to export the trust store: ${caExportHelp()}`;
  return new FigmaError('FIGMA_TLS_UNTRUSTED', msg, [item('error', 'FIGMA_TLS_UNTRUSTED', `${code}: ${detail}`, undefined, { code, fallback: caExportHelp() }, 'fetch')]);
}

/** One raw CONNECT to the proxy: its status and every Proxy-Authenticate header, or an error text. */
export function probeConnect(proxyUrl: string, target = 'api.figma.com:443', timeoutMs = 5000): Promise<{ status: number; authenticate: string[] } | { error: string }> {
  return new Promise((resolve) => {
    let u: URL;
    try {
      u = new URL(proxyUrl);
    } catch (e) {
      resolve({ error: (e as Error).message });
      return;
    }
    const headers: Record<string, string> = { Host: target };
    if (u.username) headers['Proxy-Authorization'] = `Basic ${Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString('base64')}`;
    // an https:// proxy is spoken to over TLS on 443 by default, so its Basic credentials never cross in clear text
    const secure = u.protocol === 'https:';
    const opts = { host: u.hostname, port: Number(u.port || (secure ? 443 : 80)), method: 'CONNECT', path: target, headers, timeout: timeoutMs };
    const req = secure ? nodeHttps.request(opts) : nodeHttp.request(opts);
    const done = (v: { status: number; authenticate: string[] } | { error: string }): void => {
      req.destroy();
      resolve(v);
    };
    req.on('connect', (res, socket) => {
      socket.destroy();
      const h = res.headers['proxy-authenticate'];
      done({ status: res.statusCode ?? 0, authenticate: Array.isArray(h) ? h : h ? [h] : [] });
    });
    req.on('response', (res) => done({ status: res.statusCode ?? 0, authenticate: ([] as string[]).concat(res.headers['proxy-authenticate'] ?? []) }));
    req.on('timeout', () => done({ error: 'timed out' }));
    req.on('error', (e) => done({ error: e.message }));
    req.end();
  });
}

/** The undici fetch (it honors `dispatcher`), falling back to the global fetch. */
export async function defaultFetch(): Promise<FetchLike> {
  try {
    const undici = (await import('undici')) as unknown as { fetch: FetchLike };
    return undici.fetch;
  } catch {
    return globalThis.fetch as unknown as FetchLike;
  }
}

export interface HttpResult {
  status: number;
  body: string;
  bytes?: Uint8Array;
  headers: { get(name: string): string | null };
}

function proxyError(header: string | null): FigmaError {
  if (header && /ntlm|negotiate/i.test(header)) {
    return new FigmaError('PROXY_AUTH_UNSUPPORTED', `This proxy needs NTLM or Kerberos, which the REST client cannot do. Use the MCP dump (${PLAN_COMMAND}) or a UI export (aeb import svg <file.svg>).`, [
      item('error', 'PROXY_AUTH_UNSUPPORTED', `the proxy answered 407 with Proxy-Authenticate: ${header.split(',')[0]}; the REST client supports basic proxy credentials only`, undefined, undefined, 'fetch'),
    ]);
  }
  return new FigmaError('PROXY_AUTH_REQUIRED', `The proxy needs credentials: set HTTPS_PROXY=https://user:pass@host:port (the Figma token still never travels in a URL), or use the MCP dump (${PLAN_COMMAND}).`, [
    item('error', 'PROXY_AUTH_REQUIRED', `the proxy answered 407${header ? ` (${header.split(',')[0]})` : ''}`, undefined, undefined, 'fetch'),
  ]);
}

/**
 * One GET with the retry rule of 9.1: a 429 on Tier 2 or 3, or on Tier 1 when the rate-limit type is not 'low', waits for
 * Retry-After (capped) and tries once more; `beforeSend` runs before every attempt (the ledger counts each one).
 */
export async function get(
  http: HttpContext,
  url: string,
  o: { tier: 1 | 2 | 3; binary?: boolean; auth?: boolean; beforeSend?: () => void; onRateLimit?: (h: { planTier?: string; rateLimitType?: string; upgradeLink?: string; retryAfter?: number }) => void },
): Promise<HttpResult> {
  for (let attempt = 0; attempt < 2; attempt++) {
    o.beforeSend?.();
    const headers: Record<string, string> = {};
    const withToken = o.auth !== false && !!http.token;
    if (withToken) headers['X-Figma-Token'] = http.token as string;
    let res;
    try {
      // undici strips only authorization, cookie and proxy-authorization on a cross-origin redirect: a custom
      // X-Figma-Token would follow a 302 to a proxy login portal, so a request that carries it never follows one
      const init: Parameters<FetchLike>[1] = { method: 'GET', headers, ...(withToken ? { redirect: 'manual' as const } : {}) };
      if (http.dispatcher !== undefined) init.dispatcher = http.dispatcher;
      res = await http.fetchImpl(url, init);
    } catch (err) {
      // undici reports most network failures as TypeError('fetch failed') with the real error in .cause
      const chain = errorChain(err);
      const all = scrubProxy(redact(chain.map((c) => c.message).join(' <- '), http.token), [...(http.proxyValues ?? []), http.proxyUrl]);
      const tlsCode = chain.find((c) => c.code && TLS_CODES.has(c.code))?.code;
      if (tlsCode) throw tlsError(tlsCode, all);
      if (/\b407\b/.test(all) && !http.proxyUrl) throw proxyError(null);
      if (http.proxyUrl) {
        // a CONNECT answered 407 surfaces as 'fetch failed' (cause: 'Request was cancelled'); ask the proxy directly
        const probe = await probeConnect(http.proxyUrl);
        if ('status' in probe && probe.status === 407) throw proxyError(probe.authenticate.join(', ') || null);
        if (/\b407\b/.test(all)) throw proxyError(null);
      }
      const code = chain.map((c) => c.code).filter(Boolean).join(', ');
      throw new FigmaError('FIGMA_HTTP_ERROR', `GET ${redact(url, http.token)} failed: ${all}${code ? ` (${code})` : ''}${http.proxyUrl ? ` through the proxy ${redactProxy(http.proxyUrl)}` : ''}`);
    }
    if (res.status === 407) throw proxyError(res.headers.get('proxy-authenticate'));
    if (withToken && res.status >= 300 && res.status < 400) {
      let where = 'an unnamed location';
      try {
        where = new URL(res.headers.get('location') ?? '', url).origin;
      } catch {
        // an unparsable Location: named generically
      }
      throw new FigmaError('FIGMA_HTTP_ERROR', `GET ${redact(url, http.token).split('?')[0]} answered ${res.status}, a redirect to ${where}; the token is never sent on a redirect (a proxy login page or an inspecting gateway asks for it). Sign in to the proxy, or use the MCP dump (${PLAN_COMMAND})`, [
        item('error', 'FIGMA_HTTP_ERROR', `redirect ${res.status} to ${where}, not followed with the token`, undefined, { status: res.status, location: where }, 'fetch'),
      ]);
    }
    if (res.status === 429) {
      const retryAfter = Number(res.headers.get('retry-after') ?? '');
      const info: { planTier?: string; rateLimitType?: string; upgradeLink?: string; retryAfter?: number } = {};
      const pt = res.headers.get('x-figma-plan-tier');
      const rt = res.headers.get('x-figma-rate-limit-type');
      const ul = res.headers.get('x-figma-upgrade-link');
      if (pt) info.planTier = pt;
      if (rt) info.rateLimitType = rt;
      if (ul) info.upgradeLink = ul;
      if (Number.isFinite(retryAfter)) info.retryAfter = retryAfter;
      o.onRateLimit?.(info);
      const retry = attempt === 0 && (o.tier !== 1 || (rt ?? '').toLowerCase() !== 'low') && Number.isFinite(retryAfter) && retryAfter * 1000 <= http.maxRetryWaitMs;
      if (retry) {
        await http.sleep(Math.max(0, retryAfter * 1000));
        continue;
      }
      throw new FigmaError('RATE_LIMITED', `Figma answered 429 for a Tier ${o.tier} call${rt ? ` (rate-limit type ${rt})` : ''}${Number.isFinite(retryAfter) ? `, Retry-After ${retryAfter} s` : ''}${ul ? `; upgrade: ${ul}` : ''}`, [
        item('error', 'RATE_LIMITED', `429 on Tier ${o.tier}`, undefined, info, 'fetch'),
      ]);
    }
    if (o.binary && res.ok) {
      const bytes = new Uint8Array(await res.arrayBuffer());
      return { status: res.status, body: '', bytes, headers: res.headers };
    }
    const body = await res.text();
    return { status: res.status, body: redact(body, http.token), headers: res.headers };
  }
  throw new FigmaError('RATE_LIMITED', 'rate limited twice');
}
