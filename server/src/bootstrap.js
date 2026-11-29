import { User } from './models.js';
import { config } from './config.js';
import { logger } from './logger.js';

// ADMIN_EMAIL names the first platform administrator. The account must already exist
// (created through institutional sign-in); it is promoted at startup and on its next login.
export async function promoteBootstrapAdmin() {
  if (!config.ADMIN_EMAIL) return false;
  const result = await User.updateOne({ email: config.ADMIN_EMAIL, isDemo: false, isBanned: false, role: { $ne: 'admin' } }, { $set: { role: 'admin' } });
  if (result.modifiedCount) logger.info('bootstrap_admin_promoted');
  return Boolean(result.modifiedCount);
}
