import { getIdStore } from './idstore.js';
import { MentorApplication } from './models.js';
import { config } from './config.js';
import { logger } from './logger.js';

// Deletes stored ID documents of finished applications after ID_RETENTION_DAYS (0 = keep, the default).
export async function purgeExpiredIdDocuments(now = new Date()) {
  if (!config.ID_RETENTION_DAYS) return { purged: 0 };
  const cutoff = new Date(now.getTime() - config.ID_RETENTION_DAYS * 86_400_000);
  const store = await getIdStore();
  const apps = await MentorApplication.find({ status: { $in: ['approved', 'suspended', 'revoked', 'rejected'] }, reviewedAt: { $lte: cutoff }, 'document.storageName': { $exists: true, $ne: null } }).select('+document.storageName').limit(200);
  let purged = 0;
  for (const app of apps) {
    await store.delete(app.document.storageName);
    app.document = undefined; await app.save(); purged++;
  }
  if (purged) logger.info('id_documents_purged', { purged });
  return { purged };
}
