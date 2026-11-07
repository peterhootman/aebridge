#!/bin/bash
# The byte identity of the stage: IR from aeb motion run on three documents, the matrix check, and aeb motion verify on six exports, baseline against repo. Launches nothing.
P=/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/gateD/id-573705b
BASE=/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/gateD/base-573705b
REPO=/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/gateD/frozen
mkdir -p $P/id
for side in base new; do
  T=$BASE; [ $side = new ] && T=$REPO
  D=$P/id/$side; mkdir -p $D/work $D/motion $D/home; cd $D
  export AEB_HOME=$D/home/.aeb HOME=$D/home
  cp $REPO/test/motion/example.ts $REPO/test/motion/text-reveal.js $REPO/test/motion/ui-card-entrance.js motion/
  cp $REPO/test/fixtures/ir/motion-example.aeir.json work/scene.aeir.json
  node $T/bin/aeb.js motion run motion/example.ts --scene work/scene.aeir.json -o work/example.aeir.json > example.out 2> example.err; echo "example exit $?" >> exits.txt
  node $T/bin/aeb.js motion run motion/text-reveal.js --scene work/scene.aeir.json -o work/reveal.aeir.json > reveal.out 2> reveal.err; echo "reveal exit $?" >> exits.txt
  node $T/bin/aeb.js import figma $REPO/test/fixtures/figma/mcp/ui-card --source mcp -o work/ui-card.aeir.json > card.out 2> card.err; echo "ui-card import exit $?" >> exits.txt
  # an import carries a clock and its tree's font path, so both trees run the script on one scene, the baseline's
  mv work/ui-card.aeir.json work/ui-card.own.aeir.json; cp $P/id/base/work/ui-card.own.aeir.json work/ui-card.aeir.json
  node $T/bin/aeb.js motion run motion/ui-card-entrance.js --scene work/ui-card.aeir.json -o work/ui-card-entrance.aeir.json > entrance.out 2> entrance.err; echo "entrance exit $?" >> exits.txt
  (cd $T && node --experimental-strip-types --no-warnings test/motion/build-ease-matrix.ts --check) > $D/matrix.txt 2>&1; echo "matrix exit $?" >> exits.txt
  cd $REPO
  for b in motion-example-80 ease-matrix-80 reveal-80 ui-card-80 last-xc-02 final-expr-03; do
    node $T/bin/aeb.js motion verify handoff/$b -o $D/v/$b > $D/$b.out 2> $D/$b.err; echo "$b exit $?" >> $D/exits.txt
    sed -i '' "s#$D#<D>#g" $D/$b.out $D/$b.err
  done
done
cd $P/id
echo "--- exits"; diff base/exits.txt new/exits.txt && echo same; cat new/exits.txt
for f in work/example.aeir.json work/reveal.aeir.json work/ui-card-entrance.aeir.json; do cmp base/$f new/$f && echo "identical: $f $(wc -c < new/$f) bytes"; done
echo "import of UI Card, lines that differ other than the clock and the font path: $(diff base/work/ui-card.own.aeir.json new/work/ui-card.own.aeir.json | grep '^[<>]' | grep -vE '"created":|/dist/fonts/vendor/' | wc -l)"
for f in example reveal entrance card; do diff base/$f.out new/$f.out > /dev/null && echo "stdout identical: $f"; diff base/$f.err new/$f.err > /dev/null && echo "stderr identical: $f"; done
cat new/matrix.txt
for b in motion-example-80 ease-matrix-80 reveal-80 ui-card-80 last-xc-02 final-expr-03; do diff base/$b.out new/$b.out > /dev/null && diff base/$b.err new/$b.err > /dev/null && echo "printed lines identical: $b ($(cat new/$b.out new/$b.err | wc -l) lines)"; cmp base/v/$b/ease-check.json new/v/$b/ease-check.json >/dev/null 2>&1 || node -e '
const fs=require("fs");const a=JSON.parse(fs.readFileSync(process.argv[1]));const b=JSON.parse(fs.readFileSync(process.argv[2]));delete a.export;delete b.export;console.log(process.argv[3],"ease-check same but for the export path:",JSON.stringify(a)===JSON.stringify(b))' base/v/$b/ease-check.json new/v/$b/ease-check.json $b; done
