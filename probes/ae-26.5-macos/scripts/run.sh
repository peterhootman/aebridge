#!/bin/zsh
# run.sh <script.jsx> [appleEventTimeoutSec]
# Lints the file (ES3 guard), then runs it in AE via osascript and WAITS for the AE script to finish.
# No shell alarm: killing osascript does not stop the AE script, and a second DoScriptFile while one runs
# makes AE pop "Attempt was made to run a second script while another script was already running".
S="$1"; T="${2:-3600}"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
if pgrep -f "osascript.*DoScriptFile" >/dev/null; then echo "REFUSED: another DoScriptFile osascript is still running"; exit 3; fi
node "$HERE/lint.mjs" "$S" || exit 2
node "$HERE/lint.mjs" "$HERE/scripts/evidence.jsx" >/dev/null || exit 2
START=$(date +%s.%N)
osascript -e "with timeout of $T seconds" -e "tell application id \"com.adobe.AfterEffects.application\" to DoScriptFile \"$S\"" -e "end timeout"
RC=$?
END=$(date +%s.%N)
printf "rc=%s elapsed=%.1fs script=%s\n" "$RC" "$(echo "$END - $START" | bc)" "$(basename $S)"
exit $RC
