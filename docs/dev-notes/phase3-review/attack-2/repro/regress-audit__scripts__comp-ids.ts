import { readFileSync, readdirSync } from 'node:fs';
const F = '/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review17/frozen';
const { TOKEN_HEAD } = await import(`${F}/src/ir/ids.ts`);
const RE = new RegExp(`^(?:${TOKEN_HEAD.source.slice(1)})$`);
for (const f of readdirSync(`${F}/test/fixtures/ir`).filter((x) => x.endsWith('.aeir.json'))) {
  const d = JSON.parse(readFileSync(`${F}/test/fixtures/ir/${f}`, 'utf8'));
  const bad = d.comps.map((c: { id: string }) => c.id).filter((id: string) => !RE.test(`aeb:${id}`));
  console.log(f, d.comps.length, 'comps;', bad.length ? `NOT TOKENS: ${bad.join(', ')}` : 'all comp ids hold to the grammar');
}
