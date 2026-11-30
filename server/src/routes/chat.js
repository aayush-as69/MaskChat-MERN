
import { z } from 'zod';
import { User, Conversation, Message, Report, UserBlock, Notification } from '../models.js';
import { requireAuth, blockDemo } from '../auth.js';
import { assertNoContactDetails } from '../pii.js';
import { isObjectId, publicNotification } from '../helpers.js';

export function registerChatRoutes(app, ctx) {
  const { userLimiter } = ctx;
  app.get('/api/v1/conversations', requireAuth, userLimiter, async (req, res, next) => {
    try {
      const conversations = await Conversation.find({ members: req.user._id }).sort({ lastMessageAt: -1 }).limit(100).populate('members', 'alias role').populate({ path: 'session', select: 'topic format status scheduledAt startedAt endedAt description maxParticipants visibility joinDeadline mentor student' }).lean();
      res.json({ conversations: conversations.map((c) => ({
        _id: String(c._id), lastMessageAt: c.lastMessageAt, createdAt: c.createdAt,
        members: (c.members || []).map((m) => ({ _id: String(m._id), alias: m.alias, role: m.role })),
        session: c.session ? { _id: String(c.session._id), topic: c.session.topic, format: c.session.format, status: c.session.status, scheduledAt: c.session.scheduledAt, startedAt: c.session.startedAt, endedAt: c.session.endedAt, description: c.session.description, maxParticipants: c.session.maxParticipants, visibility: c.session.visibility, joinDeadline: c.session.joinDeadline, mentor: String(c.session.mentor), student: String(c.session.student) } : null
      })) });
    } catch (err) { next(err); }
  });
  app.get('/api/v1/conversations/:id/messages', requireAuth, userLimiter, async (req, res, next) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid conversation ID' });
      if (!await Conversation.exists({ _id: req.params.id, members: req.user._id })) return res.status(404).json({ error: 'Conversation not found' });
      const before = req.query.before ? new Date(String(req.query.before)) : new Date();
      if (Number.isNaN(before.getTime())) return res.status(400).json({ error: 'Invalid cursor' });
      // Tiebreak on _id so messages created in the same millisecond are never skipped.
      const filter = { conversation: req.params.id, createdAt: { $lt: before } };
      if (isObjectId(String(req.query.beforeId || ''))) {
        delete filter.createdAt;
        filter.$or = [{ createdAt: { $lt: before } }, { createdAt: before, _id: { $lt: String(req.query.beforeId) } }];
      }
      const messages = await Message.find(filter).sort({ createdAt: -1, _id: -1 }).limit(50).lean();
      res.json({ messages: messages.reverse() });
    } catch (err) { next(err); }
  });

  app.post('/api/v1/reports', requireAuth, userLimiter, blockDemo, async (req, res, next) => {
    try {
      const input = z.object({ reportedUserId: z.string().regex(/^[a-f\d]{24}$/i), conversationId: z.string().regex(/^[a-f\d]{24}$/i).optional(), messageId: z.string().regex(/^[a-f\d]{24}$/i).optional(), reason: z.enum(['harassment', 'inappropriate_content', 'safety_concern', 'spam', 'other']), details: z.string().max(1500).default('') }).parse(req.body);
      if (input.reportedUserId === String(req.user._id)) return res.status(400).json({ error: 'You cannot report yourself' });
      assertNoContactDetails(input.details);
      const reportedUser = await User.findById(input.reportedUserId).select('_id');
      if (!reportedUser) return res.status(404).json({ error: 'Reported user not found' });
      if (input.messageId && !input.conversationId) return res.status(400).json({ error: 'A message report must include its conversation' });
      if (input.conversationId) {
        const convo = await Conversation.findOne({ _id: input.conversationId, members: req.user._id });
        if (!convo) return res.status(404).json({ error: 'Conversation not found' });
        if (!convo.members.some((member) => String(member) === input.reportedUserId)) return res.status(400).json({ error: 'Reported user is not a participant in this conversation' });
        if (input.messageId) {
          const message = await Message.findOne({ _id: input.messageId, conversation: convo._id });
          if (!message) return res.status(400).json({ error: 'The selected message does not belong to this conversation' });
          if (String(message.sender) !== input.reportedUserId) return res.status(400).json({ error: 'The selected message was not sent by the reported user' });
        }
      } else if (input.messageId) {
        return res.status(400).json({ error: 'Invalid message evidence' });
      }
      const report = await Report.create({ reporter: req.user._id, institution: req.user.institution, reportedUser: input.reportedUserId, conversation: input.conversationId, message: input.messageId, reason: input.reason, details: input.details });
      res.status(201).json({ report: { id: String(report._id), status: report.status } });
    } catch (err) { next(err); }
  });
  app.post('/api/v1/blocks/:userId', requireAuth, userLimiter, async (req, res, next) => {
    try {
      if (!/^[a-f\d]{24}$/i.test(req.params.userId)) return res.status(400).json({ error: 'Invalid user ID' });
      if (req.params.userId === String(req.user._id)) return res.status(400).json({ error: 'You cannot block yourself' });
      if (!await User.exists({ _id: req.params.userId })) return res.status(404).json({ error: 'User not found' });
      await UserBlock.updateOne({ blocker: req.user._id, blocked: req.params.userId }, { $setOnInsert: { blocker: req.user._id, blocked: req.params.userId } }, { upsert: true });
      res.json({ ok: true });
    } catch (err) { next(err); }
  });
  app.delete('/api/v1/blocks/:userId', requireAuth, userLimiter, async (req, res, next) => {
    try { await UserBlock.deleteOne({ blocker: req.user._id, blocked: req.params.userId }); res.json({ ok: true }); }
    catch (err) { next(err); }
  });

  app.get('/api/v1/notifications', requireAuth, userLimiter, async (req, res, next) => {
    try { res.json({ notifications: (await Notification.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(50).lean()).map(publicNotification) }); }
    catch (err) { next(err); }
  });
  app.post('/api/v1/notifications/read-all', requireAuth, userLimiter, async (req, res, next) => {
    try { const r = await Notification.updateMany({ user: req.user._id, readAt: null }, { $set: { readAt: new Date() } }); res.json({ ok: true, updated: r.modifiedCount }); }
    catch (err) { next(err); }
  });
  app.patch('/api/v1/notifications/:id/read', requireAuth, userLimiter, async (req, res, next) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid notification ID' });
      const n = await Notification.findOneAndUpdate({ _id: req.params.id, user: req.user._id, readAt: null }, { $set: { readAt: new Date() } }, { new: true }).lean();
      if (!n && !await Notification.exists({ _id: req.params.id, user: req.user._id })) return res.status(404).json({ error: 'Notification not found' });
      res.json({ ok: true });
    } catch (err) { next(err); }
  });

}
