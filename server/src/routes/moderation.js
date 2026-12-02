import { z } from 'zod';
import { User, MentorProfile, Message, Report, AuditLog, MatchRequest, ForumPost } from '../models.js';
import { requireAuth, requireRole } from '../auth.js';
import { isObjectId, escapeRegex } from '../helpers.js';

export function registerModerationRoutes(app, ctx) {
  const { userLimiter, kickSockets } = ctx;
  // Moderators are scoped to their institution; platform admins see everything.
  const reportScope = (user) => (user.role === 'admin' ? {} : { institution: user.institution });
  const publicReport = (r) => ({ _id: String(r._id), reason: r.reason, details: r.details, status: r.status, moderatorNotes: r.moderatorNotes, createdAt: r.createdAt, updatedAt: r.updatedAt, hasEvidence: Boolean(r.message), reporter: r.reporter ? { alias: r.reporter.alias } : null, reportedUser: r.reportedUser ? { _id: String(r.reportedUser._id), alias: r.reportedUser.alias, isBanned: Boolean(r.reportedUser.isBanned) } : null });
  app.get('/api/v1/moderation/reports', requireAuth, userLimiter, requireRole('moderator', 'admin'), async (req, res, next) => {
    try {
      const status = ['open', 'reviewing', 'resolved', 'dismissed'].includes(req.query.status) ? { status: req.query.status } : {};
      const reports = await Report.find({ ...reportScope(req.user), ...status }).sort({ createdAt: -1 }).limit(100).populate('reporter reportedUser', 'alias isBanned').lean();
      res.json({ reports: reports.map(publicReport) });
    } catch (err) { next(err); }
  });
  app.get('/api/v1/moderation/reports/:id/evidence', requireAuth, userLimiter, requireRole('moderator', 'admin'), async (req, res, next) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid report ID' });
      const report = await Report.findOne({ _id: req.params.id, ...reportScope(req.user) }).lean();
      if (!report) return res.status(404).json({ error: 'Report not found' });
      if (!report.message) return res.json({ messages: [] });
      const target = await Message.findById(report.message).lean();
      if (!target) return res.json({ messages: [] });
      const before = await Message.find({ conversation: target.conversation, $or: [{ createdAt: { $lt: target.createdAt } }, { createdAt: target.createdAt, _id: { $lt: target._id } }] }).sort({ createdAt: -1, _id: -1 }).limit(5).lean();
      const after = await Message.find({ conversation: target.conversation, $or: [{ createdAt: { $gt: target.createdAt } }, { createdAt: target.createdAt, _id: { $gt: target._id } }] }).sort({ createdAt: 1, _id: 1 }).limit(3).lean();
      await AuditLog.create({ actor: req.user._id, action: 'report.evidence_viewed', targetType: 'Report', targetId: String(report._id) });
      res.json({ messages: [...before.reverse(), target, ...after].map((m) => ({ id: String(m._id), senderAlias: m.senderAlias, body: m.body, createdAt: m.createdAt, reported: String(m._id) === String(target._id) })) });
    } catch (err) { next(err); }
  });
  // Content actions on forum posts: remove, lock (no new replies), unlock, restore. Institution-scoped, always audited.
  app.post('/api/v1/moderation/forum/posts/:id/action', requireAuth, userLimiter, requireRole('moderator', 'admin'), async (req, res, next) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid post ID' });
      const input = z.object({ action: z.enum(['remove', 'lock', 'unlock', 'restore']), reason: z.string().trim().min(5).max(500) }).strict().parse(req.body);
      const rules = { remove: { from: ['published', 'locked'], to: 'removed' }, lock: { from: ['published'], to: 'locked' }, unlock: { from: ['locked'], to: 'published' }, restore: { from: ['removed'], to: 'published' } };
      const { from, to } = rules[input.action];
      const filter = { _id: req.params.id, status: { $in: from }, ...(req.user.role === 'admin' ? {} : { institution: req.user.institution }) };
      const post = await ForumPost.findOneAndUpdate(filter, { $set: { status: to } }, { new: true }).select('status institution');
      if (!post) return res.status(404).json({ error: 'Post not found or the action does not apply to its current state.' });
      await AuditLog.create({ actor: req.user._id, action: `forum_post.${input.action}`, targetType: 'ForumPost', targetId: String(post._id), metadata: { reason: input.reason } });
      res.json({ ok: true, status: post.status });
    } catch (err) { next(err); }
  });
  app.patch('/api/v1/moderation/reports/:id', requireAuth, userLimiter, requireRole('moderator', 'admin'), async (req, res, next) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid report ID' });
      const input = z.object({ status: z.enum(['reviewing', 'resolved', 'dismissed']), moderatorNotes: z.string().max(1500).default('') }).parse(req.body);
      const report = await Report.findOneAndUpdate({ _id: req.params.id, ...reportScope(req.user) }, { $set: input }, { new: true, runValidators: true }).populate('reporter reportedUser', 'alias isBanned');
      if (!report) return res.status(404).json({ error: 'Report not found' });
      await AuditLog.create({ actor: req.user._id, action: 'report.updated', targetType: 'Report', targetId: String(report._id), metadata: { status: input.status } });
      res.json({ report: publicReport(report) });
    } catch (err) { next(err); }
  });
  // Account lookup + ban workflow. Moderators act only inside their institution and never on staff accounts.
  app.get('/api/v1/admin/users', requireAuth, userLimiter, requireRole('moderator', 'admin'), async (req, res, next) => {
    try {
      const q = String(req.query.q || '').trim().slice(0, 40);
      if (q.length < 2) return res.status(400).json({ error: 'Enter at least two characters of an alias.' });
      const filter = { alias: new RegExp(`^${escapeRegex(q)}`, 'i'), isDemo: false };
      if (req.user.role !== 'admin') filter.institution = req.user.institution;
      const users = await User.find(filter).select('alias role institution isBanned createdAt').limit(25).lean();
      res.json({ users: users.map((u) => ({ id: String(u._id), alias: u.alias, role: u.role, institution: u.institution, isBanned: u.isBanned, createdAt: u.createdAt })) });
    } catch (err) { next(err); }
  });
  app.patch('/api/v1/admin/users/:id/ban', requireAuth, userLimiter, requireRole('moderator', 'admin'), async (req, res, next) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid user ID' });
      const input = z.object({ banned: z.boolean(), reason: z.string().trim().min(5).max(500) }).strict().parse(req.body);
      if (req.params.id === String(req.user._id)) return res.status(400).json({ error: 'You cannot change your own account status.' });
      const target = await User.findById(req.params.id).select('role institution isDemo');
      if (!target || target.isDemo) return res.status(404).json({ error: 'User not found' });
      if (req.user.role !== 'admin' && (target.institution !== req.user.institution || ['moderator', 'institution_admin', 'admin'].includes(target.role))) return res.status(403).json({ error: 'You cannot moderate this account.' });
      if (target.role === 'admin') return res.status(403).json({ error: 'Platform administrators cannot be banned through this endpoint.' });
      await User.updateOne({ _id: target._id }, { $set: { isBanned: input.banned } });
      if (input.banned) kickSockets(String(target._id));
      if (input.banned) await Promise.all([
        MentorProfile.updateOne({ user: target._id }, { $set: { available: false } }),
        MatchRequest.updateMany({ requester: target._id, status: { $in: ['queued', 'offered'] } }, { $set: { status: 'cancelled', processedAt: new Date() }, $unset: { offeredMentor: 1, offeredMentors: 1, expiresAt: 1 } })
      ]);
      await AuditLog.create({ actor: req.user._id, action: input.banned ? 'user.banned' : 'user.unbanned', targetType: 'User', targetId: String(target._id), metadata: { reason: input.reason } });
      res.json({ ok: true, banned: input.banned });
    } catch (err) { next(err); }
  });

}
