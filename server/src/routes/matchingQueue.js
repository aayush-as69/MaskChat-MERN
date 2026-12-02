
import { z } from 'zod';
import { User, MentorProfile, Session, Conversation, UserBlock, MentorApplication, MatchRequest } from '../models.js';
import { requireAuth, requireRole } from '../auth.js';
import { assertNoContactDetails } from '../pii.js';
import { eligibleCandidateMap } from '../matching-queue.js';
import { rankMentors } from '../matching.js';
import { incrementMetric } from '../observability.js';
import { isObjectId, publicSession, createNotificationSafely } from '../helpers.js';

export function registerMatchingQueueRoutes(app, ctx) {
  const { userLimiter, heavyWriteLimiter } = ctx;
  // Matching queue: request, rank compatible mentors, and offer one candidate at a time.
  app.post('/api/v1/matching/queue', requireAuth, userLimiter, heavyWriteLimiter, async (req, res, next) => {
    try {
      const input = z.object({ topic: z.string().trim().min(2).max(100), format: z.enum(['individual', 'group']).default('individual'), languages: z.array(z.string().trim().min(1).max(30)).max(8).default([]), preferredTimes: z.array(z.string().trim().min(1).max(40)).max(8).default([]), preferredSlots: z.array(z.object({ day: z.number().int().min(0).max(6), start: z.number().int().min(0).max(1439), end: z.number().int().min(1).max(1440) }).strict().refine((v) => v.end > v.start, 'end must be after start')).max(14).default([]), scheduledAt: z.string().datetime().optional(), note: z.string().trim().max(500).default('') }).strict().superRefine((value, ctx) => { if (value.format === 'group' && !value.scheduledAt) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['scheduledAt'], message: 'Choose a preferred date and time for a group session.' }); if (value.scheduledAt && new Date(value.scheduledAt).getTime() < Date.now() + 5 * 60_000) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['scheduledAt'], message: 'Choose a time at least five minutes in the future.' }); }).parse(req.body);
      assertNoContactDetails(input.note, input.topic);
      const active = await MatchRequest.findOne({ requester: req.user._id, status: { $in: ['queued', 'offered', 'processing', 'accepting'] } });
      if (active) return res.status(409).json({ error: 'You already have an active matching request.', request: active });
      const request = await MatchRequest.create({ requester: req.user._id, institution: req.user.institution, topic: input.topic, format: input.format, preferences: { languages: input.languages, preferredTimes: input.preferredTimes, preferredSlots: input.preferredSlots, scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : undefined, note: input.note } });
      incrementMetric('matches_attempted');
      const profiles = await MentorProfile.find({ available: true, sessionFormats: input.format }).populate({ path: 'user', match: { institution: req.user.institution, isBanned: false }, select: 'alias institution role isBanned' });
      const blocked = await UserBlock.find({ $or: [{ blocker: req.user._id }, { blocked: req.user._id }] }).select('blocker blocked');
      const blockedIds = new Set(blocked.map(b => String(b.blocker) === String(req.user._id) ? String(b.blocked) : String(b.blocker)));
      const candidates = profiles.filter(p => p.user && String(p.user._id) !== String(req.user._id) && !blockedIds.has(String(p.user._id)));
      const approved = await MentorApplication.find({ applicant: { $in: candidates.map(p => p.user._id) }, status: 'approved' }).select('applicant');
      const approvedIds = new Set(approved.map(a => String(a.applicant)));
      const ranked = rankMentors(candidates.filter(p => approvedIds.has(String(p.user._id))).map(p => ({ ...p.toObject(), user: p.user })), { topic: input.topic, institution: req.user.institution, format: input.format, languages: input.languages, preferredTimes: input.preferredTimes, preferredSlots: input.preferredSlots });
      const publicCandidates = ranked.slice(0, 10).map(({ mentor, score, reasons }) => ({ mentor: mentor.user._id, score, reasons }));
      if (publicCandidates.length) {
        const top = publicCandidates[0];
        request.candidates = publicCandidates; request.offeredMentor = top.mentor; request.attemptedMentors = [top.mentor]; request.status = 'offered'; request.offeredAt = new Date(); request.expiresAt = new Date(Date.now() + 15 * 60_000);
        await request.save();
        await createNotificationSafely({ user: top.mentor, kind: 'match_offer', message: `A student is looking for help with ${input.topic}. Review the matching request in your queue.` });
      } else { request.status = 'queued'; await request.save(); }
      res.status(201).json({ request: { id: String(request._id), topic: request.topic, format: request.format, status: request.status, candidateCount: publicCandidates.length, expiresAt: request.expiresAt || null, createdAt: request.createdAt }, candidates: publicCandidates.map(c => ({ alias: candidates.find(p => String(p.user._id) === String(c.mentor))?.user.alias || 'Verified mentor', score: c.score, reasons: c.reasons })) });
    } catch (err) { next(err); }
  });
  app.get('/api/v1/matching/queue/me', requireAuth, userLimiter, async (req, res, next) => {
    try { const requests = await MatchRequest.find({ requester: req.user._id }).select('_id topic format status createdAt updatedAt offeredMentor offeredAt expiresAt session processedAt').sort({ createdAt: -1 }).limit(20).populate('offeredMentor', 'alias role').populate('session'); res.set('Cache-Control', 'no-store').json({ requests: requests.map((request) => { const safe = request.toObject(); safe.session = publicSession(request.session); return safe; }) }); } catch (err) { next(err); }
  });
  app.get('/api/v1/matching/queue/inbox', requireAuth, userLimiter, requireRole('mentor'), async (req, res, next) => {
    try {
      if (!await MentorApplication.exists({ applicant: req.user._id, status: 'approved' })) return res.status(403).json({ error: 'Only approved mentors can view matching offers.' });
      const requests = await MatchRequest.find({ institution: req.user.institution, status: 'offered', offeredMentor: req.user._id, expiresAt: { $gt: new Date() } }).sort({ offeredAt: -1 }).limit(50).populate('requester', 'alias institution');
      res.json({ requests: requests.map(r => ({ id: String(r._id), topic: r.topic, format: r.format, preferences: r.preferences, createdAt: r.createdAt, expiresAt: r.expiresAt, requesterAlias: r.requester?.alias || 'Student' })) });
    } catch (err) { next(err); }
  });
  app.post('/api/v1/matching/queue/:id/accept', requireAuth, userLimiter, requireRole('mentor'), async (req, res, next) => {
    let session; let requestCompleted = false;
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid matching request ID.' });
      if (!await MentorApplication.exists({ applicant: req.user._id, status: 'approved' })) return res.status(403).json({ error: 'Mentor approval is required.' });
      const now = new Date();
      // Atomically claim the offer so simultaneous clicks cannot create duplicate sessions.
      const request = await MatchRequest.findOneAndUpdate(
        { _id: req.params.id, offeredMentor: req.user._id, institution: req.user.institution, status: 'offered', expiresAt: { $gt: now } },
        { $set: { status: 'accepting', processedAt: now } },
        { new: true }
      );
      if (!request) return res.status(404).json({ error: 'This offer is unavailable, already accepted, or has expired.' });
      const [blocked, requester, mentorProfile] = await Promise.all([
        UserBlock.exists({ $or: [{ blocker: req.user._id, blocked: request.requester }, { blocker: request.requester, blocked: req.user._id }] }),
        User.findOne({ _id: request.requester, institution: req.user.institution, isBanned: false }).select('_id'),
        MentorProfile.findOne({ user: req.user._id, available: true, sessionFormats: request.format })
      ]);
      if (blocked || !requester || !mentorProfile) {
        const errorMessage = blocked ? 'This match is unavailable because a participant has blocked the other.' : !requester ? 'The requester is no longer eligible.' : 'Your availability or supported session format changed. This offer has been returned to the queue.';
        await MatchRequest.updateOne({ _id: request._id, status: 'accepting' }, { $set: { status: blocked ? 'queued' : !requester ? 'cancelled' : 'queued', processedAt: now }, $unset: { offeredMentor: 1, expiresAt: 1 }, ...((blocked || !mentorProfile) ? { $pull: { candidates: { mentor: req.user._id } } } : {}) });
        return res.status(blocked ? 403 : 409).json({ error: errorMessage });
      }
      const pair = [String(request.requester), String(req.user._id)].sort().join(':');
      const scheduledAt = request.format === 'group' ? request.preferences?.scheduledAt : undefined;
      if (request.format === 'group' && (!scheduledAt || new Date(scheduledAt).getTime() < Date.now() + 5 * 60_000)) {
        await MatchRequest.updateOne({ _id: request._id, status: 'accepting' }, { $set: { status: 'queued', processedAt: now }, $unset: { offeredMentor: 1, expiresAt: 1 }, $pull: { candidates: { mentor: req.user._id } } });
        return res.status(409).json({ error: 'The group-session time is missing or too close. Please submit a new group request with a future time.' });
      }
      session = await Session.create({ student: request.requester, mentor: req.user._id, activePairKey: request.format === 'individual' ? pair : undefined, matchRequest: request._id, topic: request.topic, format: request.format, status: 'accepted', scheduledAt, joinDeadline: scheduledAt, visibility: 'institution', maxParticipants: 8, participants: [request.requester, req.user._id] });
      await Conversation.create({ session: session._id, members: [request.requester, req.user._id] });
      const completed = await MatchRequest.findOneAndUpdate({ _id: request._id, status: 'accepting', offeredMentor: req.user._id }, { $set: { status: 'matched', session: session._id, processedAt: new Date() } }, { new: true });
      if (!completed) throw new Error('Matching request state changed while creating the session.');
      requestCompleted = true;
      await createNotificationSafely({ user: request.requester, kind: 'match_accepted', message: `A mentor accepted your request about ${request.topic}.` });
      incrementMetric('matches_succeeded'); res.status(201).json({ session: publicSession(session), requestStatus: completed.status });
    } catch (err) {
      if (session?._id && !requestCompleted) {
        await Promise.allSettled([Conversation.deleteOne({ session: session._id }), Session.deleteOne({ _id: session._id })]);
      }
      await MatchRequest.updateOne({ _id: req.params.id, status: 'accepting', offeredMentor: req.user?._id }, { $set: { status: 'queued', processedAt: new Date() }, $unset: { offeredMentor: 1, expiresAt: 1 }, ...(err?.code === 11000 ? { $pull: { candidates: { mentor: req.user._id } } } : {}) }).catch(() => {});
      if (err?.code === 11000) return res.status(409).json({ error: 'An active session already exists for this mentor pair. Refresh your sessions.' });
      next(err);
    }
  });
  app.post('/api/v1/matching/queue/:id/refresh', requireAuth, userLimiter, async (req, res, next) => {
    let claimed;
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid matching request ID.' });
      const now = new Date();
      // Claim queued requests or expired offers atomically so the worker, requester, and mentor cannot race.
      claimed = await MatchRequest.findOneAndUpdate(
        { _id: req.params.id, requester: req.user._id, $or: [{ status: 'queued' }, { status: 'offered', expiresAt: { $lte: now } }] },
        { $set: { status: 'processing', processedAt: now } },
        { new: true }
      );
      if (!claimed) {
        const current = await MatchRequest.findOne({ _id: req.params.id, requester: req.user._id }).select('status expiresAt');
        if (!current) return res.status(404).json({ error: 'Matching request not found.' });
        if (current.status === 'offered' && current.expiresAt > now) return res.status(409).json({ error: 'Your current offer has not expired yet.' });
        return res.status(409).json({ error: 'This matching request is being processed or is no longer active. Refresh the request list.' });
      }
      if (claimed.format === 'group' && (!claimed.preferences?.scheduledAt || new Date(claimed.preferences.scheduledAt).getTime() < now.getTime() + 5 * 60_000)) {
        const expiredMentor = claimed.offeredMentor ? String(claimed.offeredMentor) : '';
        claimed.status = 'no_match'; claimed.processedAt = now; claimed.offeredMentor = undefined; claimed.expiresAt = undefined; claimed.candidates = [];
        if (expiredMentor) claimed.attemptedMentors = [...new Set([...(claimed.attemptedMentors || []).map(String), expiredMentor])];
        await claimed.save();
        return res.json({ status: claimed.status, message: 'The preferred group time is too close or has passed. Submit a new request with a future time.' });
      }
      const previousOffer = String(claimed.offeredMentor || '');
      const attempted = new Set([...(claimed.attemptedMentors || []).map(String), ...(previousOffer ? [previousOffer] : [])]);
      const remaining = (claimed.candidates || []).filter(candidate => !attempted.has(String(candidate.mentor || ''))).slice();
      const tried = new Set(attempted);
      let next = null; let nextUser = null;
      const eligibleMap = await eligibleCandidateMap(claimed, remaining.filter((c) => c.mentor && !tried.has(String(c.mentor))).map((c) => c.mentor));
      while (remaining.length && !next) {
        const candidate = remaining.shift();
        const id = String(candidate.mentor || '');
        if (!id || id === String(claimed.requester) || tried.has(id)) continue;
        tried.add(id);
        const user = eligibleMap.get(id);
        if (user) { next = candidate; nextUser = user; }
      }
      if (!next) {
        const profiles = await MentorProfile.find({ available: true, sessionFormats: claimed.format }).populate({ path: 'user', match: { institution: claimed.institution, isBanned: false }, select: 'alias institution isBanned' });
        const blockedRows = await UserBlock.find({ $or: [{ blocker: claimed.requester }, { blocked: claimed.requester }] }).select('blocker blocked');
        const blockedIds = new Set(blockedRows.map(row => String(row.blocker) === String(claimed.requester) ? String(row.blocked) : String(row.blocker)));
        const eligible = profiles.filter(profile => profile.user && String(profile.user._id) !== String(claimed.requester) && !tried.has(String(profile.user._id)) && !blockedIds.has(String(profile.user._id)));
        const approved = await MentorApplication.find({ applicant: { $in: eligible.map(profile => profile.user._id) }, status: 'approved' }).select('applicant');
        const approvedIds = new Set(approved.map(item => String(item.applicant)));
        const ranked = rankMentors(eligible.filter(profile => approvedIds.has(String(profile.user._id))).map(profile => ({ ...profile.toObject(), user: profile.user })), { topic: claimed.topic, institution: claimed.institution, format: claimed.format, languages: claimed.preferences?.languages || [], preferredTimes: claimed.preferences?.preferredTimes, preferredSlots: claimed.preferences?.preferredSlots || [] });
        if (!ranked.length) {
          claimed.status = 'no_match'; claimed.processedAt = now; claimed.offeredMentor = undefined; claimed.expiresAt = undefined; claimed.candidates = [];
          claimed.attemptedMentors = [...attempted];
          await claimed.save();
          return res.json({ status: claimed.status, message: 'No additional compatible mentors are currently available. You can submit a new request later.' });
        }
        next = { mentor: ranked[0].mentor.user._id, score: ranked[0].score, reasons: ranked[0].reasons };
        nextUser = ranked[0].mentor.user;
        claimed.candidates = ranked.slice(1).map(item => ({ mentor: item.mentor.user._id, score: item.score, reasons: item.reasons }));
      } else {
        claimed.candidates = remaining;
      }
      claimed.offeredMentor = next.mentor; claimed.offeredAt = now; claimed.expiresAt = new Date(now.getTime() + 15 * 60_000); claimed.status = 'offered'; claimed.processedAt = now;
      claimed.attemptedMentors = [...new Set([...attempted, String(next.mentor)])];
      await claimed.save();
      await createNotificationSafely({ user: next.mentor, kind: 'match_offer', message: `A student is looking for help with ${claimed.topic}. Review the matching request in your queue.` });
      res.set('Cache-Control', 'no-store').json({ status: claimed.status, candidate: { alias: nextUser.alias, score: next.score, reasons: next.reasons }, expiresAt: claimed.expiresAt });
    } catch (err) {
      if (claimed?._id) await MatchRequest.updateOne({ _id: claimed._id, status: 'processing' }, { $set: { status: 'queued', processedAt: new Date() }, $unset: { offeredMentor: 1, expiresAt: 1 }, ...(claimed.offeredMentor ? { $addToSet: { attemptedMentors: claimed.offeredMentor } } : {}) }).catch(() => {});
      next(err);
    }
  });
  app.post('/api/v1/matching/queue/:id/decline', requireAuth, userLimiter, requireRole('mentor'), async (req, res, next) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid matching request ID.' });
      const now = new Date();
      const request = await MatchRequest.findOneAndUpdate(
        { _id: req.params.id, offeredMentor: req.user._id, status: 'offered', expiresAt: { $gt: now } },
        { $set: { status: 'queued', processedAt: now }, $unset: { offeredMentor: 1, expiresAt: 1 }, $pull: { candidates: { mentor: req.user._id } }, $addToSet: { attemptedMentors: req.user._id } },
        { new: true }
      );
      if (!request) return res.status(404).json({ error: 'Matching offer not found or already expired.' });
      await createNotificationSafely({ user: request.requester, kind: 'match_update', message: 'Your matching offer was declined. Refresh your request to try another eligible mentor.' });
      res.json({ ok: true, status: request.status });
    } catch (err) { next(err); }
  });
  app.post('/api/v1/matching/queue/:id/cancel', requireAuth, userLimiter, async (req, res, next) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid matching request ID.' });
      const request = await MatchRequest.findOneAndUpdate(
        { _id: req.params.id, requester: req.user._id, status: { $in: ['queued', 'offered'] } },
        { $set: { status: 'cancelled', processedAt: new Date(), candidates: [] }, $unset: { offeredMentor: 1, expiresAt: 1 } },
        { new: true }
      );
      if (!request) return res.status(404).json({ error: 'Active matching request not found or is already being processed.' });
      res.json({ ok: true, status: request.status });
    } catch (err) { next(err); }
  });

}
