const F = '/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review17/frozen';
const { findExpected, findSnapshot, readBundleManifest } = await import(`${F}/src/ae/evidence.ts`);
const bundle = process.argv[2];
const m = readBundleManifest(bundle)?.manifest ?? null;
const exp = findExpected(bundle, '01JBSESSI0N000000000000000', m);
console.log('expected:', exp);
console.log('snapshot readEvidence uses:', findSnapshot(bundle, '01JBSESSI0N000000000000000', m, exp));
