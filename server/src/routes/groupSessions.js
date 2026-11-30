import { z } from 'zod';
import { User, MentorProfile, Session, Conversation, UserBlock, Notification, AuditLog, MentorApplication } from '../models.js';
import { requireAuth, requireRole } from '../auth.js';
import { incrementMetric } from '../observability.js';
import { publicSession, createNotificationSafely } from '../helpers.js';

export function registerGroupSessionsRoutes(app, ctx) {
  const { userLimiter } = ctx;
  // Mentor-hosted group sessions with capacity, deadlines, join/leave, and cancellation controls.
  app.post('/api/v1/group-sessions', requireAuth, userLimiter, requireRole('mentor'), async (req, res, next) => {
    try {
      const input = z.object({ topic: z.string().trim().min(2).max(100), description: z.string().trim().max(1500).default(''), scheduledAt: z.string().datetime(), maxParticipants: z.number().int().min(2).max(50).default(8), visibility: z.enum(['institution', 'invite_only']).default('institution'), joinDeadline: z.string().datetime().optional() }).strict().parse(req.body);
      const [approved, profile] = await Promise.all([MentorApplication.exists({ applicant: req.user._id, status: 'approved' }), MentorProfile.findOne({ user: req.user._id, available: true })]);
      if (!approved || !profile || !(profile.sessionFormats || []).includes('group')) return res.status(403).json({ error: 'An approved, available mentor with group sessions enabled is required.' });
      const scheduledAt = new Date(input.scheduledAt);
      if (scheduledAt.getTime() < Date.now() + 5 * 60_000) return res.status(400).json({ error: 'Schedule the session at least five minutes in the future.' });
      const joinDeadline = input.joinDeadline ? new Date(input.joinDeadline) : scheduledAt;
      if (joinDeadline.getTime() < Date.now() || joinDeadline.getTime() > scheduledAt.getTime()) return res.status(400).json({ error: 'The join deadline must be in the future and no later than the session start.' });
      const session = await Session.create({ student: req.user._id, mentor: req.user._id, topic: input.topic, description: input.description, format: 'group', status: 'accepted', scheduledAt, maxParticipants: input.maxParticipants, visibility: input.visibility, joinDeadline, participants: [req.user._id] });
      await Conversation.create({ session: session._id, members: [req.user._id] });
      incrementMetric('group_sessions_created'); res.status(201).json({ session: publicSession(session) });
    } catch (err) { next(err); }
  });
  app.get('/api/v1/group-sessions', requireAuth, userLimiter, async (req, res, next) => {
    try {
      // Tenant filter in MongoDB (indexed on institution/role) so the 100-row cap applies to this campus only.
      const tenantMentorIds = (await User.find({ institution: req.user.institution, role: { $in: ['mentor', 'admin'] }, isBanned: false }).select('_id').lean()).map((u) => u._id);
      const sessions = await Session.find({ format: 'group', mentor: { $in: tenantMentorIds }, status: { $in: ['accepted', 'active'] }, $or: [{ visibility: 'institution' }, { visibility: 'invite_only', invitedUsers: req.user._id }, { mentor: req.user._id }], scheduledAt: { $gte: new Date(Date.now() - 2 * 60 * 60_000) } }).sort({ scheduledAt: 1 }).limit(100).populate('mentor', 'alias institution').populate('participants', 'alias');
      const approvedIds = new Set((await MentorApplication.distinct('applicant', { status: 'approved', applicant: { $in: sessions.map(session => session.mentor?._id).filter(Boolean) } })).map(String));
      const visible = sessions.filter(session => session.mentor?.institution === req.user.institution && ((req.user.role === 'mentor' && String(session.mentor?._id) === String(req.user._id)) || approvedIds.has(String(session.mentor?._id))));
      res.json({ sessions: visible.map(s => {
        return { _id: String(s._id), topic: s.topic, description: s.description, format: s.format, status: s.status, scheduledAt: s.scheduledAt, startedAt: s.startedAt, endedAt: s.endedAt, joinDeadline: s.joinDeadline, maxParticipants: s.maxParticipants, visibility: s.visibility, mentor: s.mentor ? { _id: String(s.mentor._id), alias: s.mentor.alias } : null, participants: (s.participants || []).map((p) => ({ _id: String(p._id || p), alias: p.alias })), participantCount: (s.participants || []).length, isJoined: (s.participants || []).some(id => String(id?._id || id) === String(req.user._id)), isHost: String(s.mentor?._id || s.mentor) === String(req.user._id) };
      }) });
    } catch (err) { next(err); }
  });
  app.post('/api/v1/group-sessions/:id/join', requireAuth, userLimiter, async (req, res, next) => {
    try {
      const session = await Session.findOne({ _id: req.params.id, format: 'group', status: { $in: ['accepted', 'active'] } }).populate('mentor', 'institution isBanned');
      if (!session || session.mentor?.institution !== req.user.institution || session.mentor?.isBanned || !await MentorApplication.exists({ applicant: session.mentor._id, status: 'approved' })) return res.status(404).json({ error: 'Group session not found or its host is no longer approved.' });
      if (String(session.mentor._id) === String(req.user._id)) return res.status(400).json({ error: 'You host this session already.' });
      if (session.visibility === 'invite_only' && !(session.invitedUsers || []).some(id => String(id) === String(req.user._id))) return res.status(403).json({ error: 'This group session is invite-only.' });
      if (session.joinDeadline && new Date(session.joinDeadline) < new Date()) return res.status(409).json({ error: 'The join deadline has passed.' });
      if ((session.participants || []).some(id => String(id) === String(req.user._id))) return res.status(409).json({ error: 'You already joined this group session.' });
      if ((session.participants || []).length >= session.maxParticipants) return res.status(409).json({ error: 'This group session is full.' });
      const participantIds = [...new Set([...(session.participants || []).map(id => String(id)), String(session.mentor._id)])].filter(id => id !== String(req.user._id));
      const blocked = participantIds.length ? await UserBlock.exists({ $or: [{ blocker: req.user._id, blocked: { $in: participantIds } }, { blocker: { $in: participantIds }, blocked: req.user._id }] }) : false;
      if (blocked) return res.status(403).json({ error: 'You cannot join this session because a participant has blocked the other.' });
      const updated = await Session.findOneAndUpdate({ _id: session._id, format: 'group', status: { $in: ['accepted', 'active'] }, participants: { $ne: req.user._id }, $and: [{ $or: [{ joinDeadline: null }, { joinDeadline: { $exists: false } }, { joinDeadline: { $gte: new Date() } }] }, { $expr: { $lt: [{ $size: { $ifNull: ['$participants', []] } }, '$maxParticipants'] } }] }, { $addToSet: { participants: req.user._id } }, { new: true });
      if (!updated) return res.status(409).json({ error: 'The group filled or changed. Refresh and try again.' });
      await Conversation.findOneAndUpdate({ session: updated._id }, { $addToSet: { members: req.user._id } });
      await createNotificationSafely({ user: session.mentor._id, kind: 'group_join', message: `${req.user.alias} joined your group session.` });
      res.json({ session: publicSession(updated), participantCount: updated.participants.length });
    } catch (err) { next(err); }
  });
  app.post('/api/v1/group-sessions/:id/leave', requireAuth, userLimiter, async (req, res, next) => {
    try {
      const session = await Session.findOne({ _id: req.params.id, format: 'group', participants: req.user._id }); if (!session) return res.status(404).json({ error: 'You are not part of this group session.' });
      if (String(session.mentor) === String(req.user._id)) return res.status(400).json({ error: 'Hosts cannot leave their own group session; cancel it instead.' });
      await Session.updateOne({ _id: session._id }, { $pull: { participants: req.user._id } }); await Conversation.updateOne({ session: session._id }, { $pull: { members: req.user._id } }); res.json({ ok: true });
    } catch (err) { next(err); }
  });
  app.post('/api/v1/group-sessions/:id/invite', requireAuth, userLimiter, requireRole('mentor'), async (req, res, next) => {
    try {
      const input = z.object({ userIds: z.array(z.string().regex(/^[a-f\d]{24}$/i)).min(1).max(25) }).strict().parse(req.body);
      const session = await Session.findOne({ _id: req.params.id, mentor: req.user._id, format: 'group', status: 'accepted' }); if (!session) return res.status(404).json({ error: 'Open hosted group session not found.' });
      if (!await MentorApplication.exists({ applicant: req.user._id, status: 'approved' })) return res.status(403).json({ error: 'Only approved mentors can invite participants.' });
      if (session.joinDeadline && session.joinDeadline < new Date()) return res.status(409).json({ error: 'The join deadline has passed; new invitations are closed.' });
      const uniqueInviteeIds = [...new Set(input.userIds.map(String))];
      const invitees = await User.find({ _id: { $in: uniqueInviteeIds }, institution: req.user.institution, isBanned: false }).select('_id alias');
      if (invitees.length !== uniqueInviteeIds.length) return res.status(400).json({ error: 'Every invitee must be an active account at your institution.' });
      const participantIds = [...new Set([...(session.participants || []).map(id => String(id)), String(req.user._id)])];
      const inviteeIds = invitees.map(user => String(user._id)).filter(id => !participantIds.includes(id));
      const newInvitees = invitees.filter(user => inviteeIds.includes(String(user._id)));
      if (inviteeIds.length) {
        const blocked = await UserBlock.exists({ $or: [{ blocker: { $in: inviteeIds }, blocked: { $in: participantIds } }, { blocker: { $in: participantIds }, blocked: { $in: inviteeIds } }] });
        if (blocked) return res.status(403).json({ error: 'One or more invitees have a block relationship with a current participant.' });
      }
      session.visibility = 'invite_only'; session.invitedUsers = [...new Set([...(session.invitedUsers || []).map(String), ...newInvitees.map(u => String(u._id))])].map(id => id); await session.save();
      if (newInvitees.length) await Notification.insertMany(newInvitees.map(user => ({ user: user._id, kind: 'group_session_invite', message: `You have been invited to a group session: ${session.topic}.` })), { ordered: false });
      await AuditLog.create({ actor: req.user._id, action: 'group_session.invited_users', targetType: 'Session', targetId: String(session._id), metadata: { count: newInvitees.length } });
      res.json({ invited: newInvitees.length, visibility: session.visibility });
    } catch (err) { next(err); }
  });
  app.patch('/api/v1/group-sessions/:id/manage', requireAuth, userLimiter, requireRole('mentor'), async (req, res, next) => {
    try {
      const input = z.object({ action: z.enum(['start', 'complete', 'cancel', 'update']), topic: z.string().trim().min(2).max(100).optional(), description: z.string().trim().max(1500).optional(), scheduledAt: z.string().datetime().optional(), maxParticipants: z.number().int().min(2).max(50).optional(), joinDeadline: z.string().datetime().optional(), cancelledReason: z.string().trim().max(500).optional() }).strict().parse(req.body);
      const session = await Session.findOne({ _id: req.params.id, mentor: req.user._id, format: 'group' }); if (!session) return res.status(404).json({ error: 'Hosted group session not found.' });
      if (input.action === 'start' && !await MentorApplication.exists({ applicant: req.user._id, status: 'approved' })) return res.status(403).json({ error: 'Only currently approved mentors can start a group session.' });
      if (input.action === 'start' && session.status === 'accepted') { session.status = 'active'; session.startedAt = new Date(); }
      else if (input.action === 'complete' && session.status === 'active') { session.status = 'completed'; session.endedAt = new Date(); }
      else if (input.action === 'cancel' && ['accepted', 'active'].includes(session.status)) { session.status = 'cancelled'; session.endedAt = new Date(); session.cancelledReason = input.cancelledReason || ''; }
      else if (input.action === 'update' && ['accepted'].includes(session.status)) {
        if (input.topic !== undefined) session.topic = input.topic;
        if (input.description !== undefined) session.description = input.description;
        const proposedStart = input.scheduledAt ? new Date(input.scheduledAt) : session.scheduledAt;
        if (input.scheduledAt && proposedStart.getTime() < Date.now() + 5 * 60_000) return res.status(400).json({ error: 'Schedule the session at least five minutes in the future.' });
        if (input.scheduledAt) { session.scheduledAt = proposedStart; if (!input.joinDeadline) session.joinDeadline = proposedStart; }
        if (input.joinDeadline) {
          const proposedDeadline = new Date(input.joinDeadline);
          if (proposedDeadline.getTime() < Date.now() || !proposedStart || proposedDeadline.getTime() > proposedStart.getTime()) return res.status(400).json({ error: 'The join deadline must be in the future and no later than the session start.' });
          session.joinDeadline = proposedDeadline;
        }
        if (input.maxParticipants !== undefined) { if (input.maxParticipants < (session.participants || []).length) return res.status(409).json({ error: 'Capacity cannot be lower than current participant count.' }); session.maxParticipants = input.maxParticipants; }
      }
      else return res.status(409).json({ error: 'That action is not valid for the current group-session state.' });
      await session.save(); if (['completed', 'cancelled'].includes(session.status)) { await Session.updateOne({ _id: session._id }, { $unset: { activePairKey: 1 } }); }
      const members = (session.participants || []).filter(id => String(id) !== String(req.user._id)); await Notification.insertMany(members.map(user => ({ user, kind: 'group_session_update', message: `A group session you joined was ${session.status}.` })), { ordered: false }).catch(() => {});
      res.json({ session: publicSession(session) });
    } catch (err) { next(err); }
  });

}
