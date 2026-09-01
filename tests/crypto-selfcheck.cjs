const assert = require('node:assert/strict');
const {
  decryptData,
  decryptSyncEnvelope,
  encryptData,
  encryptSyncEnvelope,
  generateLegacyEncryptionKey
} = require('../crypto.js');

(async () => {
  const sessions = [{ id: 'session-1', tabs: [{ title: 'Example', url: 'https://example.com' }] }];
  const encrypted = await encryptSyncEnvelope(sessions, 'correct horse battery staple');
  const envelope = JSON.parse(encrypted);

  assert.equal(envelope.format, 'tabvault-encrypted');
  assert.equal(envelope.version, 2);
  assert.deepEqual(await decryptSyncEnvelope(envelope, 'correct horse battery staple'), sessions);
  await assert.rejects(() => decryptSyncEnvelope(envelope, 'wrong passphrase'));

  const secondEnvelope = JSON.parse(await encryptSyncEnvelope(sessions, 'correct horse battery staple'));
  assert.notEqual(secondEnvelope.kdf.salt, envelope.kdf.salt);
  assert.notEqual(secondEnvelope.cipher.data, envelope.cipher.data);

  const legacyKey = await generateLegacyEncryptionKey('legacy-key');
  const legacyCiphertext = await encryptData(sessions, legacyKey);
  assert.deepEqual(await decryptData(legacyCiphertext, legacyKey), sessions);

  const invalidEnvelope = structuredClone(envelope);
  invalidEnvelope.kdf.iterations = 1;
  await assert.rejects(() => decryptSyncEnvelope(invalidEnvelope, 'correct horse battery staple'));

  console.log('crypto self-check passed');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
