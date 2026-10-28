// aeb doctor [--figma] [--ae]: what this machine can run, without touching Figma or launching After Effects.
// Reports the Node version against the 22.12 floor, the declared and installed package versions, whether the
// vendored renderer (dist/vendor) is present, every After Effects install found on disk with its calibration
// state, and the write preference, which Node cannot read (the runtime settles it, ARCHITECTURE.md 6.2).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { defaultLockFile } from '../ae/index.ts';
import { findVendorDir } from '../canvaskit/index.ts';
import { targetKey, targets } from '../calibration.ts';
import type { ReportItem } from '../ir/index.ts';
import { type CommandContext, type CommandResult, flag } from './context.ts';
import { item } from './report.ts';
import { packageVersion, repoRoot } from './paths.ts';

export const DOCTOR_NODE = 'DOCTOR_NODE';
export const DOCTOR_PACKAGES = 'DOCTOR_PACKAGES';
export const DOCTOR_VENDOR = 'DOCTOR_VENDOR';
export const DOCTOR_AE = 'DOCTOR_AE';
export const DOCTOR_FIGMA = 'DOCTOR_FIGMA';

export const NODE_FLOOR: readonly [number, number] = [22, 12];

export interface AeInstall {
  name: string;
  app: string;
  version: string | null;
  build: string | null;
}

function nodeItem(version: string, stage: string): ReportItem {
  const [major, minor] = version.split('.').map(Number) as [number, number];
  const ok = major > NODE_FLOOR[0] || (major === NODE_FLOOR[0] && minor >= NODE_FLOOR[1]);
  const stripping = major >= 23 ? 'type stripping on by default' : 'type stripping behind --experimental-strip-types (bin/aeb.js re-execs with it)';
  return item(ok ? 'info' : 'error', DOCTOR_NODE, stage, `Node ${version} (floor ${NODE_FLOOR.join('.')}; ${stripping})`, {
    data: { version, floor: NODE_FLOOR.join('.'), platform: process.platform, arch: process.arch },
  });
}

interface PackageRow {
  name: string;
  kind: 'dependency' | 'optional' | 'dev';
  declared: string;
  installed: string | null;
}

function packageItems(root: string | null, stage: string): ReportItem[] {
  if (!root) return [item('warn', DOCTOR_PACKAGES, stage, `aebridge ${packageVersion()}: package.json not found above the CLI; package versions unknown`)];
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>;
  const rows: PackageRow[] = [];
  const add = (deps: Record<string, string> | undefined, kind: PackageRow['kind']): void => {
    for (const [name, declared] of Object.entries(deps ?? {})) {
      let installed: string | null = null;
      try {
        installed = (JSON.parse(readFileSync(path.join(root, 'node_modules', ...name.split('/'), 'package.json'), 'utf8')) as { version?: string }).version ?? null;
      } catch {
        installed = null;
      }
      rows.push({ name, kind, declared, installed });
    }
  };
  add(pkg.dependencies, 'dependency');
  add(pkg.optionalDependencies, 'optional');
  add(pkg.devDependencies, 'dev');
  const items: ReportItem[] = [];
  const hasNodeModules = existsSync(path.join(root, 'node_modules'));
  const fmt = (r: PackageRow): string => `${r.name} ${r.installed ?? 'absent'}${r.installed && r.installed !== r.declared ? ` (declared ${r.declared})` : ''}`;
  const deps = rows.filter((r) => r.kind === 'dependency');
  const optional = rows.filter((r) => r.kind === 'optional');
  if (!hasNodeModules) {
    items.push(
      item('info', DOCTOR_PACKAGES, stage, `aebridge ${packageVersion()}: no node_modules; dependencies are bundled in dist/aeb.cjs and the optional native packages (${optional.map((r) => r.name).join(', ')}) are absent`, {
        data: rows,
      }),
    );
    return items;
  }
  const mismatched = rows.filter((r) => r.kind !== 'optional' && r.installed !== null && r.installed !== r.declared);
  const missing = deps.filter((r) => r.installed === null);
  items.push(
    item(missing.length > 0 || mismatched.length > 0 ? 'warn' : 'info', DOCTOR_PACKAGES, stage, `aebridge ${packageVersion()}; dependencies: ${deps.map(fmt).join(', ')}; optional: ${optional.map(fmt).join(', ')}`, {
      data: rows,
      ...(missing.length > 0 || mismatched.length > 0 ? { fallback: 'npm ci' } : {}),
    }),
  );
  return items;
}

function vendorItem(stage: string): ReportItem {
  try {
    const dir = findVendorDir();
    const lottie = existsSync(path.join(dir, 'lottie.min.js'));
    return item(lottie ? 'info' : 'warn', DOCTOR_VENDOR, stage, `vendored renderer at ${dir} (canvaskit.js, canvaskit.wasm${lottie ? ', lottie.min.js' : '; lottie.min.js missing, so preview.html cannot be written'})`, {
      data: { dir, lottie },
    });
  } catch (err) {
    return item('error', DOCTOR_VENDOR, stage, `dist/vendor not found: ${(err as Error).message}; aeb render cannot run`, { data: { error: (err as Error).message } });
  }
}

function plistString(plist: string, key: string): string | null {
  const m = new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(plist);
  return m ? (m[1] as string) : null;
}

/** After Effects installs on disk: /Applications/Adobe After Effects * on macOS, Program Files on Windows. */
export function findAeInstalls(env: Record<string, string | undefined> = process.env, platform: string = process.platform): AeInstall[] {
  const out: AeInstall[] = [];
  if (platform === 'darwin') {
    const apps = '/Applications';
    if (!existsSync(apps)) return out;
    for (const dir of readdirSync(apps)) {
      if (!/^Adobe After Effects /.test(dir)) continue;
      const app = path.join(apps, dir, `${dir}.app`);
      if (!existsSync(app)) continue;
      let version: string | null = null;
      let build: string | null = null;
      try {
        const plist = readFileSync(path.join(app, 'Contents', 'Info.plist'), 'utf8');
        version = plistString(plist, 'CFBundleShortVersionString');
        build = plistString(plist, 'CFBundleVersion');
      } catch {
        // a binary plist or an unreadable bundle: the version stays unknown
      }
      out.push({ name: dir, app, version, build });
    }
  } else if (platform === 'win32') {
    const base = path.join(env.ProgramFiles ?? 'C:\\Program Files', 'Adobe');
    if (!existsSync(base)) return out;
    for (const dir of readdirSync(base)) {
      if (!/^Adobe After Effects /.test(dir)) continue;
      const exe = path.join(base, dir, 'Support Files', 'AfterFX.exe');
      if (existsSync(exe)) out.push({ name: dir, app: exe, version: null, build: null });
    }
  }
  return out.sort((a, b) => b.name.localeCompare(a.name));
}

function aeItems(stage: string, deep: boolean): ReportItem[] {
  const items: ReportItem[] = [];
  const installs = findAeInstalls();
  const os = process.platform === 'win32' ? 'win' : 'mac';
  const measured = targets();
  if (installs.length === 0) {
    items.push(
      item('info', DOCTOR_AE, stage, `After Effects not found on this ${process.platform === 'darwin' ? 'Mac' : 'machine'}; aeb build ae still writes the bundle and a human runs the .jsx (aeb ae run needs a local install)`, {
        data: { installs: [] },
      }),
    );
  }
  for (const inst of installs) {
    const key = inst.version ? targetKey(inst.version, os) : null;
    const isMeasured = key !== null && measured.includes(key);
    items.push(
      item('info', DOCTOR_AE, stage, `${inst.name}${inst.version ? ` ${inst.version}${inst.build ? ` (build ${inst.build})` : ''}` : ' (version unknown)'} at ${inst.app}`, {
        data: { ...inst, calibration: key, measured: isMeasured },
      }),
    );
    if (key !== null && !isMeasured) {
      items.push(
        item('warn', 'CALIBRATION_DEFAULT', stage, `${inst.name}: calibration.json has no measured ${key} entry (measured: ${measured.join(', ') || 'none'}); builds run there in conservative mode until aeb probe run results are committed`, {
          calibration: 'default',
          data: { target: key },
        }),
      );
    }
  }
  items.push(
    item('info', 'PREF_UNKNOWN', stage, 'the write preference (Allow Scripts to Write Files and Access Network) cannot be read from Node; it is assumed OFF and the runtime records the real state in run.json', {
      data: { state: 'unknown' },
    }),
  );
  if (deep) {
    const osascript = process.platform === 'darwin' ? existsSync('/usr/bin/osascript') : null;
    const lock = defaultLockFile();
    const lockState = describeLock(lock);
    const root = repoRoot();
    const probeDirs = root && existsSync(path.join(root, 'probes')) ? readdirSync(path.join(root, 'probes')).filter((d) => /^ae-/.test(d)) : [];
    items.push(
      item('info', DOCTOR_AE, stage, `launcher: ${osascript === null ? 'AfterFX.exe -r on Windows' : osascript ? 'osascript present' : 'osascript missing'}; launch lock ${lockState}; committed probe results: ${probeDirs.join(', ') || 'none'}`, {
        data: { osascript, lock, lockState, probeDirs },
      }),
    );
  }
  return items;
}

function pidAlive(pid: unknown): boolean {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The launcher's lock (src/ae/launch.ts, JSON with pid and osascriptPid): absent, held by a live pid, or stale. */
function describeLock(file: string): string {
  if (!existsSync(file)) return 'absent';
  let lock: { pid?: unknown; osascriptPid?: unknown; script?: unknown } = {};
  try {
    lock = JSON.parse(readFileSync(file, 'utf8')) as typeof lock;
  } catch {
    return 'present but unreadable (being written, or stale)';
  }
  const live = [lock.osascriptPid, lock.pid].filter(pidAlive) as number[];
  return live.length > 0 ? `held by live pid ${live.join(', ')}${typeof lock.script === 'string' ? ` (${lock.script})` : ''}: a script is running and aeb ae run would report LAUNCH_BUSY` : 'stale (no live pid)';
}

function figmaItem(env: Record<string, string | undefined>, stage: string): ReportItem {
  const proxy = env.HTTPS_PROXY ?? env.https_proxy ?? null;
  const allowed = process.allowedNodeEnvironmentFlags;
  const systemCa = allowed.has('--use-system-ca');
  const nodeOptions = env.NODE_OPTIONS ?? '';
  const facts = [
    `FIGMA_TOKEN ${env.FIGMA_TOKEN ? 'set' : 'not set (the MCP dump path needs none)'}`,
    `HTTPS_PROXY ${proxy ? 'set' : 'not set'}`,
    `NO_PROXY ${(env.NO_PROXY ?? env.no_proxy) ? 'set' : 'not set'}`,
    `NODE_EXTRA_CA_CERTS ${env.NODE_EXTRA_CA_CERTS ? 'set' : 'not set'}`,
    `--use-system-ca ${systemCa ? (nodeOptions.includes('--use-system-ca') ? 'on through NODE_OPTIONS' : 'supported by this Node') : 'not supported by this Node (export the CA and pass --ca-file)'}`,
  ];
  return item('info', DOCTOR_FIGMA, stage, `${facts.join('; ')}; the Tier 3 /meta probe needs src/figma (Phase 1) and was not run`, {
    data: { token: Boolean(env.FIGMA_TOKEN), proxy: Boolean(proxy), extraCa: Boolean(env.NODE_EXTRA_CA_CERTS), useSystemCa: systemCa },
  });
}

export function doctorItems(env: Record<string, string | undefined>, opts: { figma: boolean; ae: boolean }, stage = 'doctor'): ReportItem[] {
  const items: ReportItem[] = [nodeItem(process.versions.node, stage), ...packageItems(repoRoot(), stage), vendorItem(stage), ...aeItems(stage, opts.ae)];
  if (opts.figma) items.push(figmaItem(env, stage));
  return items;
}

export function runDoctor(ctx: CommandContext): CommandResult {
  const figma = flag(ctx, 'figma');
  const items = doctorItems(ctx.io.env, { figma, ae: flag(ctx, 'ae') });
  const text = items.map((i) => `${i.level.padEnd(5)} ${i.code}: ${i.message}`).join('\n');
  return {
    items,
    payload: items,
    text,
    reportDir: path.join(ctx.io.cwd, '.aeb', 'doctor'),
    degraded: figma ? ['Figma /meta probe (src/figma, Phase 1)'] : [],
  };
}
