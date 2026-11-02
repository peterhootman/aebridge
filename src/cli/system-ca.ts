// Section 9.3: `aeb figma fetch`, `aeb import figma --fetch` and `aeb doctor --figma` re-run Node with --use-system-ca
// when this Node supports the flag and neither the command line nor NODE_OPTIONS carries it, so a corporate root in the
// OS trust store (a TLS-inspecting proxy) is trusted without exporting it. AEB_SYSTEM_CA_REEXEC marks the child so it
// never loops; AEB_NO_SYSTEM_CA=1 turns the re-exec off. Without the flag, FIGMA_TLS_UNTRUSTED carries the export
// commands for --ca-file.
import { spawnSync } from 'node:child_process';
import { normalizeNodeIds, parseFigmaRef } from '../figma/ids.ts';
import { PLAN_COMMAND, planCommand } from '../shared/shell.ts';

export type SystemCaPlan = 'reexec' | 'unsupported' | 'skip';

/** The report code of a Node too old for the bundled REST client (undici 8 needs Node 22.19). */
export const NODE_TOO_OLD = 'NODE_TOO_OLD';
/** The oldest Node the bundled undici (8.x, engines >=22.19.0) runs on; it calls Promise.withResolvers. */
export const FIGMA_MIN_NODE: readonly [number, number] = [22, 19];

/** A message when this Node cannot run a command that reaches api.figma.com, or null. */
export function nodeTooOldForFigma(args: readonly string[], version: string = process.versions.node): string | null {
  if (!reachesFigma(args)) return null;
  const [maj, min] = version.split('.').map(Number) as [number, number];
  if (maj > FIGMA_MIN_NODE[0] || (maj === FIGMA_MIN_NODE[0] && min >= FIGMA_MIN_NODE[1])) return null;
  return `this command reaches api.figma.com through the bundled undici, which needs Node ${FIGMA_MIN_NODE.join('.')} or newer; this is Node ${version}. Use the MCP dump (${planFor(args)}) or a manual export (aeb import svg <file.svg>), which run on Node 20`;
}

/** The plan command for what this argv names: the first word that reads as a file key or URL, with --nodes or the URL's node id. */
function planFor(args: readonly string[]): string {
  const at = args.indexOf('--nodes');
  const nodes = at >= 0 ? args[at + 1] : args.find((a) => a.startsWith('--nodes='))?.slice('--nodes='.length);
  for (const word of args.slice(2)) {
    // a word past a flag can be that flag's value, so the placeholders stand, and --name=value holds its own
    if (word.startsWith('-') && word.includes('=')) continue;
    if (word.startsWith('-')) break;
    if (word === nodes) continue;
    try {
      const ref = parseFigmaRef(word);
      const ids = nodes !== undefined ? normalizeNodeIds(nodes) : ref.nodeIds;
      if (ids.length > 0) return planCommand(ref.fileKey, ids);
    } catch {
      // no key: the placeholders stand
    }
  }
  return PLAN_COMMAND;
}

/** Whether this argv reaches api.figma.com. */
export function reachesFigma(args: readonly string[]): boolean {
  if (args[0] === 'figma' && args[1] === 'fetch') return true;
  if (args[0] === 'import' && args[1] === 'figma' && args.includes('--fetch')) return true;
  if (args[0] === 'doctor' && args.includes('--figma')) return true;
  return false;
}

export function systemCaPlan(args: readonly string[], env: Record<string, string | undefined>, execArgv: readonly string[], allowed: ReadonlySet<string>): SystemCaPlan {
  if (!reachesFigma(args)) return 'skip';
  if (env['AEB_SYSTEM_CA_REEXEC'] === '1' || env['AEB_NO_SYSTEM_CA'] === '1') return 'skip';
  if (execArgv.includes('--use-system-ca') || (env['NODE_OPTIONS'] ?? '').includes('--use-system-ca')) return 'skip';
  return allowed.has('--use-system-ca') ? 'reexec' : 'unsupported';
}

/** Runs the same command again under --use-system-ca, stdio inherited, no shell; returns its exit code, or null. */
export function reexecWithSystemCa(argv: readonly string[]): number | null {
  const script = process.argv[1];
  if (!script) return null;
  const r = spawnSync(process.execPath, ['--use-system-ca', ...process.execArgv, script, ...argv], {
    stdio: 'inherit',
    env: { ...process.env, AEB_SYSTEM_CA_REEXEC: '1' },
    windowsHide: true,
  });
  if (r.error) return null;
  return typeof r.status === 'number' ? r.status : 1;
}
