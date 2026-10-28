#!/bin/zsh
# runs the remaining probes strictly one at a time; aborts on the first failure so nothing queues up behind a modal
HERE="$(cd "$(dirname "$0")/.." && pwd)"; cd "$HERE"
./scripts/run_p08.sh || { echo "p08 runner aborted"; exit 9; }
for p in p09_throughput p10_trackmatte p11_svg p12_misc; do
  ./scripts/run.sh "$HERE/scripts/$p.jsx" 3600 | grep -v "lint ok"; rc=${pipestatus[1]}
  if [ $rc -ne 0 ] || [ ! -f "results/$p.aep" ]; then echo "ABORT at $p (rc=$rc, aep=$([ -f results/$p.aep ] && echo yes || echo no))"; exit 9; fi
  node extract.mjs $p | tail -2
done
echo "ALL DONE"
