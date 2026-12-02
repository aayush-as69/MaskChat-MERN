import { MatchRequest, MentorProfile, MentorApplication, User, UserBlock, Notification, Session, Conversation } from './models.js';
import { rankMentors } from './matching.js';
import { incrementMetric } from './observability.js';

export const OFFER_TTL_MS = 15 * 60_000;
// Offer to the best few mentors at once so a single slow or absent mentor cannot stall the request; first accept wins.
export const OFFER_FANOUT = 3;
const RETRY_AFTER_MS = 30_000;

async function nextEligibleCandidate(request, exclude = new Set()) {
  const profiles = await MentorProfile.find({ available: true, sessionFormats: request.format })
    .populate({ path: 'user', match: { institution: request.institution, isBanned: false }, select: 'alias institution isBanned' });
  const blockedRows = await UserBlock.find({ $or: [{ blocker: request.requester }, { blocked: request.requester }] }).select('blocker blocked');
  const blocked = new Set(blockedRows.map(row => String(row.blocker) === String(request.requester) ? String(row.blocked) : String(row.blocker)));
  const attempted = new Set([...(request.attemptedMentors || []).map(String), ...exclude]);
  const eligible = profiles.filter(profile => profile.user && String(profile.user._id) !== String(request.requester) && !blocked.has(String(profile.user._id)) && !attempted.has(String(profile.user._id)));
  const approved = await MentorApplication.find({ applicant: { $in: eligible.map(profile => profile.user._id) }, status: 'approved' }).select('applicant');
  const approvedIds = new Set(approved.map(item => String(item.applicant)));
  return rankMentors(eligible.filter(profile => approvedIds.has(String(profile.user._id))).map(profile => ({ ...profile.toObject(), user: profile.user })), { topic: request.topic, institution: request.institution, format: request.format, languages: request.preferences?.languages || [], preferredTimes: request.preferences?.preferredTimes, preferredSlots: request.preferences?.preferredSlots || [] });
}

// Batched eligibility: 4 queries for any number of candidates instead of 4 per candidate.
export async function eligibleCandidateMap(request, candidateIds) {
  const ids = [...new Set(candidateIds.map(String))].filter((id) => id && id !== String(request.requester));
  if (!ids.length) return new Map();
  const [users, profiles, approved, blocks] = await Promise.all([
    User.find({ _id: { $in: ids }, institution: request.institution, isBanned: false }).select('_id alias institution').lean(),
    MentorProfile.find({ user: { $in: ids }, available: true, sessionFormats: request.format }).select('user').lean(),
    MentorApplication.find({ applicant: { $in: ids }, status: 'approved' }).select('applicant').lean(),
    UserBlock.find({ $or: [{ blocker: request.requester, blocked: { $in: ids } }, { blocker: { $in: ids }, blocked: request.requester }] }).select('blocker blocked').lean()
  ]);
  const hasProfile = new Set(profiles.map((p) => String(p.user)));
  const isApproved = new Set(approved.map((a) => String(a.applicant)));
  const blocked = new Set(blocks.map((b) => String(b.blocker) === String(request.requester) ? String(b.blocked) : String(b.blocker)));
  return new Map(users.filter((u) => hasProfile.has(String(u._id)) && isApproved.has(String(u._id)) && !blocked.has(String(u._id))).map((u) => [String(u._id), u]));
}

// Pick up to OFFER_FANOUT eligible mentors for a request that the caller has claimed (status 'processing'), save the offers and
// notify each mentor. With noMatchStatus 'queued' an empty result keeps the request waiting for new mentors; 'no_match' ends it.
export async function offerToMentors(claimed, now = new Date(), { noMatchStatus = 'queued' } = {}) {
  const tried = new Set((claimed.attemptedMentors || []).map(String));
  const chosen = []; let rest = [];
  const stored = (claimed.candidates || []).filter((c) => c.mentor && !tried.has(String(c.mentor)));
  const eligibleMap = await eligibleCandidateMap(claimed, stored.map((c) => c.mentor));
  for (const c of stored) {
    const user = eligibleMap.get(String(c.mentor));
    if (!user) continue; // no longer eligible: drop it
    if (chosen.length < OFFER_FANOUT) chosen.push({ mentor: c.mentor, score: c.score, reasons: c.reasons, user }); else rest.push(c);
  }
  if (chosen.length < OFFER_FANOUT) {
    const exclude = new Set([...tried, ...chosen.map((c) => String(c.mentor))]);
    const ranked = await nextEligibleCandidate(claimed, exclude);
    const take = OFFER_FANOUT - chosen.length;
    for (const item of ranked.slice(0, take)) chosen.push({ mentor: item.mentor.user._id, score: item.score, reasons: item.reasons, user: item.mentor.user });
    rest = ranked.slice(take).map((item) => ({ mentor: item.mentor.user._id, score: item.score, reasons: item.reasons }));
  }
  if (!chosen.length) {
    claimed.status = noMatchStatus; claimed.offeredMentor = undefined; claimed.offeredMentors = []; claimed.expiresAt = undefined; claimed.processedAt = now; claimed.candidates = [];
    await claimed.save();
    return { status: noMatchStatus, offered: [] };
  }
  claimed.candidates = rest;
  claimed.offeredMentors = chosen.map((c) => c.mentor); claimed.offeredMentor = chosen[0].mentor;
  claimed.offeredAt = now; claimed.expiresAt = new Date(now.getTime() + OFFER_TTL_MS); claimed.status = 'offered'; claimed.processedAt = now;
  claimed.attemptedMentors = [...new Set([...(claimed.attemptedMentors || []).map(String), ...chosen.map((c) => String(c.mentor))])];
  await claimed.save();
  await Promise.all(chosen.map((c) => Notification.create({ user: c.user._id, kind: 'match_offer', message: `A student is looking for help with ${claimed.topic}. Review the matching request in your queue.` }).catch(() => incrementMetric('notification_write_errors'))));
  return { status: 'offered', offered: chosen };
}

export async function processMatchingQueueBatch({ limit = 25, now = new Date() } = {}) {
  let processed = 0;
  const staleBefore = new Date(now.getTime() - 2 * 60_000);

  // Recover queue claims left behind by a process crash.
  const staleProcessing = await MatchRequest.find({ status: 'processing', updatedAt: { $lte: staleBefore } }).limit(limit);
  for (const request of staleProcessing) {
    await MatchRequest.updateOne({ _id: request._id, status: 'processing', updatedAt: { $lte: staleBefore } }, { $set: { status: 'queued', processedAt: now }, $unset: { offeredMentor: 1, offeredMentors: 1, expiresAt: 1 } });
  }

  // Reconcile a mentor acceptance that crashed between creating the session and completing the queue request.
  const staleAccepting = await MatchRequest.find({ status: 'accepting', updatedAt: { $lte: staleBefore } }).limit(limit);
  for (const request of staleAccepting) {
    const session = await Session.findOne({ matchRequest: request._id });
    if (session) {
      await Conversation.findOneAndUpdate({ session: session._id }, { $setOnInsert: { session: session._id, members: [session.student, session.mentor] } }, { upsert: true, new: true });
      await MatchRequest.updateOne({ _id: request._id, status: 'accepting' }, { $set: { status: 'matched', session: session._id, processedAt: now } });
    } else {
      await MatchRequest.updateOne({ _id: request._id, status: 'accepting' }, { $set: { status: 'queued', processedAt: now }, $unset: { offeredMentor: 1, offeredMentors: 1, expiresAt: 1 }, $pull: { candidates: { mentor: request.offeredMentor } } });
    }
  }

  const expired = await MatchRequest.find({ status: 'offered', expiresAt: { $lte: now } }).limit(limit);
  for (const request of expired) {
    // Every mentor in the offer set has already been recorded in attemptedMentors when the offers were made.
    const attempted = new Set((request.attemptedMentors || []).map(String));
    request.candidates = (request.candidates || []).filter((candidate) => !attempted.has(String(candidate.mentor)));
    request.status = 'queued'; request.offeredMentor = undefined; request.offeredMentors = []; request.expiresAt = undefined; request.processedAt = now;
    await request.save(); processed++;
  }

  const queued = await MatchRequest.find({ status: 'queued', $or: [{ processedAt: null }, { processedAt: { $lte: new Date(now.getTime() - RETRY_AFTER_MS) } }] }).sort({ createdAt: 1 }).limit(limit);
  for (const request of queued) {
    // Conditional claim prevents two worker ticks from processing the same request concurrently.
    const claimed = await MatchRequest.findOneAndUpdate({ _id: request._id, status: 'queued', updatedAt: request.updatedAt }, { $set: { status: 'processing', processedAt: now } }, { new: true });
    if (!claimed) continue;
    try {
      const requester = await User.findOne({ _id: claimed.requester, institution: claimed.institution, isBanned: false }).select('_id');
      if (!requester) {
        claimed.status = 'cancelled'; claimed.processedAt = now; await claimed.save();
        continue;
      }
      if (claimed.format === 'group' && (!claimed.preferences?.scheduledAt || new Date(claimed.preferences.scheduledAt).getTime() < now.getTime() + 5 * 60_000)) {
        claimed.status = 'no_match'; claimed.offeredMentor = undefined; claimed.offeredMentors = []; claimed.expiresAt = undefined; claimed.processedAt = now; claimed.candidates = [];
        await claimed.save();
        await Notification.create({ user: claimed.requester, kind: 'match_update', message: 'The preferred group-session time is too close or has passed. Please submit a new request with a future time.' }).catch(() => incrementMetric('notification_write_errors'));
        continue;
      }

      const result = await offerToMentors(claimed, now);
      if (result.status === 'offered') processed++;
    } catch (error) {
      // Re-queue with a cooldown; the next worker tick will retry without tight-looping.
      await MatchRequest.updateOne({ _id: claimed._id, status: 'processing' }, { $set: { status: 'queued', processedAt: now } });
      throw error;
    }
  }
  return { processed, expiredOffers: expired.length, checkedAt: now.toISOString() };
}
