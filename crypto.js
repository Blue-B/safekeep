(() => {
const PBKDF2_ITERATIONS = 310000;
const SYNC_FORMAT = 'tabvault-encrypted';
const SYNC_FORMAT_VERSION = 2;

function bytesToBase64(bytes) {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

function base64ToBytes(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

async function generateLegacyEncryptionKey(baseKey) {
  const data = new TextEncoder().encode(baseKey + 'tab-saver-salt');
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)));
}

async function deriveEncryptionKey(passphrase, salt, iterations = PBKDF2_ITERATIONS) {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material,
    256
  );
  return new Uint8Array(bits);
}

async function encryptData(data, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cryptoKey = await crypto.subtle.importKey('raw', new Uint8Array(key), { name: 'AES-GCM' }, false, ['encrypt']);
  const plaintext = new TextEncoder().encode(JSON.stringify(data));
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, cryptoKey, plaintext));
  const combined = new Uint8Array(iv.length + encrypted.length);
  combined.set(iv);
  combined.set(encrypted, iv.length);
  return bytesToBase64(combined);
}

async function decryptData(encryptedData, key) {
  const combined = base64ToBytes(encryptedData);
  const iv = combined.slice(0, 12);
  const encrypted = combined.slice(12);
  const cryptoKey = await crypto.subtle.importKey('raw', new Uint8Array(key), { name: 'AES-GCM' }, false, ['decrypt']);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, cryptoKey, encrypted);
  try {
    return JSON.parse(new TextDecoder().decode(plaintext));
  } catch (error) {
    throw new Error('복호화된 데이터가 올바른 JSON이 아닙니다', { cause: error });
  }
}

async function encryptSyncEnvelope(data, passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveEncryptionKey(passphrase, salt);
  return JSON.stringify({
    format: SYNC_FORMAT,
    version: SYNC_FORMAT_VERSION,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: PBKDF2_ITERATIONS, salt: bytesToBase64(salt) },
    cipher: { name: 'AES-GCM', data: await encryptData(data, key) }
  });
}

async function decryptSyncEnvelope(envelope, passphrase) {
  if (envelope?.format !== SYNC_FORMAT || envelope.version !== SYNC_FORMAT_VERSION) {
    throw new Error('지원하지 않는 암호화 형식입니다');
  }
  const iterations = envelope.kdf?.iterations;
  if (!Number.isInteger(iterations) || iterations < 100000 || iterations > 1000000) {
    throw new Error('유효하지 않은 PBKDF2 반복 횟수입니다');
  }
  if (!envelope.kdf?.salt || !envelope.cipher?.data) {
    throw new Error('암호화 데이터가 손상되었습니다');
  }
  const key = await deriveEncryptionKey(passphrase, base64ToBytes(envelope.kdf.salt), iterations);
  return decryptData(envelope.cipher.data, key);
}

globalThis.SafekeepCrypto = {
  decryptData,
  decryptSyncEnvelope,
  encryptData,
  encryptSyncEnvelope,
  generateLegacyEncryptionKey
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = globalThis.SafekeepCrypto;
}
})();
