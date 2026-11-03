import { readFileSync } from 'node:fs';
const F = '/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review17/frozen';
const { TOKEN_HEAD, TOKEN_SOURCE } = await import(`${F}/src/ir/ids.ts`);
const b = /AEB\.TOKEN_RE = \/(.*)\/;/.exec(readFileSync(`${F}/runtime/src/builder/00-prelude.jsx`, 'utf8'))?.[1];
const x = /AEB\.X\.TOKEN_RE = \/(.*)\/;/.exec(readFileSync(`${F}/runtime/src/export/00-prelude.jsx`, 'utf8'))?.[1];
console.log('builder == TOKEN_HEAD:', b === TOKEN_HEAD.source, '| exporter == TOKEN_SOURCE:', x === TOKEN_SOURCE);
