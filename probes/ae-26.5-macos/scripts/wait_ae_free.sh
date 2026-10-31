#!/bin/zsh
# polls AE with a trivial AppleEvent until it answers; prints elapsed. `count windows` goes to AE and back, `get version`
# does not: AppleScript answers that one from the app's Info.plist, so it succeeds on an AE that takes no events at all.
START=$(date +%s)
while true; do
  if osascript -e 'with timeout of 5 seconds' -e 'tell application id "com.adobe.AfterEffects.application" to count windows' -e 'end timeout' >/dev/null 2>&1; then
    echo "AE free after $(( $(date +%s) - START )) s"; exit 0
  fi
  if [ $(( $(date +%s) - START )) -gt 1500 ]; then echo "still blocked after 1500 s"; exit 1; fi
  sleep 10
done
