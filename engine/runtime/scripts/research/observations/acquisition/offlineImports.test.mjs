import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

test('offline acquisition modules load without the native browser harness', () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', `
    import {registerHooks} from 'node:module';
    registerHooks({resolve(specifier, context, next) {
      if (specifier.endsWith('/nativeBrowserAcceptance.mjs') || specifier === 'playwright') {
        throw Error('offline planning imported ' + specifier);
      }
      return next(specifier, context);
    }});
    for (const name of ['rawObservation', 'conditionObservation', 'resourceConditionObservation']) {
      await import('./' + name + '.mjs');
    }
  `], {cwd: fileURLToPath(new URL('.', import.meta.url)), encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr);
});
