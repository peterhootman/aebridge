#!/bin/bash
# Every gate on the frozen copy of 53b5622, one at a time, each to its own log, then the 90 sabotages. Launches no After Effects.
REPO=/Users/peterhootman/Apps_Claude/aebridge; R=/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/gateD; F=$R/frozen; G=$R/gates; cd $F
N="node --experimental-strip-types --no-warnings"
sums() { find dist runtime/dist src/figma/extract.plugin.js -type f | sort | xargs shasum; }
npm run build > $G/1-build.log 2>&1; echo "exit $?" >> $G/1-build.log
git status --short dist runtime/dist src/figma/extract.plugin.js > $G/1-build.status
/usr/bin/time -p npm run check > $G/2-check.log 2>&1; echo "exit $?" >> $G/2-check.log
sums > $G/3-sums-a.txt
npm run build > $G/3-build2.log 2>&1; echo "exit $?" >> $G/3-build2.log
sums > $G/3-sums-b.txt
(cd $REPO && sums) > $G/3-sums-tree.txt
npm run typecheck:extract > $G/4-extract.log 2>&1; echo "exit $?" >> $G/4-extract.log
$N test/motion/build-ease-matrix.ts --check > $G/5-matrix.log 2>&1; echo "exit $?" >> $G/5-matrix.log
$N test/fixtures/ir/build-motion-example.ts --check > $G/6-example.log 2>&1; echo "exit $?" >> $G/6-example.log
/usr/bin/time -p $N test/roundtrip/harness-gate.ts > $G/7-harness.log 2>&1; echo "exit $?" >> $G/7-harness.log
/usr/bin/time -p $N test/roundtrip/blind-full.ts > $G/8-blind.log 2>&1; echo "exit $?" >> $G/8-blind.log
ln -s $REPO/.aeb $F/.aeb
$N test/roundtrip/control-handoff.ts > $G/9-control.log 2>&1; echo "exit $?" >> $G/9-control.log
$R/identity.sh > $G/10-identity.log 2>&1; echo "exit $?" >> $G/10-identity.log
rm $F/.aeb
git status --short > $G/11-frozen-status.txt
echo done > $G/DONE
cd $R/sab && NOGATES=1 /usr/bin/time -p python3 -I drive.py 2 > drive.log 2>&1; echo "exit $?" >> drive.log
python3 -I summarize.py > summarize.log 2>&1; echo "exit $?" >> summarize.log
