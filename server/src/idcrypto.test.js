import test from 'node:test';
import assert from 'node:assert/strict';
import { encryptDocument, decryptDocument } from './idcrypto.js';

const plain = Buffer.from('%PDF-1.4 fake document bytes');
test('round trip with a key; ciphertext hides the plaintext', () => {
  const enc = encryptDocument(plain, 'unit-test-secret-key-1');
  assert.notDeepEqual(enc, plain); assert.ok(!enc.includes('fake document'));
  assert.deepEqual(decryptDocument(enc, 'unit-test-secret-key-1'), plain);
});
test('wrong key or tampering fails loudly', () => {
  const enc = encryptDocument(plain, 'key-one-key-one-key');
  assert.throws(() => decryptDocument(enc, 'key-two-key-two-key'));
  const bad = Buffer.from(enc); bad[bad.length - 1] ^= 1;
  assert.throws(() => decryptDocument(bad, 'key-one-key-one-key'));
});
test('no key stores plaintext and legacy plaintext still reads', () => {
  assert.deepEqual(encryptDocument(plain, ''), plain);
  assert.deepEqual(decryptDocument(plain, 'any-key-any-key-any'), plain);
});
