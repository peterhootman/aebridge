import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reachesFigma, systemCaPlan } from './system-ca.ts';
import { aebHome } from '../shared/home.ts';

test('--use-system-ca re-exec: only the commands that reach api.figma.com, once, never when already on', () => {
  const yes = new Set(['--use-system-ca']);
  const no = new Set<string>();
  assert.equal(reachesFigma(['figma', 'fetch', 'K']), true);
  assert.equal(reachesFigma(['import', 'figma', 'u', '--fetch']), true);
  assert.equal(reachesFigma(['import', 'figma', 'dump']), false);
  assert.equal(reachesFigma(['doctor', '--figma']), true);
  assert.equal(systemCaPlan(['figma', 'fetch', 'K'], {}, [], yes), 'reexec');
  assert.equal(systemCaPlan(['figma', 'fetch', 'K'], {}, [], no), 'unsupported');
  assert.equal(systemCaPlan(['figma', 'fetch', 'K'], { AEB_SYSTEM_CA_REEXEC: '1' }, [], yes), 'skip', 'the child never loops');
  assert.equal(systemCaPlan(['figma', 'fetch', 'K'], { NODE_OPTIONS: '--use-system-ca' }, [], yes), 'skip');
  assert.equal(systemCaPlan(['figma', 'fetch', 'K'], {}, ['--use-system-ca'], yes), 'skip');
  assert.equal(systemCaPlan(['figma', 'fetch', 'K'], { AEB_NO_SYSTEM_CA: '1' }, [], yes), 'skip');
  assert.equal(systemCaPlan(['validate', 'x'], {}, [], yes), 'skip');
});

test('aebHome: AEB_HOME, else HOME on POSIX and USERPROFILE on Windows (one ~/.aeb)', () => {
  assert.equal(aebHome({ AEB_HOME: '/a', HOME: '/h' }, 'darwin'), '/a');
  assert.equal(aebHome({ HOME: '/h', USERPROFILE: 'C:\\Users\\p' }, 'darwin'), '/h');
  assert.equal(aebHome({ HOME: '/c/Users/p', USERPROFILE: 'C:\\Users\\p' }, 'win32'), 'C:\\Users\\p');
});
