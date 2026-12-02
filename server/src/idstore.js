import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';

// Storage for uploaded verification documents. Two drivers share one interface so call sites never touch the disk or S3 directly:
//   fs  - a private local directory (default). Needs a persistent volume in production.
//   s3  - any S3-compatible bucket (AWS S3, Cloudflare R2, MinIO). Credentials come from the standard AWS environment/role chain.
// Names are always basename-sanitised, and callers encrypt payloads before `put` when ID_ENCRYPTION_KEY is set.
const safe = (name) => path.basename(String(name));

export function createFsStore(dir) {
  const root = () => path.resolve(typeof dir === 'function' ? dir() : dir);
  return {
    kind: 'fs',
    async put(name, buffer) {
      await fs.mkdir(root(), { recursive: true, mode: 0o700 });
      await fs.chmod(root(), 0o700).catch(() => {});
      await fs.writeFile(path.join(root(), safe(name)), buffer, { flag: 'wx', mode: 0o600 });
    },
    async get(name) { return fs.readFile(path.join(root(), safe(name))); },
    async delete(name) { await fs.unlink(path.join(root(), safe(name))).catch(() => {}); }
  };
}

// `sdk` and `client` are injectable so the driver can be tested without a network.
export function createS3Store({ bucket, prefix = 'id-documents/', client, sdk, sse = 'AES256' }) {
  const key = (name) => `${prefix}${safe(name)}`;
  return {
    kind: 's3',
    async put(name, buffer) {
      await client.send(new sdk.PutObjectCommand({ Bucket: bucket, Key: key(name), Body: buffer, ...(sse && sse !== 'none' ? { ServerSideEncryption: sse } : {}), ContentType: 'application/octet-stream' }));
    },
    async get(name) {
      try {
        const out = await client.send(new sdk.GetObjectCommand({ Bucket: bucket, Key: key(name) }));
        return Buffer.from(await out.Body.transformToByteArray());
      } catch (error) {
        if (error?.name === 'NoSuchKey' || error?.$metadata?.httpStatusCode === 404) { const missing = new Error('Document not found'); missing.code = 'ENOENT'; throw missing; }
        throw error;
      }
    },
    async delete(name) { await client.send(new sdk.DeleteObjectCommand({ Bucket: bucket, Key: key(name) })).catch(() => {}); }
  };
}

let cached = null;
export async function getIdStore() {
  if (cached) return cached;
  if (config.ID_STORAGE === 's3') {
    const sdk = await import('@aws-sdk/client-s3');
    const client = new sdk.S3Client({ region: config.S3_REGION, ...(config.S3_ENDPOINT ? { endpoint: config.S3_ENDPOINT, forcePathStyle: true } : {}) });
    cached = createS3Store({ bucket: config.S3_BUCKET, prefix: config.S3_PREFIX, client, sdk, sse: config.S3_SSE });
  } else {
    cached = createFsStore(() => process.env.PRIVATE_UPLOAD_DIR || config.PRIVATE_UPLOAD_DIR);
  }
  return cached;
}
export function resetIdStoreForTests() { cached = null; }
