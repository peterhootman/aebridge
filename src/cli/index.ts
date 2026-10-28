// The cli module (ARCHITECTURE.md section 4, cli row): node:util parseArgs commands, banners, --json and the
// report writers. bin/aeb.js calls main(argv) from dist/aeb.cjs or, with AEB_DEV=1, from this file.
export { main, commandHelp, globalHelp, parseOptions, normalizeArgv, defaultIo } from './main.ts';
export { COMMANDS, GLOBAL_FLAGS, findCommand, commandName, type CommandSpec, type FlagSpec, type PositionalSpec } from './commands.ts';
export { writeReport, renderReportMd, mergeReport, readReport, banner, exitCodeFor, CliError, CLI_CODES, LEVELS } from './report.ts';
export { renderCommandsDoc, docRows } from './docs.ts';
export { lsRows, formatLs, type LsRow, type LsContentRow, type LsKeyRow, type LsOptions } from './ls.ts';
export { REGISTRY } from './handlers.ts';
export type { Io, CommandContext, CommandResult } from './context.ts';
