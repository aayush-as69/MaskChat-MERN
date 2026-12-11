import { User, Report, MatchRequest } from './models.js';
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

// Reports created before institution scoping have no `institution`, which hid them from institution moderators.
// Derive it from the reported user (falling back to the reporter) once; the filter makes this a no-op afterwards.
export async function backfillReportInstitutions() {
  const missing = await Report.find({ $or: [{ institution: { $exists: false } }, { institution: null }, { institution: '' }] }).select('reportedUser reporter').limit(1000).lean();
  let updated = 0;
  for (const report of missing) {
    const users = await User.find({ _id: { $in: [report.reportedUser, report.reporter].filter(Boolean) } }).select('institution').lean();
    const institution = users.find((u) => String(u._id) === String(report.reportedUser))?.institution || users[0]?.institution;
    if (institution) { await Report.updateOne({ _id: report._id }, { $set: { institution } }); updated += 1; }
  }
  if (updated) logger.info('report_institutions_backfilled', { updated });
  return updated;
}

// Offers made before parallel offers existed only set `offeredMentor`; mirror it into `offeredMentors` so those mentors can still accept.
export async function backfillOfferedMentors() {
  const result = await MatchRequest.updateMany({ status: 'offered', offeredMentor: { $exists: true }, offeredMentors: { $size: 0 } }, [{ $set: { offeredMentors: ['$offeredMentor'] } }], { updatePipeline: true });
  return result.modifiedCount;
}
