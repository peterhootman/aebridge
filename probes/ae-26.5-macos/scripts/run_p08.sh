#!/bin/zsh
# gated payload runs, strictly one osascript at a time; next size only if the previous size's slowest method stayed under the threshold
HERE="$(cd "$(dirname "$0")/.." && pwd)"; cd "$HERE"
LOG=results/p08_timing.txt; : > $LOG
one() { # one <scriptBase> -> prints wall seconds (integer); aborts the whole runner on failure
  local base=$1 s=$(date +%s.%N)
  ./scripts/run.sh "$HERE/scripts/$base.jsx" 3600 | grep -v "lint ok" >&2
  local rc=${pipestatus[1]}
  local e=$(echo "$(date +%s.%N) - $s" | bc); echo "$base wall=${e}s rc=$rc" >> $LOG
  if [ $rc -ne 0 ] || [ ! -f "results/$base.aep" ]; then echo "ABORT: $base failed (rc=$rc, aep present: $([ -f results/$base.aep ] && echo yes || echo no))" >&2; echo "ABORT" >> $LOG; exit 9; fi
  node extract.mjs $base 2>&1 | tail -1 >&2
  echo ${e%.*}
}
runv() { local v=$1 worst=0 w; for m in eval evalfile inc; do w=$(one p08_${m}_$v) || exit 9; [ ${w:-0} -gt $worst ] && worst=$w; done; echo $worst; }
one p08_inc_none >/dev/null || exit 9
one p08_misc >/dev/null || exit 9
w1=$(runv 1mb) || exit 9; echo "1mb worst=${w1}s" | tee -a $LOG
w5=$(runv 5mb) || exit 9; echo "5mb worst=${w5}s" | tee -a $LOG
w5o=$(runv 5mb_oneline) || exit 9; echo "5mb_oneline worst=${w5o}s" | tee -a $LOG
if [ "$w5" -lt 20 ]; then w20=$(runv 20mb) || exit 9; echo "20mb worst=${w20}s" | tee -a $LOG; else echo "20mb SKIPPED: 5mb took ${w5}s (>=20s), extrapolated ~$((w5*4))s" | tee -a $LOG; w20=999; fi
if [ "$w20" -lt 60 ]; then w50=$(runv 50mb) || exit 9; echo "50mb worst=${w50}s" | tee -a $LOG; else echo "50mb SKIPPED: 20mb took ${w20}s (>=60s), extrapolated ~$((w20*5/2))s" | tee -a $LOG; fi
echo "=== timing log"; cat $LOG
