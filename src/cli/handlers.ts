// Which command runs what. Commands whose module is not in this build are registered with their flags (so
// --help and the docs table are complete) and fail with NOT_IMPLEMENTED naming the module and its phase
// (ARCHITECTURE.md section 13).
import { runAeRun, runProbeIngest, runProbeRun } from './ae.ts';
import { runBuildAe } from './build.ts';
import type { CommandContext, Handler } from './context.ts';
import { runDiff } from './diff.ts';
import { runDoctor } from './doctor.ts';
import { runAeIngest, runEvidenceIngest } from './evidence.ts';
import { extractorPresent, runFigmaMcp } from './figma-mcp.ts';
import { runLs } from './ls.ts';
import { CLI_CODES, CliError } from './report.ts';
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
  'figma fetch': missing('the Figma REST client (src/figma fetch)', 'Phase 1'),
  'figma ledger': missing('the budget ledger (src/figma)', 'Phase 1'),
  'figma mcp': ready(runFigmaMcp, 'prints the paste text once src/figma/extract.plugin.js is committed (Phase 1); --next needs src/figma (Phase 1)', extractorPresent),
  'import figma': missing('normalize and importFigma (src/figma)', 'Phase 1'),
  'import figma-motion': missing('importMotion (src/figma)', 'Phase 3'),
  'import svg': missing('importSvg (src/svg)', 'Phase 1'),
  'import lottie': missing('importLottie (src/lottie)', 'Phase 1'),
  'import png': missing('the PNG importer (src/figma reference plate)', 'Phase 1'),
  'fonts doctor': missing('doctor (src/fonts)', 'Phase 1'),
  validate: ready(runValidate),
  ls: ready(runLs, 'available (the CLI listing; motion.ls takes over the selector grammar in Phase 2)'),
  'motion run': missing('runScript (src/motion)', 'Phase 2'),
  'motion unbake': missing('unbake (src/motion)', 'Phase 2'),
  render: missing('the Lottie projection (src/lottie) and renderFrames (src/render)', 'Phase 1'),
  preview: missing('previewHtml and serve (src/render)', 'Phase 1'),
  verify: missing('compare (src/render)', 'Phase 1 for figma, Phase 2 for ae'),
  'build ae': ready(runBuildAe, 'available (src/build buildAe; --update, --keyed, --single-file and --allow-raw are not supported yet)'),
  'ae run': ready(runAeRun, 'available on a Mac with After Effects (src/ae run: parse gate, one script at a time, section 6.10)'),
  'ae ingest': ready(runAeIngest, 'partial: decodes the .aep folder channel through src/ae/rifx.ts; typing into an IR needs roundtrip.readExport (Phase 3)'),
  'evidence ingest': ready(runEvidenceIngest, 'available (src/ae readEvidence; the frame compare against the preview needs src/render, Phase 1)'),
  merge: missing('merge (src/roundtrip)', 'Phase 3'),
  diff: ready(runDiff),
  'probe run': ready(runProbeRun, 'available on a Mac with After Effects (src/ae probe)'),
  'probe ingest': ready(runProbeIngest, 'available (src/ae probe ingest: cross-checks calibration.json and matchnames.json against the committed results)'),
  doctor: ready(runDoctor),
};
