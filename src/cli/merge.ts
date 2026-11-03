// aeb merge --ae <ir> [--next <ir>] [--base <build-dir>] [--prefer ae|next] -o <ir>: the merge of src/roundtrip over the snapshot of the build the ae
// document came from. The ancestor is snapshot.ancestor ?? snapshot.doc (P3-2), and next goes through the compile and the plan the ancestor went through
// (P3-3), so a leaf reads as changed for what changed and not for a step one side skipped. -o is a document, rewritten whole, and <stem>.merge.md
// beside it lists every conflict with its pointer (P3-18, P3-19).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readBundleManifest } from '../ae/index.ts';
import { trackInfoOf } from '../ae/track-info.ts';
import { BuildError, bundleName, planOver } from '../build/index.ts';
import { lint, validate, type AeirProject, type MergeChange, type ReportItem } from '../ir/index.ts';
import { applyPlan, planIsolation } from '../plan/index.ts';
import { merge } from '../roundtrip/index.ts';
import { compileAe } from '../shared/compile.ts';
import { shellArg } from '../shared/shell.ts';
import { nextHandoffDir } from './build.ts';
import { type CommandContext, type CommandResult, oneOf, resolvePath, str } from './context.ts';
import { loadBase, refuseBuildOutput } from './evidence.ts';
import { readIr, writeIr } from './files.ts';
import { followAssets } from './motion.ts';
import { display } from './paths.ts';
import { CLI_CODES, CliError, item } from './report.ts';

const required = (ctx: CommandContext, name: string, what: string): string => {
  const v = str(ctx, name);
  if (v === undefined) throw new CliError(CLI_CODES.usage, `${name === 'out' ? '-o' : `--${name}`} is required: ${what}`);
  return v;
};

const irStem = (file: string): string => path.basename(file).replace(/\.aeir\.json$/i, '').replace(/\.json$/i, '');

/** The document next is once a build has been through it: what the ancestor is (P3-3). */
function prepared(doc: AeirProject): AeirProject {
  return planOver(compileAe(doc, { kindOf: trackInfoOf }), { planIsolation, applyPlan }, { force: false }).doc;
}

const shortValue = (v: unknown): string => {
  const text = JSON.stringify(v) ?? '';
  return text.length > 120 ? `${text.slice(0, 117)}...` : text;
};

const cell = (s: string): string => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

function changesOf(doc: AeirProject, result: MergeChange['result']): string[] {
  return Object.entries(doc.merge?.changed ?? {}).filter(([, c]) => c.result === result).map(([p]) => p);
}

/** Every conflict with its pointer, and what else a reader has to act on or may want to check. */
function mergeMarkdown(doc: AeirProject, items: readonly ReportItem[], inputs: { ae: string; next: string | null }): string {
  const info = doc.merge;
  const lines = ['# aeb merge', '', `Build \`${info?.base ?? ''}\`, \`${inputs.ae}\`${inputs.next === null ? ' with no next pass' : ` with \`${inputs.next}\``}.`, ''];
  const conflicts = items.filter((i) => i.level === 'conflict');
  lines.push(`## Conflicts (${conflicts.length})`, '');
  if (conflicts.length > 0) {
    lines.push('| Pointer | Code | Kept | The other side |', '|---|---|---|---|');
    for (const c of conflicts) {
      const change = info?.changed[c.at ?? ''];
      lines.push(`| \`${cell(c.at ?? '')}\` | \`${c.code}\` | ${change?.result ?? ''} | \`${cell(shortValue(change?.other))}\` |`);
    }
    lines.push('', `The whole of each other side is in \`merge.changed\`, under its pointer.`, '');
  }
  const human = items.filter((i) => i.level === 'needs-human');
  lines.push(`## For a human (${human.length})`, '');
  for (const i of human) lines.push(`- \`${i.code}\` \`${i.at ?? ''}\`: ${i.message}`);
  if (human.length > 0) lines.push('');
  const list = (title: string, ids: readonly string[]): void => {
    lines.push(`## ${title} (${ids.length})`, '');
    for (const id of ids) lines.push(`- \`${id}\``);
    if (ids.length > 0) lines.push('');
  };
  list('Merged per key', changesOf(doc, 'perKey'));
  list('From next', changesOf(doc, 'next'));
  list('Kept from After Effects', changesOf(doc, 'ae'));
  list('Layers a human added', info?.humanLayers ?? []);
  list('Layers a human deleted', info?.deletedLayers ?? []);
  list('Layers kept, disabled, gone from next', info?.removedLayers ?? []);
  return `${lines.join('\n')}\n`;
}

export function runMerge(ctx: CommandContext): CommandResult {
  const stage = ctx.spec.stage;
  // P3-20: this flag stays a v1 acceptance row, and it is refused before it can read as done
  if (str(ctx, 'keyed') !== undefined) throw new CliError(CLI_CODES.notImplemented, '--keyed add is not built: no playhead can be read unattended and no update op carries one (P3-20). A keyed-versus-static conflict keeps the keys, and its marker carries next\'s value');
  const aeFile = resolvePath(ctx, required(ctx, 'ae', 'the document aeb ae ingest wrote'));
  const out = resolvePath(ctx, required(ctx, 'out', 'the merged document to write'));
  refuseBuildOutput(ctx, out);
  const prefer = oneOf(ctx, 'prefer', ['ae', 'next'] as const);
  const nextArg = str(ctx, 'next');
  const nextFile = nextArg !== undefined ? resolvePath(ctx, nextArg) : null;
  for (const input of [aeFile, nextFile]) {
    if (input === null) continue;
    if (!existsSync(input)) throw new CliError(CLI_CODES.inputUnreadable, `${input} does not exist`);
    if (existsSync(out) && realpathSync(out) === realpathSync(input)) throw new CliError(CLI_CODES.usage, `-o ${display(out, ctx.io.cwd)} is an input of this merge, which it would replace`);
  }
  const ae = readIr(aeFile, stage);
  if (ae.meta.source.kind !== 'ae') throw new CliError(CLI_CODES.inputUnreadable, `${display(aeFile, ctx.io.cwd)} came from ${ae.meta.source.kind}, not from After Effects: --ae takes what aeb ae ingest wrote`);
  const outDir = path.dirname(out);
  const refused = (items: ReportItem[], message: string): CommandResult => ({ items, payload: null, text: message, reportDir: outDir, document: { file: out }, reached: [stage], exitCode: 1 });

  const baseArg = str(ctx, 'base');
  if (baseArg !== undefined && !(existsSync(resolvePath(ctx, baseArg)) && statSync(resolvePath(ctx, baseArg)).isDirectory())) throw new CliError(CLI_CODES.inputUnreadable, `--base ${baseArg} is not a folder`);
  const wanted = ae.meta.source.base ?? null;
  const base = loadBase(ctx, wanted, baseArg !== undefined ? resolvePath(ctx, baseArg) : path.dirname(aeFile), stage, baseArg !== undefined ? '--base <build-dir>' : 'keep the bundle whole, or pass --base <build-dir>');
  if ('level' in base) return refused([base], base.message);
  const ancestor = base.snapshot.ancestor ?? base.snapshot.doc;

  let next: AeirProject | null = null;
  if (nextFile !== null) {
    const raw = readIr(nextFile, stage);
    const invalid = validate(raw, stage).filter((i) => i.level === 'error');
    if (invalid.length > 0) return refused(invalid, `${display(nextFile, ctx.io.cwd)} does not match the IR schema; run aeb validate ${shellArg(display(nextFile, ctx.io.cwd))}`);
    // a merged document reads as one from After Effects and lint eases on that (P3-36), and next's values are in it: so they are held here, where they are still Claude's (P3-44)
    const unsound = lint(raw, 'ae', { stage }).filter((i) => i.level === 'error');
    if (unsound.length > 0) return refused(unsound, `${display(nextFile, ctx.io.cwd)} does not lint, ${unsound.length} problem(s), the first: ${unsound[0]?.code} ${unsound[0]?.message}; run aeb validate ${shellArg(display(nextFile, ctx.io.cwd))}`);
    try {
      next = prepared(raw);
    } catch (err) {
      if (!(err instanceof BuildError)) throw err;
      return refused([...err.report.filter((i) => i.level === 'error'), item('error', err.code, stage, err.message)], err.message);
    }
  }

  const relativeNext = nextFile === null ? undefined : path.relative(outDir, nextFile).split(path.sep).join('/');
  const { doc, items: rows } = merge(ancestor, ae, next, {
    ...(prefer !== undefined ? { prefer } : {}),
    base: base.snapshot.buildId,
    aeSha256: createHash('sha256').update(readFileSync(aeFile)).digest('hex'),
    ...(relativeNext !== undefined ? { next: relativeNext } : {}),
    removedLayers: base.snapshot.doc.merge?.removedLayers ?? [],
  });
  const invalid = validate(doc, stage).filter((i) => i.level === 'error');
  if (invalid.length > 0) return refused(invalid, `the merged document does not match the IR schema, ${invalid.length} problem(s), the first: ${invalid[0]?.message}`);
  const copied = followAssets(doc, nextFile ?? aeFile, out, ctx.io.cwd);
  writeIr(out, doc);
  const shown = (f: string): string => display(f, ctx.io.cwd);
  const md = path.join(outDir, `${irStem(out)}.merge.md`);
  writeFileSync(md, mergeMarkdown(doc, rows, { ae: shown(aeFile), next: nextFile === null ? null : shown(nextFile) }));

  const name = readBundleManifest(base.bundle)?.manifest.name ?? bundleName(doc.meta.name);
  const baseShown = shown(baseArg !== undefined ? resolvePath(ctx, baseArg) : path.dirname(base.file));
  const count = (level: ReportItem['level']): number => rows.filter((i) => i.level === level).length;
  const said = rows.filter((i) => i.level === 'conflict' || i.level === 'needs-human' || i.level === 'warn').map((i) => `${i.level} ${i.code}${i.at !== undefined ? ` ${i.at}` : ''}: ${i.message}`);
  const lines = [
    `wrote ${shown(out)}`,
    `wrote ${shown(md)}`,
    ...(copied !== null ? [`copied its images to ${shown(copied)}`] : []),
    `${count('conflict')} conflict(s), ${count('needs-human')} for a human, against build ${base.snapshot.buildId}: ${Object.keys(doc.merge?.changed ?? {}).length} changed, ${doc.merge?.humanLayers.length ?? 0} human layer(s), ${doc.merge?.deletedLayers.length ?? 0} deleted, ${doc.merge?.removedLayers.length ?? 0} removed`,
    ...said,
    `next: aeb build ae ${shellArg(shown(out))} --update ${shellArg(baseShown)} -o ${shellArg(shown(nextHandoffDir(ctx.io.cwd, name)))}`,
  ];
  return { items: rows, payload: doc, text: lines.join('\n'), reportDir: outDir, document: { file: out, rewritten: true } };
}
