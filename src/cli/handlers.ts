// Which command runs what. Commands whose module is not in this build are registered with their flags (so
// --help and the docs table are complete) and fail with NOT_IMPLEMENTED naming the module and its phase
// (ARCHITECTURE.md section 13).
import { runAeClearLock, runAePin, runAeRun, runProbeIngest, runProbeRun } from './ae.ts';
import { runBuildAe } from './build.ts';
import type { CommandContext, Handler } from './context.ts';
import { runDiff } from './diff.ts';
import { runDoctor } from './doctor.ts';
import { runAeIngest, runEvidenceIngest } from './evidence.ts';
import { extractorPresent, runFigmaFetch, runFigmaLedger, runFigmaMcp } from './figma.ts';
import { runFontsDoctor } from './fonts.ts';
import { runImportFigma, runImportLottie, runImportPng, runImportSvg } from './import.ts';
import { runLs } from './ls.ts';
import { runMerge } from './merge.ts';
import { newestRun, runMotionBake, runMotionRun, runMotionUnbake, runMotionVerify } from './motion.ts';
import { CLI_CODES, CliError } from './report.ts';
import { runPreview, runRender, runVerify } from './render.ts';
import { runValidate } from './validate.ts';

export interface Registration {
  handler: Handler;
  /** One line for --help: what runs, or what is missing. */
  status: string;
  /** False when the module the command needs is absent from this build (checked at call time). */
  available: () => boolean;
}

function missing(needs: string, phase: string): Registration {
  const status = `not implemented in this build: needs ${needs} (${phase}, ARCHITECTURE.md section 13)`;
  return {
    available: () => false,
    status,
    handler: (ctx: CommandContext) => {
      throw new CliError(CLI_CODES.notImplemented, `aeb ${ctx.name} is ${status}`);
    },
  };
}

const ready = (handler: Handler, status = 'available', available: () => boolean = () => true): Registration => ({ handler, status, available });

export const REGISTRY: Readonly<Record<string, Registration>> = {
  'figma fetch': ready(runFigmaFetch, 'available (src/figma fetch: REST with the ledgered Tier 1 budget; needs FIGMA_TOKEN or ~/.aeb/token)'),
  'figma ledger': ready(runFigmaLedger, 'available (src/figma ledger, ~/.aeb/figma-ledger.json)'),
  'figma mcp': ready(runFigmaMcp, 'available (src/figma/mcp.ts: mcpScript, nextStep, recordReply over src/figma/extract.plugin.js)', extractorPresent),
  'import figma': ready(runImportFigma, 'available (src/figma normalize and importFigma; --outline-missing, --rasters and --hard-wrap report FLAG_NOT_SUPPORTED or HARD_WRAP_SKIPPED, and --fallback svg works on MCP dumps only)'),
  'import figma-motion': missing('keyframes, which a saved get_motion_context dump does not hold: it is CSS and motion.dev snippets (test/fixtures/figma/README.md)', 'cut from Phase 3 by P3-20'),
  'import svg': ready(runImportSvg, 'available (src/svg importSvg)'),
  'import lottie': ready(runImportLottie, 'available (src/lottie importLottieWithFiles)'),
  'import png': ready(runImportPng, 'available (one footage layer plus the reference plate, through src/svg importSvg)'),
  'fonts doctor': ready(runFontsDoctor, 'available (src/fonts doctor)'),
  validate: ready(runValidate),
  ls: ready(runLs, 'available (src/motion ls: selector paths, contents indexes and keyed tracks)'),
  'motion run': ready(runMotionRun, 'available (src/motion runScript; a .ts script needs Node 22.13, a .js one does not)'),
  'motion unbake': ready(runMotionUnbake, 'available (src/motion unbake)'),
  'motion bake': ready(runMotionBake, 'available (src/motion bake)'),
  'motion verify': ready(runMotionVerify, 'available (src/motion checkEases over the export a run of aeb-export.jsx left)'),
  render: ready(runRender, 'available (src/lottie project, src/render renderFrames on skottie-native, canvaskit or the browser, sheet, gif, mp4 and compare; --tint-substituted is not implemented and says so)'),
  preview: ready(runPreview, 'available (src/render previewHtml and serve)'),
  verify: ready(runVerify, 'available (src/render compare against a Figma PNG or AE evidence frames)'),
  'build ae': ready(runBuildAe, 'available (src/build buildAe; --update, --keyed, --single-file and --allow-raw are not supported yet)'),
  'ae run': ready(runAeRun, 'available on a Mac with After Effects (src/ae run: parse gate, one script at a time, section 6.10)'),
  'ae clear-lock': ready(runAeClearLock, 'available (src/ae clearLaunchLock: launches nothing)'),
  'ae pin': ready(runAePin, 'available (src/ae pin: launches nothing)'),
  'ae ingest': ready((ctx) => runAeIngest(ctx, newestRun), 'available (src/roundtrip: the .aep folder channel through src/ae/rifx.ts, JSON or pasted pages, typed by ingestExport)'),
  'evidence ingest': ready(runEvidenceIngest, 'available (src/ae readEvidence, frames compared with the preview through src/render compare)'),
  merge: ready(runMerge, 'available (src/roundtrip merge over the snapshot of the ae document\'s build; --keyed add is refused, P3-20)'),
  diff: ready(runDiff),
  'probe run': ready(runProbeRun, 'available on a Mac with After Effects (src/ae probe)'),
  'probe ingest': ready(runProbeIngest, 'available (src/ae probe ingest: cross-checks calibration.json and matchnames.json against the committed results)'),
  doctor: ready(runDoctor),
};
