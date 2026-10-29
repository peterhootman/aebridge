// Drives the MCP dump protocol (src/figma/mcp.ts) for the committed Figma fixture frames.
//
//   node --experimental-strip-types --no-warnings test/fixtures/figma/mcp/capture.ts next <slug> [pasteFile]
//       prints the next step for test/fixtures/figma/mcp/<slug>/ and writes its paste text to pasteFile
//   node --experimental-strip-types --no-warnings test/fixtures/figma/mcp/capture.ts record <slug> <transcript.jsonl>
//       finds the newest use_figma call in a Claude Code transcript whose code is exactly the paste text
//       nextStep asks for (a mistyped paste is refused with the offset of the first difference), and hands the tool result text, verbatim, to recordReply
//   ... capture.ts status
//       nextStep for every frame
//
// Taking the reply from the transcript means no JSON is retyped by hand. Every dump directory is self-contained:
// imageCacheDir is null, so image replies stay as image-<hash>.json and no hash is skipped because another
// frame already cached it.

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { nextStep, recordReply, readDump, coverage, type NextOptions } from '../../../../src/figma/mcp.ts';

export const FILE_KEY = 'CJPPf3LE3pSL703NxzaEV0';

/** slug -> root frame id. Root is the research frame on Page 1; the rest are on the "aebridge fixtures" page
 *  (calibration is the probe P10 blur and shadow fixture, docs/dev-notes/phase1-closeout-calibration.md). */
export const FRAMES: Record<string, string> = {
  root: '1:2',
  'ui-card': '6:5',
  'feature-grid': '7:4',
  motion: '9:4',
  calibration: '55:4',
};

// use_figma refuses a return value above 48,000 bytes (measured by the fixture capture), so a nodes reply is
// held to 40,000 characters (split otherwise) and an image above 34,000 bytes (about 45,400 base64 characters)
// is omitted rather than failing the call.
const PLAN_ARGS = { maxChars: 40000, imageMaxBytes: 34000, rasterIds: [] as string[], rasterScale: 2, includeHidden: true, measureText: true };

const HERE = import.meta.dirname;
export const dirOf = (slug: string): string => path.join(HERE, slug);

export function optsFor(slug: string): NextOptions {
  const root = FRAMES[slug];
  if (!root) throw new Error(`unknown slug ${slug}; one of ${Object.keys(FRAMES).join(', ')}`);
  return { imageCacheDir: null, plan: { fileKey: FILE_KEY, roots: [root], ...PLAN_ARGS } };
}

interface Block { type: string; id?: string; name?: string; input?: { code?: string }; tool_use_id?: string; content?: unknown; is_error?: boolean }

interface Call { code: string; result: string; isError: boolean; id: string }

/** Every use_figma tool_use in the transcript that has a tool_result, oldest first. */
function useFigmaCalls(transcript: string): Call[] {
  const uses = new Map<string, string>();
  const calls: Call[] = [];
  for (const line of readFileSync(transcript, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let o: { message?: { content?: unknown } };
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    const content = o.message?.content;
    if (!Array.isArray(content)) continue;
    for (const b of content as Block[]) {
      if (b.type === 'tool_use' && b.name?.endsWith('__use_figma') && b.id) uses.set(b.id, b.input?.code ?? '');
      if (b.type === 'tool_result' && b.tool_use_id && uses.has(b.tool_use_id)) {
        const c = b.content;
        const text = typeof c === 'string' ? c : Array.isArray(c) ? (c as { type: string; text?: string }[]).filter((x) => x.type === 'text').map((x) => x.text ?? '').join('') : '';
        calls.push({ code: uses.get(b.tool_use_id) as string, result: text, isError: b.is_error === true, id: b.tool_use_id });
      }
    }
  }
  return calls;
}

function summary(slug: string): string {
  const step = nextStep(dirOf(slug), optsFor(slug));
  if (step.op === 'complete') return `${slug}: complete, lost [${step.lost.join(', ')}]`;
  const what = step.op === 'nodes' ? `nodes ${step.ids.join(',')}` : step.op === 'image' ? `image ${step.hash}` : 'plan';
  return `${slug}: next ${what} -> ${path.relative(process.cwd(), step.save)} (${step.chars} chars); remaining nodes ${step.remaining.nodes.length} [${step.remaining.nodes.join(', ')}], images ${step.remaining.images.length}`;
}

const [cmd, slug, extra] = process.argv.slice(2);
if (cmd === 'next' && slug) {
  const step = nextStep(dirOf(slug), optsFor(slug));
  console.log(summary(slug));
  if (step.op !== 'complete' && extra) {
    writeFileSync(extra, step.text);
    console.log(`paste text written to ${extra}`);
  }
} else if (cmd === 'record' && slug && extra) {
  const step = nextStep(dirOf(slug), optsFor(slug));
  if (step.op === 'complete') throw new Error(`${slug} is already complete`);
  const calls = useFigmaCalls(extra);
  if (!calls.length) throw new Error(`no use_figma result in ${extra}`);
  // the newest call that sent exactly this step's paste text (several frames may be driven in one turn)
  const call = [...calls].reverse().find((c) => c.code === step.text) ?? (calls[calls.length - 1] as Call);
  if (call.code !== step.text) {
    // find the first difference so a mistyped paste is easy to locate
    let i = 0;
    while (i < call.code.length && call.code[i] === step.text[i]) i++;
    throw new Error(`the last use_figma code (${call.id}, ${call.code.length} chars) differs from the expected ${step.op} paste text (${step.chars} chars) at offset ${i}: sent ${JSON.stringify(call.code.slice(i, i + 60))}, expected ${JSON.stringify(step.text.slice(i, i + 60))}`);
  }
  if (call.isError) throw new Error(`use_figma returned an error: ${call.result.slice(0, 2000)}`);
  const res = recordReply(dirOf(slug), call.result, { imageCacheDir: null });
  console.log(JSON.stringify({ saved: path.relative(process.cwd(), res.saved), kind: res.kind, duplicate: res.duplicate, items: res.items, replyChars: call.result.length }));
  console.log(summary(slug));
} else if (cmd === 'status') {
  for (const s of Object.keys(FRAMES)) {
    try {
      const st = readDump(dirOf(s));
      const cov = coverage(st, null);
      console.log(`${summary(s)}; files: plan ${st.plan ? 1 : 0}, nodes ${st.nodes.length}, images ${st.images.size}; covered ${cov.covered.length}`);
    } catch (e) {
      console.log(`${s}: ${(e as Error).message}`);
    }
  }
} else {
  console.error('usage: capture.ts next <slug> [pasteFile] | record <slug> <transcript.jsonl> | status');
  process.exit(2);
}
