// The Figma budget ledger (section 9.1): ~/.aeb/figma-ledger.json, counted before a request is sent (a 429 still consumes).
// REST entries are keyed by (user id from /v1/me, plan key or tier, YYYY-MM) and count Tier 1, 2 and 3 calls; the Tier 1 cap
// is 6 per month unless whoami.json (--plan-info), --seat dev|full with --plan pro|org|enterprise, or a persisted 429 header
// set proves a paid Dev or Full seat (then the limit is per minute and the monthly cap is unknown); 20 is the ceiling of the
// low tier, never the plan. The MCP path has its own entry per (user, YYYY-MM) with the cap from whoami.json (20 per month on
// View, Collab and Starter seats; 200 per day on paid seats, tracked per day). The token is never stored: users are keyed by
// the first 16 hex digits of its sha256.
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PLAN_COMMAND } from '../../shared/shell.ts';
import { FigmaError } from '../errors.ts';

export const LOW_TIER_CAP = 6;
export const LOW_TIER_CEILING = 20;
export const MCP_LOW_CAP = 20;
export const MCP_PAID_DAILY_CAP = 200;

export interface RestEntry {
  tier1: number;
  tier2: number;
  tier3: number;
  cap: number | null; // null = no monthly cap known (paid Dev or Full seat: per-minute limits)
  planKey: string;
}

export interface McpEntry {
  calls: number;
  cap: number | null;
  daily: Record<string, number>;
  dailyCap: number | null;
}

export interface Ledger {
  version: 1;
  users: Record<string, { id: string; handle?: string; at: string }>;
  rest: Record<string, RestEntry>;
  mcp: Record<string, McpEntry>;
  headers: Record<string, { planTier?: string; rateLimitType?: string; upgradeLink?: string; at: string }>;
}

export interface PlanInfo {
  seat?: 'dev' | 'full' | 'view' | 'collab' | 'starter';
  plan?: 'starter' | 'pro' | 'org' | 'enterprise';
  source: 'whoami' | 'flags' | 'headers' | 'default';
}

export function ledgerPath(home: string): string {
  return path.join(home, '.aeb', 'figma-ledger.json');
}

export function emptyLedger(): Ledger {
  return { version: 1, users: {}, rest: {}, mcp: {}, headers: {} };
}

export function loadLedger(home: string): Ledger {
  const file = ledgerPath(home);
  if (!existsSync(file)) return emptyLedger();
  try {
    const v = JSON.parse(readFileSync(file, 'utf8')) as Partial<Ledger>;
    return { ...emptyLedger(), ...v, version: 1 } as Ledger;
  } catch {
    throw new FigmaError('INPUT_UNREADABLE', `${file} is not JSON; fix or delete it (the ledger is a budget record, not a cache)`);
  }
}

export function saveLedger(home: string, ledger: Ledger): void {
  const file = ledgerPath(home);
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(ledger, null, 2) + '\n', { mode: 0o600 });
  // Windows: antivirus or the indexer can hold the target for a moment (EPERM, EBUSY, EACCES); retry before failing
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(tmp, file);
      return;
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (attempt < 8 && (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES')) {
        sleepSync(25 * (attempt + 1));
        continue;
      }
      rmSync(tmp, { force: true });
      throw new FigmaError('LEDGER_WRITE_FAILED', `the budget ledger ${file} could not be written (${code ?? (err as Error).message}); nothing was sent past this point`);
    }
  }
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Read-modify-write of the ledger under an exclusive lock file (two Claude sessions spending budget at once must not
 * lose a count to the last writer): the ledger is re-read inside the lock, `mutate` applies its deltas, the result is
 * saved and returned. A lock older than 10 s is a crashed writer's and is taken over.
 */
export function updateLedger(home: string, mutate: (l: Ledger) => void): Ledger {
  const file = ledgerPath(home);
  mkdirSync(path.dirname(file), { recursive: true });
  const lock = `${file}.lock`;
  const t0 = Date.now();
  for (;;) {
    try {
      closeSync(openSync(lock, 'wx', 0o600));
      break;
    } catch (err) {
      if ((err as { code?: string }).code !== 'EEXIST') throw new FigmaError('LEDGER_WRITE_FAILED', `the ledger lock ${lock} could not be taken: ${(err as Error).message}`);
      try {
        if (Date.now() - statSync(lock).mtimeMs > 10_000) rmSync(lock, { force: true });
      } catch {
        // gone meanwhile
      }
      if (Date.now() - t0 > 5_000) throw new FigmaError('LEDGER_WRITE_FAILED', `the ledger lock ${lock} is held by another aeb process; try again, or delete the lock if no aeb command is running`);
      sleepSync(20);
    }
  }
  try {
    const fresh = loadLedger(home);
    mutate(fresh);
    saveLedger(home, fresh);
    return fresh;
  } finally {
    rmSync(lock, { force: true });
  }
}

/** Replaces the contents of an in-memory ledger with a fresh copy (the caller keeps its reference). */
export function adoptLedger(target: Ledger, fresh: Ledger): void {
  for (const k of Object.keys(target) as (keyof Ledger)[]) delete (target as unknown as Record<string, unknown>)[k];
  Object.assign(target, fresh);
}

export function month(now: Date): string {
  return now.toISOString().slice(0, 7);
}

function lower(v: unknown): string {
  return typeof v === 'string' ? v.toLowerCase() : '';
}

/** A whoami.json (the Figma MCP `whoami` reply saved by Claude) to the seat and plan it names. */
export function parsePlanInfo(json: unknown): PlanInfo {
  const out: PlanInfo = { source: 'whoami' };
  const visit = (v: unknown): void => {
    if (!v || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      const key = k.toLowerCase();
      const val = lower(x);
      if (key.includes('seat') && val) {
        if (/dev/.test(val)) out.seat = 'dev';
        else if (/full/.test(val)) out.seat = 'full';
        else if (/collab/.test(val)) out.seat = 'collab';
        else if (/view/.test(val)) out.seat = 'view';
      }
      if ((key === 'tier' || key.includes('plan')) && val) {
        if (/enterprise/.test(val)) out.plan = 'enterprise';
        else if (/org/.test(val)) out.plan = 'org';
        else if (/pro|professional/.test(val)) out.plan = 'pro';
        else if (/starter|free/.test(val)) out.plan = 'starter';
      }
      if (x && typeof x === 'object') visit(x);
    }
  };
  visit(json);
  return out;
}

/** The plan key a ledger entry is filed under, and the monthly Tier 1 cap it implies. */
export function restCap(info: PlanInfo): { planKey: string; cap: number | null } {
  const paid = (info.seat === 'dev' || info.seat === 'full') && (info.plan === 'pro' || info.plan === 'org' || info.plan === 'enterprise');
  if (paid) return { planKey: `${info.plan}-${info.seat}`, cap: null };
  return { planKey: info.plan ? `${info.plan}-${info.seat ?? 'unknown'}` : 'low', cap: LOW_TIER_CAP };
}

export function mcpCap(info: PlanInfo): { cap: number | null; dailyCap: number | null } {
  const paid = (info.seat === 'dev' || info.seat === 'full') && (info.plan === 'pro' || info.plan === 'org' || info.plan === 'enterprise');
  return paid ? { cap: null, dailyCap: MCP_PAID_DAILY_CAP } : { cap: MCP_LOW_CAP, dailyCap: null };
}

export function restKey(userId: string, planKey: string, m: string): string {
  return `${userId}|${planKey}|${m}`;
}

export function restEntry(ledger: Ledger, key: string, planKey: string, cap: number | null): RestEntry {
  let e = ledger.rest[key];
  if (!e) {
    e = { tier1: 0, tier2: 0, tier3: 0, cap, planKey };
    ledger.rest[key] = e;
  }
  e.cap = cap;
  return e;
}

/** Remaining Tier 1 calls this month, or 'unknown' when no monthly cap applies. */
export function remainingTier1(e: RestEntry): number | 'unknown' {
  return e.cap === null ? 'unknown' : Math.max(0, e.cap - e.tier1);
}

/** Count one call of a tier before it is sent; refuses a Tier 1 call over the cap with BUDGET_BLOCKED, whose way out is the caller's to fill in: it holds the key and the ids. */
export function spend(home: string, ledger: Ledger, key: string, tier: 1 | 2 | 3, wayOut = `use the MCP dump (${PLAN_COMMAND})`): void {
  const mine = ledger.rest[key];
  if (!mine) throw new Error(`ledger: no entry ${key}`);
  // the count and the cap check happen on the copy on disk, inside the lock, so a concurrent spender is counted
  const fresh = updateLedger(home, (l) => {
    const e = l.rest[key] ?? (l.rest[key] = { ...mine, tier1: 0, tier2: 0, tier3: 0 });
    e.cap = mine.cap;
    if (tier === 1 && e.cap !== null && e.tier1 >= e.cap) {
      throw new FigmaError('BUDGET_BLOCKED', `the monthly Tier 1 budget is spent (${e.tier1} of ${e.cap}); ${wayOut}`);
    }
    if (tier === 1) e.tier1++;
    else if (tier === 2) e.tier2++;
    else e.tier3++;
  });
  adoptLedger(ledger, fresh);
}

/** `aeb figma ledger --mcp +n`: count n MCP calls; refuses with MCP_CALL_BUDGET past the cap. */
export function mcpAdd(home: string, userId: string, n: number, info: PlanInfo, now: Date): McpEntry {
  const key = `${userId}|${month(now)}`;
  const caps = mcpCap(info);
  const ledger = updateLedger(home, (l) => {
    let e = l.mcp[key];
    if (!e) {
      e = { calls: 0, cap: caps.cap, daily: {}, dailyCap: caps.dailyCap };
      l.mcp[key] = e;
    }
    e.cap = caps.cap;
    e.dailyCap = caps.dailyCap;
    const day = now.toISOString().slice(0, 10);
    e.calls += n;
    e.daily[day] = (e.daily[day] ?? 0) + n;
  });
  return ledger.mcp[key] as McpEntry;
}

/** What `aeb figma ledger` prints: the REST and MCP spend for a month. */
export function ledgerStatus(home: string, userId: string, info: PlanInfo, now: Date): { rest: { spent: number; cap: number | null }; mcp: { spent: number; cap: number | null; today: number; dailyCap: number | null } } {
  const ledger = loadLedger(home);
  const m = month(now);
  const { planKey, cap } = restCap(info);
  const rest = ledger.rest[restKey(userId, planKey, m)];
  const mcp = ledger.mcp[`${userId}|${m}`];
  const caps = mcpCap(info);
  return {
    rest: { spent: rest?.tier1 ?? 0, cap },
    mcp: { spent: mcp?.calls ?? 0, cap: caps.cap, today: mcp?.daily[now.toISOString().slice(0, 10)] ?? 0, dailyCap: caps.dailyCap },
  };
}

/** Refuses with MCP_CALL_BUDGET when `planned` calls exceed what is left (section 9.1). */
export function mcpCheck(home: string, userId: string, planned: number, info: PlanInfo, now: Date): number | 'unknown' {
  const st = ledgerStatus(home, userId, info, now);
  const left = st.mcp.cap !== null ? st.mcp.cap - st.mcp.spent : st.mcp.dailyCap !== null ? st.mcp.dailyCap - st.mcp.today : null;
  if (left !== null && planned > left) {
    throw new FigmaError('MCP_CALL_BUDGET', `the MCP dump needs ${planned} call(s) and ${left} remain${st.mcp.cap !== null ? ' this month' : ' today'}`);
  }
  return left === null ? 'unknown' : left;
}
