import crypto from 'node:crypto';
import { config } from './config.js';

// AES-256-GCM envelope for verification documents at rest. File layout: MAGIC | iv(12) | tag(16) | ciphertext.
// Files without MAGIC are legacy plaintext and are returned unchanged, so enabling the key never breaks old uploads.
const MAGIC = Buffer.from('MCENC1');
const keyFrom = (value) => crypto.createHash('sha256').update(String(value)).digest();

export const encryptionEnabled = () => Boolean(config.ID_ENCRYPTION_KEY);

export function encryptDocument(buffer, secret = config.ID_ENCRYPTION_KEY) {
  if (!secret) return buffer;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyFrom(secret), iv);
  const body = Buffer.concat([cipher.update(buffer), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body]);
}

export function decryptDocument(buffer, secret = config.ID_ENCRYPTION_KEY) {
  if (buffer.length < MAGIC.length || !buffer.subarray(0, MAGIC.length).equals(MAGIC)) return buffer; // legacy plaintext
  if (!secret) throw new Error('Document is encrypted but ID_ENCRYPTION_KEY is not configured');
  const iv = buffer.subarray(MAGIC.length, MAGIC.length + 12);
  const tag = buffer.subarray(MAGIC.length + 12, MAGIC.length + 28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyFrom(secret), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(buffer.subarray(MAGIC.length + 28)), decipher.final()]);
}
