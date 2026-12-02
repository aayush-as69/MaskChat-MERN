import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createFsStore, createS3Store } from './idstore.js';

test('fs store writes private files, reads them back, refuses overwrite and traversal', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'idstore-'));
  const store = createFsStore(dir);
  await store.put('a.pdf', Buffer.from('hello'));
  assert.equal((await store.get('a.pdf')).toString(), 'hello');
  await assert.rejects(store.put('a.pdf', Buffer.from('again')), /EEXIST/);
  await store.put('../escape.pdf', Buffer.from('x')); // basename-sanitised: stays inside dir
  assert.deepEqual((await fs.readdir(dir)).sort(), ['a.pdf', 'escape.pdf']);
  await store.delete('a.pdf'); await store.delete('missing.pdf');
  await assert.rejects(store.get('a.pdf'), { code: 'ENOENT' });
});

// Minimal fake of the AWS SDK surface the S3 driver uses.
function fakeS3() {
  const objects = new Map(); const calls = [];
  class Cmd { constructor(input) { this.input = input; } }
  const sdk = { PutObjectCommand: class extends Cmd {}, GetObjectCommand: class extends Cmd {}, DeleteObjectCommand: class extends Cmd {} };
  const client = { async send(cmd) {
    calls.push(cmd);
    const { Bucket, Key } = cmd.input;
    if (cmd instanceof sdk.PutObjectCommand) { objects.set(`${Bucket}/${Key}`, cmd.input.Body); return {}; }
    if (cmd instanceof sdk.GetObjectCommand) { const v = objects.get(`${Bucket}/${Key}`); if (!v) { const e = new Error('nope'); e.name = 'NoSuchKey'; throw e; } return { Body: { transformToByteArray: async () => new Uint8Array(v) } }; }
    objects.delete(`${Bucket}/${Key}`); return {};
  } };
  return { sdk, client, objects, calls };
}

test('s3 store uses a prefixed key, server-side encryption and maps missing objects to ENOENT', async () => {
  const f = fakeS3(); const store = createS3Store({ bucket: 'b', prefix: 'ids/', client: f.client, sdk: f.sdk });
  await store.put('../doc.pdf', Buffer.from('secret'));
  assert.ok(f.objects.has('b/ids/doc.pdf'));
  assert.equal(f.calls[0].input.ServerSideEncryption, 'AES256');
  assert.equal((await store.get('doc.pdf')).toString(), 'secret');
  await store.delete('doc.pdf');
  await assert.rejects(store.get('doc.pdf'), { code: 'ENOENT' });
  await store.delete('never-existed.pdf');
});
