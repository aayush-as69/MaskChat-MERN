
import { z } from 'zod';
import { User, MentorProfile, Session, Conversation, Message, UserBlock, Notification, MentorApplication } from '../models.js';
import { requireAuth, requireRole, blockDemo } from '../auth.js';
import { rankMentors } from '../matching.js';
import { isObjectId, publicSession, publicNotification, createNotificationSafely } from '../helpers.js';

export function registerMentoringRoutes(app, ctx) {
  const { userLimiter, heavyWriteLimiter } = ctx;
  app.get('/api/v1/dashboard', requireAuth, userLimiter, async (req, res, next) => {
    try {
      const [sessions, notifications, unreadNotifications, mentorCount] = await Promise.all([
        Session.find({ $or: [{ student: req.user._id }, { mentor: req.user._id }] }).sort({ updatedAt: -1 }).limit(8).populate('student mentor', 'alias role'),
        Notification.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(8).lean(),
        Notification.countDocuments({ user: req.user._id, readAt: null }),
        // Single pipeline, scoped to the caller's institution: available + approved + not banned.
        MentorProfile.aggregate([
          { $match: { available: true, user: { $ne: req.user._id } } },
          { $lookup: { from: 'users', localField: 'user', foreignField: '_id', pipeline: [{ $match: { institution: req.user.institution, isBanned: false } }, { $project: { _id: 1 } }], as: 'u' } },
          { $match: { 'u.0': { $exists: true } } },
          { $lookup: { from: 'mentorapplications', let: { id: '$user' }, pipeline: [{ $match: { $expr: { $and: [{ $eq: ['$applicant', '$$id'] }, { $eq: ['$status', 'approved'] }] } } }, { $limit: 1 }], as: 'a' } },
          { $match: { 'a.0': { $exists: true } } },
          { $count: 'n' }
        ]).then((rows) => rows[0]?.n || 0)
      ]);
      res.json({ sessions: sessions.map(publicSession), notifications: notifications.map(publicNotification), unreadNotifications, availableMentors: mentorCount });
    } catch (err) { next(err); }
  });

  app.get('/api/v1/mentors', requireAuth, userLimiter, async (req, res, next) => {
    try {
      const topic = String(req.query.topic || '').slice(0, 100);
      const blocks = await UserBlock.find({ $or: [{ blocker: req.user._id }, { blocked: req.user._id }] }).select('blocker blocked').lean();
      const blockedIds = blocks.map((b) => String(b.blocker) === String(req.user._id) ? b.blocked : b.blocker);
      // Tenant, ban, block and approval filters run in MongoDB BEFORE the cap, so a large other-institution pool can never starve this one.
      const tenantUsers = await User.find({ _id: { $nin: [...blockedIds, req.user._id] }, institution: req.user.institution, isBanned: false }).select('_id').lean();
      const tenantIds = (await MentorApplication.distinct('applicant', { applicant: { $in: tenantUsers.map((u) => u._id) }, status: 'approved' })).map((id) => ({ _id: id }));
      const profiles = (await MentorProfile.find({ available: true, user: { $in: tenantIds.map((u) => u._id) } }).sort({ ratingCount: -1, ratingAverage: -1 }).limit(500)
        .populate({ path: 'user', select: 'alias role institution interests' }).lean()).filter((p) => p.user);
      const eligibleSet = new Set(profiles.map((p) => String(p.user._id)));
      const limit = Math.max(1, Math.min(100, Number.parseInt(req.query.limit, 10) || 50));
      const ranked = rankMentors(profiles.filter((p) => eligibleSet.has(String(p.user._id))), {
        topic, institution: req.user.institution, format: req.query.format === 'group' ? 'group' : 'individual'
      }).slice(0, limit);
      res.json({ mentors: ranked.map(({ mentor, score, reasons }) => ({
        id: String(mentor._id), userId: String(mentor.user._id), alias: mentor.user.alias,
        institution: mentor.user.institution, bio: mentor.bio, expertise: mentor.expertise,
        languages: mentor.languages, ratingAverage: mentor.ratingAverage, ratingCount: mentor.ratingCount,
        score, reasons
      })) });
    } catch (err) { next(err); }
  });

  app.get('/api/v1/mentors/me', requireAuth, userLimiter, requireRole('mentor', 'admin'), async (req, res, next) => { try { const profile = await MentorProfile.findOne({ user: req.user._id }); res.json({ profile }); } catch (err) { next(err); } });

  app.patch('/api/v1/mentors/me', requireAuth, userLimiter, requireRole('mentor', 'admin'), async (req, res, next) => {
    try {
      const input = z.object({
        bio: z.string().max(500).optional(),
        expertise: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
        languages: z.array(z.string().trim().min(1).max(30)).max(10).optional(),
        availabilityWindows: z.array(z.string().trim().min(1).max(40)).max(8).optional(),
        availabilitySlots: z.array(z.object({ day: z.number().int().min(0).max(6), start: z.number().int().min(0).max(1439), end: z.number().int().min(1).max(1440) }).strict().refine((v) => v.end > v.start, 'end must be after start')).max(14).optional(),
        available: z.boolean().optional(),
        sessionFormats: z.array(z.enum(['individual', 'group'])).min(1).max(2).optional()
      }).strict().parse(req.body);
      if (req.user.role !== 'admin') {
        const approved = await MentorApplication.exists({ applicant: req.user._id, status: 'approved' });
        if (!approved) return res.status(403).json({ error: 'Mentor privileges require an approved mentor application.' });
      }
      const profile = await MentorProfile.findOneAndUpdate({ user: req.user._id }, { $set: input }, { new: true, upsert: true, runValidators: true });
      res.json({ profile });
    } catch (err) { next(err); }
  });

  app.post('/api/v1/sessions', requireAuth, userLimiter, heavyWriteLimiter, async (req, res, next) => {
    try {
      const input = z.object({ mentorId: z.string().regex(/^[a-f\d]{24}$/i), topic: z.string().trim().min(2).max(100), format: z.enum(['individual', 'group']).default('individual'), scheduledAt: z.string().datetime().optional() }).superRefine((value, ctx) => { if (value.format === 'group' && !value.scheduledAt) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['scheduledAt'], message: 'Choose a future time for a group session.' }); if (value.scheduledAt && new Date(value.scheduledAt).getTime() < Date.now() + 5 * 60_000) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['scheduledAt'], message: 'Choose a time at least five minutes in the future.' }); }).parse(req.body);
      if (String(req.user._id) === input.mentorId) return res.status(400).json({ error: 'You cannot request yourself' });
      const mentor = await MentorProfile.findOne({ user: input.mentorId, available: true }).populate('user');
      const approved = await MentorApplication.exists({ applicant: input.mentorId, status: 'approved' });
      if (!mentor || !mentor.user || mentor.user.isBanned || !approved || mentor.user.institution !== req.user.institution || !(mentor.sessionFormats || []).includes(input.format)) return res.status(404).json({ error: 'This mentor is not available for your institution or session format' });
      const blocked = await UserBlock.exists({ $or: [
        { blocker: req.user._id, blocked: input.mentorId },
        { blocker: input.mentorId, blocked: req.user._id }
      ] });
      if (blocked) return res.status(403).json({ error: 'A session request cannot be sent because one participant has blocked the other.' });
      const activePairKey = [String(req.user._id), input.mentorId].sort().join(':');
      let session;
      try {
        const scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : undefined;
        session = await Session.create({ student: req.user._id, mentor: input.mentorId, activePairKey: input.format === 'individual' ? activePairKey : undefined, topic: input.topic, format: input.format, scheduledAt, joinDeadline: input.format === 'group' ? scheduledAt : undefined, visibility: 'institution', maxParticipants: 8, participants: input.format === 'group' ? [req.user._id, input.mentorId] : undefined });
      } catch (error) {
        if (error?.code === 11000) return res.status(409).json({ error: 'You already have an active request with this mentor' });
        throw error;
      }
      await createNotificationSafely({ user: input.mentorId, kind: 'session_request', message: `${req.user.alias} sent you a mentorship request.` });
      res.status(201).json({ session: publicSession(session) });
    } catch (err) { next(err); }
  });

  app.get('/api/v1/sessions', requireAuth, userLimiter, async (req, res, next) => {
    try {
      const limit = Math.max(1, Math.min(100, Number.parseInt(req.query.limit, 10) || 50));
      const filter = { $or: [{ student: req.user._id }, { mentor: req.user._id }, { format: 'group', participants: req.user._id }] };
      const before = req.query.before ? new Date(String(req.query.before)) : null;
      if (before && !Number.isNaN(before.getTime())) filter.createdAt = { $lt: before };
      const sessions = await Session.find(filter).sort({ createdAt: -1 }).limit(limit + 1).populate('student mentor', 'alias role');
      const hasMore = sessions.length > limit;
      res.json({ sessions: sessions.slice(0, limit).map(publicSession), hasMore, nextBefore: hasMore ? sessions[limit - 1].createdAt : null });
    } catch (err) { next(err); }
  });

  app.patch('/api/v1/sessions/:id/status', requireAuth, userLimiter, async (req, res, next) => {
    try {
      const { status } = z.object({ status: z.enum(['accepted', 'declined', 'active', 'completed', 'cancelled']) }).parse(req.body);
      const session = await Session.findById(req.params.id);
      if (!session) return res.status(404).json({ error: 'Session not found' });
      if (session.format === 'group' && session.status !== 'requested') return res.status(409).json({ error: 'Use the Group Sessions page to manage a group after the initial request is accepted.' });
      const isStudent = String(session.student) === String(req.user._id);
      const isMentor = String(session.mentor) === String(req.user._id);
      if (!isStudent && !isMentor) return res.status(403).json({ error: 'Not allowed to change this session' });
      if (isMentor && ['accepted', 'active'].includes(status) && !await MentorApplication.exists({ applicant: req.user._id, status: 'approved' })) return res.status(403).json({ error: 'Mentor privileges are not currently approved.' });
      const allowed = {
        requested: isMentor ? ['accepted', 'declined'] : (isStudent ? ['cancelled'] : []),
        accepted: isMentor ? ['active', 'cancelled'] : (isStudent ? ['cancelled'] : []),
        active: (isStudent || isMentor) ? ['completed', 'cancelled'] : []
      };
      if (!(allowed[session.status] || []).includes(status)) return res.status(409).json({ error: `Invalid transition: ${session.status} → ${status}` });
      if (['accepted', 'active'].includes(status)) {
        const blocked = await UserBlock.exists({ $or: [
          { blocker: session.student, blocked: session.mentor },
          { blocker: session.mentor, blocked: session.student }
        ] });
        if (blocked) return res.status(403).json({ error: 'This session cannot proceed because one participant has blocked the other.' });
      }
      const set = { status };
      if (status === 'active') set.startedAt = new Date();
      if (['completed', 'cancelled', 'declined'].includes(status)) set.endedAt = new Date();
      const update = { $set: set };
      if (['completed', 'cancelled', 'declined'].includes(status)) update.$unset = { activePairKey: 1 };
      const updated = await Session.findOneAndUpdate({ _id: session._id, status: session.status }, update, { new: true, runValidators: true });
      if (!updated) return res.status(409).json({ error: 'Session changed concurrently. Refresh and try again.' });
      if (status === 'accepted') {
        await Conversation.findOneAndUpdate({ session: updated._id }, { $setOnInsert: { session: updated._id, members: [updated.student, updated.mentor] } }, { upsert: true, new: true });
      }
      const other = isStudent ? updated.mentor : updated.student;
      await createNotificationSafely({ user: other, kind: 'session_update', message: `A mentorship request was ${status}.` });
      res.json({ session: publicSession(updated) });
    } catch (err) { next(err); }
  });

  // Students rate a completed 1:1 session once; the mentor's running average feeds ranking and the junior-recommendation gate.
  app.post('/api/v1/sessions/:id/rating', requireAuth, userLimiter, blockDemo, async (req, res, next) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid session ID' });
      const { rating } = z.object({ rating: z.number().int().min(1).max(5) }).strict().parse(req.body);
      // Anti-collusion: a rating needs a real two-sided exchange (at least 2 messages from each participant).
      const owned = await Session.findOne({ _id: req.params.id, student: req.user._id, format: 'individual', status: 'completed', ratedAt: null }).select('mentor').lean();
      if (owned) {
        const convo = await Conversation.findOne({ session: owned._id }).select('_id').lean();
        const counts = convo ? await Message.aggregate([{ $match: { conversation: convo._id } }, { $group: { _id: '$sender', n: { $sum: 1 } } }]) : [];
        const n = (id) => counts.find((c) => String(c._id) === String(id))?.n || 0;
        if (n(req.user._id) < 2 || n(owned.mentor) < 2) return res.status(409).json({ error: 'Ratings unlock after you and your mentor have both exchanged messages.' });
      }
      const session = await Session.findOneAndUpdate({ _id: req.params.id, student: req.user._id, format: 'individual', status: 'completed', ratedAt: null }, { $set: { rating, ratedAt: new Date() } }, { new: true });
      if (!session) {
        const existing = await Session.findOne({ _id: req.params.id, student: req.user._id }).select('status ratedAt format');
        if (!existing) return res.status(404).json({ error: 'Session not found' });
        return res.status(409).json({ error: existing.ratedAt ? 'You already rated this session.' : 'Only completed one-to-one sessions can be rated.' });
      }
      await MentorProfile.updateOne({ user: session.mentor }, [{ $set: { ratingAverage: { $round: [{ $divide: [{ $add: [{ $multiply: [{ $ifNull: ['$ratingAverage', 0] }, { $ifNull: ['$ratingCount', 0] }] }, rating] }, { $add: [{ $ifNull: ['$ratingCount', 0] }, 1] }] }, 2] }, ratingCount: { $add: [{ $ifNull: ['$ratingCount', 0] }, 1] } } }], { updatePipeline: true });
      res.status(201).json({ ok: true });
    } catch (err) { next(err); }
  });

}
