// The machine-wide launch lock does not move with AEB_HOME or HOME (6.10 rule 2): two launchers with different AEB_HOME
// values must find the same lock. The lock under AEB_HOME (where earlier builds kept it) is still read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { defaultLockFile, launchLockHome, legacyLockFile } from './launch.ts';

test('the launch lock lives under the account home, whatever AEB_HOME and HOME say', () => {
  const saved = { AEB_HOME: process.env.AEB_HOME, HOME: process.env.HOME };
  try {
    process.env.AEB_HOME = '/tmp/somewhere-else';
    process.env.HOME = '/tmp/another-home';
    assert.equal(launchLockHome(), os.userInfo().homedir);
    assert.equal(defaultLockFile(), path.join(os.userInfo().homedir, '.aeb', 'launch.lock'));
    assert.equal(legacyLockFile({ AEB_HOME: '/tmp/somewhere-else' }), path.join('/tmp/somewhere-else', '.aeb', 'launch.lock'));
    assert.equal(legacyLockFile({ AEB_HOME: os.userInfo().homedir }), null, 'no second lock when the two agree');
  } finally {
    if (saved.AEB_HOME === undefined) delete process.env.AEB_HOME;
    else process.env.AEB_HOME = saved.AEB_HOME;
    process.env.HOME = saved.HOME as string;
  }
});
