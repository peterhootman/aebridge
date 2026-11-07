#!/bin/bash
# The identity check again, against baselines rebuilt from git (the old copy was emptied by the temp cleaner). Launches nothing.
R=/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/gateD; F=$R/frozen
ln -s /Users/peterhootman/Apps_Claude/aebridge/.aeb $F/.aeb
$R/identity-573705b.sh > $R/gates/10b-identity-573705b.log 2>&1; echo "exit $?" >> $R/gates/10b-identity-573705b.log
$R/identity-a2e8151.sh > $R/gates/10c-identity-a2e8151.log 2>&1; echo "exit $?" >> $R/gates/10c-identity-a2e8151.log
rm $F/.aeb
(cd $F && git status --short) > $R/gates/11b-frozen-status.txt
echo done > $R/gates/DONE-identity
