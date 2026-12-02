import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { User, MentorProfile, Session, Message, Notification, AuditLog, MentorApplication, ForumPost, ForumReply, AIUsage, MatchRequest, PasswordReset } from '../models.js';
import { requireAuth, blockDemo, hashPassword, checkPassword, clearSessionCookie } from '../auth.js';
import { idStorageDir } from '../helpers.js';

export function registerAccountRoutes(app, ctx) {
  const { userLimiter, kickSockets } = ctx;
  // Data portability and erasure.
  app.get('/api/v1/account/export', requireAuth, userLimiter, blockDemo, async (req, res, next) => {
    try {
      const uid = req.user._id;
      const [sessions, messages, posts, replies, notifications, application] = await Promise.all([
        Session.find({ $or: [{ student: uid }, { mentor: uid }, { participants: uid }] }).select('topic format status scheduledAt createdAt').limit(1000).lean(),
        Message.find({ sender: uid }).select('conversation body createdAt').sort({ createdAt: -1 }).limit(5000).lean(),
        ForumPost.find({ author: uid }).select('title body tags status createdAt').lean(),
        ForumReply.find({ author: uid }).select('post body status createdAt').lean(),
        Notification.find({ user: uid }).select('kind message readAt createdAt').limit(500).lean(),
        MentorApplication.find({ applicant: uid }).select('pathway skills evidence status createdAt').lean()
      ]);
      await AuditLog.create({ actor: uid, action: 'account.exported', targetType: 'User', targetId: String(uid) });
      res.set({ 'Content-Disposition': 'attachment; filename="maskchat-export.json"', 'Cache-Control': 'no-store' });
      res.json({ exportedAt: new Date().toISOString(), account: { email: req.user.email, alias: req.user.alias, institution: req.user.institution, role: req.user.role, interests: req.user.interests || [] }, sessions, messages, forumPosts: posts, forumReplies: replies, notifications, mentorApplications: application });
    } catch (err) { next(err); }
  });
  app.delete('/api/v1/account', requireAuth, userLimiter, blockDemo, async (req, res, next) => {
    try {
      const { password } = z.object({ password: z.string().min(1).max(128) }).strict().parse(req.body);
      if (['admin', 'moderator', 'institution_admin'].includes(req.user.role)) return res.status(403).json({ error: 'Staff accounts must be removed by a platform administrator.' });
      const user = await User.findById(req.user._id).select('+passwordHash');
      if (!await checkPassword(password, user.passwordHash)) return res.status(401).json({ error: 'Password is incorrect.' });
      const uid = user._id; const now = new Date();
      const documents = await MentorApplication.find({ applicant: uid, 'document.storageName': { $exists: true } }).select('+document.storageName');
      await Promise.all(documents.map((d) => fs.unlink(path.join(idStorageDir(), path.basename(d.document.storageName))).catch(() => {})));
      await Promise.all([
        User.updateOne({ _id: uid }, { $set: { alias: 'Deleted user', email: `deleted-${uid}@deleted.invalid`, passwordHash: await hashPassword(crypto.randomBytes(24).toString('hex')), interests: [], isBanned: true, deletedAt: now, institutionVerifiedAt: null }, $unset: { studentCode: 1 }, $inc: { tokenVersion: 1 } }),
        MentorProfile.deleteOne({ user: uid }),
        MentorApplication.updateMany({ applicant: uid }, { $unset: { document: 1 }, $set: { evidence: '', skills: [] } }),
        Notification.deleteMany({ user: uid }), AIUsage.deleteMany({ user: uid }), PasswordReset.deleteMany({ user: uid }),
        MatchRequest.updateMany({ requester: uid, status: { $in: ['queued', 'offered', 'processing', 'accepting'] } }, { $set: { status: 'cancelled', processedAt: now }, $unset: { offeredMentor: 1, offeredMentors: 1, expiresAt: 1 } }),
        Session.updateMany({ format: 'individual', status: { $in: ['requested', 'accepted', 'active'] }, $or: [{ student: uid }, { mentor: uid }] }, { $set: { status: 'cancelled', endedAt: now }, $unset: { activePairKey: 1 } }),
        Message.updateMany({ sender: uid }, { $set: { senderAlias: 'Deleted user' } }),
        ForumPost.updateMany({ author: uid }, { $set: { alias: 'Deleted user' } }), ForumReply.updateMany({ author: uid }, { $set: { alias: 'Deleted user' } })
      ]);
      await AuditLog.create({ actor: uid, action: 'account.deleted', targetType: 'User', targetId: String(uid) });
      kickSockets(String(uid)); clearSessionCookie(res);
      res.json({ ok: true });
    } catch (err) { next(err); }
  });

}
