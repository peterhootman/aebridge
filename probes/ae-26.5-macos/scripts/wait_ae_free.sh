#!/bin/zsh
# polls AE with a trivial AppleEvent (5 s alarm) until it answers; prints elapsed
START=$(date +%s)
while true; do
  if perl -e 'alarm 5; exec @ARGV' osascript -e 'tell application id "com.adobe.AfterEffects.application" to get version' >/dev/null 2>&1; then
    echo "AE free after $(( $(date +%s) - START )) s"; exit 0
  fi
  if [ $(( $(date +%s) - START )) -gt 1500 ]; then echo "still blocked after 1500 s"; exit 1; fi
  sleep 10
done
