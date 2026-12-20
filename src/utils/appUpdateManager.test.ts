import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isUpdateAvailable,
  buildCacheBustUrl,
  shouldAllowAutoReload,
  isChunkLoadErrorMessage,
} from './appUpdateManager';

function createMemoryStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
  };
}

test('isUpdateAvailable detects changed builds while ignoring dev and empty values', () => {
  assert.equal(isUpdateAvailable('abc1234-1', 'def5678-2'), true);
  assert.equal(isUpdateAvailable('abc1234-1', 'abc1234-1'), false);
  assert.equal(isUpdateAvailable('dev', 'def5678-2'), false);
  assert.equal(isUpdateAvailable('abc1234-1', 'dev'), false);
  assert.equal(isUpdateAvailable('abc1234-1', null), false);
  assert.equal(isUpdateAvailable('', 'def5678-2'), false);
});

test('shouldAllowAutoReload prevents duplicate-build and rapid cooldown loops', () => {
  const emptyStorage = createMemoryStorage();
  assert.equal(shouldAllowAutoReload('build-2', emptyStorage, 100_000, 60_000), true);

  const sameBuildStorage = createMemoryStorage({
    mitrixo_auto_update_build: 'build-2',
    mitrixo_auto_update_at: '1000',
  });
  assert.equal(shouldAllowAutoReload('build-2', sameBuildStorage, 200_000, 60_000), false);

  const cooldownStorage = createMemoryStorage({
    mitrixo_auto_update_build: 'build-1',
    mitrixo_auto_update_at: '100000',
  });
  assert.equal(shouldAllowAutoReload('build-2', cooldownStorage, 130_000, 60_000), false);
  assert.equal(shouldAllowAutoReload('build-2', cooldownStorage, 170_000, 60_000), true);
  assert.equal(shouldAllowAutoReload('build-2', null, 170_000, 60_000), false);
});

test('buildCacheBustUrl adds or replaces _v while preserving path, query params, and hash', () => {
  assert.equal(
    buildCacheBustUrl('https://admin.inzanathletics.com/clients?tab=active&sw_reloaded=24#top', 'm9z1a'),
    '/clients?tab=active&_v=m9z1a#top'
  );
  assert.equal(
    buildCacheBustUrl('/attendance?_v=old123&branch=1', 'new456'),
    '/attendance?_v=new456&branch=1'
  );
  assert.equal(buildCacheBustUrl('/', 'xyz'), '/?_v=xyz');
});

test('isChunkLoadErrorMessage identifies Safari, Chrome, Firefox, and MIME chunk errors without false positives', () => {
  assert.equal(isChunkLoadErrorMessage('Importing a module script failed.'), true);
  assert.equal(
    isChunkLoadErrorMessage('Failed to fetch dynamically imported module: https://admin.inzanathletics.com/assets/Clients-r3-123.js'),
    true
  );
  assert.equal(isChunkLoadErrorMessage('error loading dynamically imported module'), true);
  assert.equal(isChunkLoadErrorMessage('Expected a JavaScript-or-Wasm module script but the server responded with a MIME type of "text/html".'), true);
  assert.equal(isChunkLoadErrorMessage('Module export is undefined'), true);
  assert.equal(isChunkLoadErrorMessage('Loading chunk 42 failed.'), true);
  assert.equal(isChunkLoadErrorMessage('TypeError: Cannot read properties of null (reading \'price\')'), false);
  assert.equal(isChunkLoadErrorMessage(''), false);
});
