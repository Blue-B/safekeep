const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const { encryptData, encryptSyncEnvelope, generateLegacyEncryptionKey } = require('../crypto.js');

(async () => {
  const accountEmail = 'blue-b@github.com';
  const passphrase = 'correct horse battery staple';
  const remoteSessions = [{ id: 'remote-1', accountEmail, tabs: [], windows: [], createdAt: new Date().toISOString() }];
  let remoteContent = await encryptSyncEnvelope(remoteSessions, passphrase);
  const store = { githubToken: 'ghp_test', encryptionKey: passphrase, maxSessions: 20 };
  let patchCount = 0;
  let truncate = false;

  const storage = {
    async get(keys) {
      if (typeof keys === 'string') return { [keys]: store[keys] };
      if (Array.isArray(keys)) return Object.fromEntries(keys.map(key => [key, store[key]]));
      return { ...keys, ...Object.fromEntries(Object.keys(keys || {}).filter(key => key in store).map(key => [key, store[key]])) };
    },
    async set(values) { Object.assign(store, values); },
    async remove(keys) { for (const key of [].concat(keys)) delete store[key]; }
  };
  const event = { addListener() {} };
  const context = vm.createContext({
    atob,
    btoa,
    console: { log() {}, error() {} },
    crypto: webcrypto,
    fetch: async (url, options = {}) => {
      if (url.endsWith('/user')) return new Response(JSON.stringify({ login: 'blue-b', email: null }), { status: 200 });
      if (url.endsWith('/gists?per_page=100')) {
        return new Response(JSON.stringify([{ id: 'gist-1', updated_at: new Date().toISOString(), files: { 'tab-sessions.json': {} } }]), { status: 200 });
      }
      if (url.endsWith('/gists/gist-1') && (!options.method || options.method === 'GET')) {
        const file = truncate
          ? { content: remoteContent.slice(0, 10), truncated: true, raw_url: 'https://gist.githubusercontent.com/raw/full' }
          : { content: remoteContent };
        return new Response(JSON.stringify({ files: { 'tab-sessions.json': file } }), { status: 200 });
      }
      if (url === 'https://gist.githubusercontent.com/raw/full') return new Response(remoteContent, { status: 200 });
      if (url.endsWith('/gists/gist-1') && options.method === 'PATCH') {
        patchCount++;
        return new Response(JSON.stringify({ id: 'gist-1' }), { status: 200 });
      }
      throw new Error(`Unexpected request: ${options.method || 'GET'} ${url}`);
    },
    importScripts() {
      vm.runInContext(fs.readFileSync(require.resolve('../crypto.js'), 'utf8'), context);
    },
    Response,
    TextDecoder,
    TextEncoder,
    setTimeout,
    clearTimeout,
    chrome: {
      storage: { local: storage },
      alarms: { onAlarm: event, create() {}, clear: async () => true },
      runtime: { onMessage: event, onInstalled: event, onStartup: event },
      tabs: {},
      windows: {}
    }
  });

  const source = `${fs.readFileSync(require.resolve('../background.js'), 'utf8')}\n` +
    'globalThis.__test = { getGistId, loadSessionsFromGitHubGist, saveToGitHubGist };';
  vm.runInContext(source, context);

  const discovered = await context.__test.getGistId(accountEmail, store.githubToken);
  assert.equal(discovered, 'gist-1');
  assert.equal(store.gistIds[accountEmail], 'gist-1');

  const loaded = await context.__test.loadSessionsFromGitHubGist();
  assert.deepEqual(JSON.parse(JSON.stringify(loaded.sessions)), remoteSessions);

  // Gist API가 1MB 넘는 파일을 잘라 주면 raw_url에서 전체를 받아야 한다.
  truncate = true;
  const fromRaw = await context.__test.loadSessionsFromGitHubGist();
  assert.deepEqual(JSON.parse(JSON.stringify(fromRaw.sessions)), remoteSessions);
  truncate = false;

  store.vaultKey = 'legacy-device-key';
  store.encryptionKey = 'new migration passphrase';
  remoteContent = await encryptData(remoteSessions, await generateLegacyEncryptionKey(store.vaultKey));
  const migrated = await context.__test.loadSessionsFromGitHubGist();
  assert.deepEqual(JSON.parse(JSON.stringify(migrated.sessions)), remoteSessions);

  delete store.vaultKey;
  remoteContent = await encryptSyncEnvelope(remoteSessions, passphrase);
  store.encryptionKey = 'wrong passphrase';
  const saved = await context.__test.saveToGitHubGist({ ...remoteSessions[0], id: 'new' }, accountEmail);
  assert.equal(saved, false);
  assert.equal(store.syncError, 'syncPassphraseMismatch');
  assert.equal(patchCount, 0);

  console.log('sync flow self-check passed');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
