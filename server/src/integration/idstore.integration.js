// Real S3-compatible round trip (SeaweedFS in CI). Skipped unless S3_TEST_ENDPOINT is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import { encryptDocument, decryptDocument } from '../idcrypto.js';

const endpoint = process.env.S3_TEST_ENDPOINT; const skip = endpoint ? false : 'S3_TEST_ENDPOINT not set';

test('S3 store round trip with application-level encryption against a real S3 API', { skip }, async () => {
  const sdk = await import('@aws-sdk/client-s3'); const { createS3Store } = await import('../idstore.js');
  const client = new sdk.S3Client({ region: 'us-east-1', endpoint, forcePathStyle: true });
  const bucket = `maskchat-test-${Date.now()}`;
  await client.send(new sdk.CreateBucketCommand({ Bucket: bucket }));
  const store = createS3Store({ bucket, prefix: 'ids/', client, sdk, sse: 'none' });
  const plain = Buffer.from('%PDF-1.4 integration document');
  await store.put('doc.pdf', encryptDocument(plain, 'integration-secret-key-123'));
  const stored = await store.get('doc.pdf');
  assert.ok(!stored.includes('integration document'), 'object in the bucket must be ciphertext');
  assert.deepEqual(decryptDocument(stored, 'integration-secret-key-123'), plain);
  await store.delete('doc.pdf');
  await assert.rejects(store.get('doc.pdf'), { code: 'ENOENT' });
});
