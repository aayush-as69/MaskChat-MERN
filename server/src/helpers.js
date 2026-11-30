import path from 'node:path';
import { Notification, MentorRecommendation } from './models.js';
import { config } from './config.js';
import { incrementMetric } from './observability.js';

export const defaultForumCategories = [
  ['Computer Science', 'computer-science', 'Programming, systems, and CS fundamentals.'],
  ['Data Structures & Algorithms', 'dsa', 'Problem solving and algorithmic thinking.'],
  ['Web Development', 'web-development', 'Frontend, backend, and full-stack development.'],
  ['AI & Machine Learning', 'ai-ml', 'AI concepts, ML projects, and learning resources.'],
  ['Database Management', 'databases', 'SQL, NoSQL, data modeling, and database systems.'],
  ['Career Guidance', 'career-guidance', 'Internships, placements, resumes, and career choices.'],
  ['Projects & Hackathons', 'projects-hackathons', 'Project collaboration, demos, and hackathon support.'],
  ['General Academic Discussion', 'general-academics', 'Questions and discussions across academic life.']
];
export const isObjectId = (value) => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);
export const idStorageDir = () => path.resolve(process.env.PRIVATE_UPLOAD_DIR || config.PRIVATE_UPLOAD_DIR);
// One aggregation for any number of applications (replaces 3-4 queries per recommendation).
export async function qualifyingRecommendationCounts(applications) {
  const counts = new Map();
  if (!applications.length) return counts;
  const rows = await MentorRecommendation.aggregate([
    { $match: { application: { $in: applications.map((a) => a._id) }, decision: 'recommend', status: 'active' } },
    { $lookup: { from: 'users', localField: 'mentor', foreignField: '_id', as: 'm' } }, { $unwind: '$m' },
    { $match: { 'm.isBanned': false } },
    { $match: { $expr: { $eq: ['$m.institution', '$institution'] } } },
    { $lookup: { from: 'mentorprofiles', localField: 'mentor', foreignField: 'user', as: 'p' } }, { $unwind: '$p' },
    { $match: { 'p.ratingAverage': { $gte: config.JUNIOR_MENTOR_MIN_RATING }, 'p.ratingCount': { $gte: config.JUNIOR_MENTOR_MIN_SESSIONS } } },
    { $lookup: { from: 'mentorapplications', let: { u: '$mentor' }, pipeline: [{ $match: { $expr: { $and: [{ $eq: ['$applicant', '$$u'] }, { $eq: ['$status', 'approved'] }] } } }, { $limit: 1 }], as: 'a' } },
    { $match: { 'a.0': { $exists: true } } },
    { $group: { _id: '$application', n: { $sum: 1 } } }
  ]);
  for (const row of rows) counts.set(String(row._id), row.n);
  return counts;
}
export async function qualifyingRecommendationCount(applicationId, institution) {
  const counts = await qualifyingRecommendationCounts([{ _id: applicationId, institution }]);
  return counts.get(String(applicationId)) || 0;
}
export const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function parseInstitutionalEmail(email) {
  const normalized = String(email || '').trim().toLowerCase();
  const domain = normalized.split('@')[1];
  if (!domain || !config.INSTITUTION_DOMAINS.includes(domain)) return null;
  try {
    const match = new RegExp(config.INSTITUTION_EMAIL_PATTERN, 'i').exec(normalized);
    if (!match?.groups || match.groups.domain?.toLowerCase() !== domain) return null;
    const shortYear = Number(match.groups.cohort);
    if (!Number.isInteger(shortYear)) return null;
    return { cohortYear: 2000 + shortYear, institutionCode: match.groups.institutionCode?.toLowerCase(), degreeCode: match.groups.degreeCode?.toLowerCase(), programCode: match.groups.programCode?.toLowerCase(), studentCode: match.groups.studentCode };
  } catch { return null; }
}
export function detectFileType(buffer) {
  if (buffer?.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (buffer?.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer?.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
  return null;
}
  // eslint-disable-next-line no-control-regex
export function safeForumText(value) { return String(value || '').replace(/<[^>]*>/g, '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim(); }
export function publicApplication(app) {
  return {
    id: String(app._id),
    pathway: app.pathway,
    skills: app.skills,
    evidence: app.evidence,
    academicYear: app.academicYear,
    cohortYear: app.cohortYear,
    identityStatus: app.identityStatus,
    status: app.status,
    recommendationCount: app.recommendationCount || 0,
    createdAt: app.createdAt,
    updatedAt: app.updatedAt
  };
}

export function adminApplication(app) {
  return {
    ...publicApplication(app),
    reviewerNotes: app.reviewerNotes
  };
}
export function publicSession(session) {
  if (!session) return null;
  const safe = typeof session.toObject === 'function' ? session.toObject() : { ...session };
  delete safe.invitedUsers;
  delete safe.participants;
  delete safe.activePairKey;
  delete safe.matchRequest;
  delete safe.rating;
  safe.rated = Boolean(safe.ratedAt); delete safe.ratedAt;
  return safe;
}
export function publicNotification(n) { return { _id: String(n._id), kind: n.kind, message: n.message, readAt: n.readAt || null, createdAt: n.createdAt }; }
export async function createNotificationSafely(notification) {
  try { await Notification.create(notification); }
  catch { incrementMetric('notification_write_errors'); }
}
export function publicForumPost(post, currentUserId) {
  return { _id: String(post._id), alias: post.alias, category: post.category && typeof post.category === 'object' && post.category.name ? { _id: String(post.category._id), name: post.category.name, slug: post.category.slug } : String(post.category || ''), title: post.title, body: post.body, tags: post.tags || [], status: post.status, acceptedReply: post.acceptedReply ? String(post.acceptedReply) : null, voteCount: post.voteCount || 0, replyCount: post.replyCount || 0, createdAt: post.createdAt, updatedAt: post.updatedAt, lastActivityAt: post.lastActivityAt, isMine: currentUserId ? String(post.author) === String(currentUserId) : false };
}
