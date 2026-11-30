import { z } from 'zod';
import { Report, AuditLog, ForumCategory, ForumPost, ForumReply, ForumVote } from '../models.js';
import { requireAuth } from '../auth.js';
import { assertNoContactDetails } from '../pii.js';
import { defaultForumCategories, isObjectId, safeForumText, createNotificationSafely, publicForumPost } from '../helpers.js';

export function registerForumRoutes(app, ctx) {
  const { forumWriteLimiter, userLimiter } = ctx;
  // Forum categories and institution-scoped discussions.
  app.get('/api/v1/forum/categories', requireAuth, userLimiter, async (_req, res, next) => {
    try {
      if (!await ForumCategory.exists({})) await ForumCategory.insertMany(defaultForumCategories.map(([name, slug, description]) => ({ name, slug, description })), { ordered: false }).catch((err) => { if (err?.code !== 11000) throw err; });
      res.json({ categories: await ForumCategory.find({ active: true }).sort({ name: 1 }).select('name slug description') });
    } catch (err) { next(err); }
  });

  app.get('/api/v1/forum/posts', requireAuth, userLimiter, async (req, res, next) => {
    try {
      const page = Math.max(1, Math.min(10000, Number.parseInt(req.query.page, 10) || 1));
      const limit = Math.max(1, Math.min(30, Number.parseInt(req.query.limit, 10) || 15));
      const filter = { institution: req.user.institution, status: { $in: ['published', 'locked'] } };
      if (req.query.category && isObjectId(String(req.query.category))) filter.category = String(req.query.category);
      if (req.query.q) { const q = safeForumText(String(req.query.q)).slice(0, 80); if (q) filter.$or = [{ title: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } }, { body: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } }]; }
      const sort = req.query.sort === 'newest' ? { createdAt: -1 } : { lastActivityAt: -1 };
      const [posts, total] = await Promise.all([ForumPost.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).populate('category', 'name slug').select('-__v'), ForumPost.countDocuments(filter)]);
      res.json({ posts: posts.map((post) => publicForumPost(post, req.user._id)), page, limit, total, pages: Math.ceil(total / limit) });
    } catch (err) { next(err); }
  });

  app.post('/api/v1/forum/posts', requireAuth, userLimiter, forumWriteLimiter, async (req, res, next) => {
    try {
      const input = z.object({ categoryId: z.string().regex(/^[a-f\d]{24}$/i), title: z.string().trim().min(8).max(160), body: z.string().trim().min(20).max(10000), tags: z.array(z.string().trim().min(1).max(30)).max(8).default([]) }).strict().parse(req.body);
      assertNoContactDetails(input.title, input.body, ...input.tags);
      const category = await ForumCategory.findOne({ _id: input.categoryId, active: true });
      if (!category) return res.status(400).json({ error: 'Choose an active forum category.' });
      const post = await ForumPost.create({ author: req.user._id, alias: req.user.alias, institution: req.user.institution, category: category._id, title: safeForumText(input.title), body: safeForumText(input.body), tags: [...new Set(input.tags.map((x) => safeForumText(x).toLowerCase()).filter(Boolean))] });
      res.status(201).json({ post: publicForumPost(post, req.user._id) });
    } catch (err) { next(err); }
  });

  app.get('/api/v1/forum/posts/:id', requireAuth, userLimiter, async (req, res, next) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid post ID' });
      const post = await ForumPost.findOne({ _id: req.params.id, institution: req.user.institution, status: { $in: ['published', 'locked'] } }).populate('category', 'name slug');
      if (!post) return res.status(404).json({ error: 'Discussion not found' });
      const replies = await ForumReply.find({ post: post._id, status: 'published' }).sort({ createdAt: 1 }).limit(200).select('alias body parentReply voteCount createdAt author');
      res.json({ post: publicForumPost(post, req.user._id), replies: replies.map((r) => ({ id: String(r._id), alias: r.alias, body: r.body, parentReply: r.parentReply ? String(r.parentReply) : null, voteCount: r.voteCount, createdAt: r.createdAt, isMine: String(r.author) === String(req.user._id) })) });
    } catch (err) { next(err); }
  });

  app.post('/api/v1/forum/posts/:id/replies', requireAuth, userLimiter, forumWriteLimiter, async (req, res, next) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid post ID' });
      const input = z.object({ body: z.string().trim().min(2).max(5000), parentReplyId: z.string().regex(/^[a-f\d]{24}$/i).optional() }).strict().parse(req.body);
      assertNoContactDetails(input.body);
      const post = await ForumPost.findOne({ _id: req.params.id, institution: req.user.institution, status: 'published' });
      if (!post) return res.status(404).json({ error: 'Discussion is unavailable or locked.' });
      let parentReply = null;
      if (input.parentReplyId) { const parent = await ForumReply.findOne({ _id: input.parentReplyId, post: post._id, status: 'published' }); if (!parent) return res.status(400).json({ error: 'Parent reply not found in this discussion.' }); parentReply = parent._id; }
      const reply = await ForumReply.create({ post: post._id, author: req.user._id, alias: req.user.alias, body: safeForumText(input.body), parentReply });
      await ForumPost.updateOne({ _id: post._id }, { $inc: { replyCount: 1 }, $set: { lastActivityAt: new Date() } });
      if (String(post.author) !== String(req.user._id)) await createNotificationSafely({ user: post.author, kind: 'forum_reply', message: `${req.user.alias} replied to your forum discussion.` });
      res.status(201).json({ reply: { id: String(reply._id), alias: reply.alias, body: reply.body, parentReply: reply.parentReply, voteCount: reply.voteCount, createdAt: reply.createdAt, isMine: true } });
    } catch (err) { next(err); }
  });

  app.patch('/api/v1/forum/posts/:id', requireAuth, userLimiter, async (req, res, next) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid post ID' });
      const input = z.object({ title: z.string().trim().min(8).max(160).optional(), body: z.string().trim().min(20).max(10000).optional() }).strict().refine((v) => Object.keys(v).length > 0).parse(req.body);
      assertNoContactDetails(input.title, input.body);
      const post = await ForumPost.findOne({ _id: req.params.id, author: req.user._id, institution: req.user.institution, status: 'published' });
      if (!post) return res.status(404).json({ error: 'Editable discussion not found' });
      if (input.title) post.title = safeForumText(input.title); if (input.body) post.body = safeForumText(input.body); await post.save(); res.json({ post: publicForumPost(post, req.user._id) });
    } catch (err) { next(err); }
  });

  app.post('/api/v1/forum/posts/:id/vote', requireAuth, userLimiter, forumWriteLimiter, async (req, res, next) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid post ID' });
      const post = await ForumPost.findOne({ _id: req.params.id, institution: req.user.institution, status: { $in: ['published', 'locked'] } });
      if (!post) return res.status(404).json({ error: 'Discussion not found' });
      if (String(post.author) === String(req.user._id)) return res.status(400).json({ error: 'You cannot vote on your own post.' });
      await ForumVote.create({ voter: req.user._id, targetType: 'post', target: post._id, value: 1 });
      await ForumPost.updateOne({ _id: post._id }, { $inc: { voteCount: 1 } });
      res.json({ ok: true, voteCount: post.voteCount + 1 });
    } catch (err) { if (err?.code === 11000) return res.status(409).json({ error: 'You have already voted on this post.' }); next(err); }
  });

  app.delete('/api/v1/forum/replies/:id', requireAuth, userLimiter, async (req, res, next) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid reply ID' });
      const reply = await ForumReply.findOne({ _id: req.params.id, status: 'published' });
      const post = reply && await ForumPost.findOne({ _id: reply.post, institution: req.user.institution }).select('_id');
      if (!reply || !post) return res.status(404).json({ error: 'Reply not found' });
      const moderating = String(reply.author) !== String(req.user._id);
      if (moderating && !['moderator', 'admin'].includes(req.user.role)) return res.status(403).json({ error: 'Only the author or an authorized moderator can remove this reply.' });
      const removed = await ForumReply.findOneAndUpdate({ _id: reply._id, status: 'published' }, { $set: { status: 'removed' } });
      if (removed) {
        await ForumPost.updateOne({ _id: post._id }, { $inc: { replyCount: -1 } });
        await ForumPost.updateOne({ _id: post._id, acceptedReply: reply._id }, { $set: { acceptedReply: null } });
        await AuditLog.create({ actor: req.user._id, action: 'forum_reply.removed', targetType: 'ForumReply', targetId: String(reply._id), metadata: { moderation: moderating } });
      }
      res.json({ ok: true });
    } catch (err) { next(err); }
  });

  app.patch('/api/v1/forum/posts/:id/accepted-answer', requireAuth, userLimiter, async (req, res, next) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid post ID' });
      const input = z.object({ replyId: z.string().regex(/^[a-f\d]{24}$/i).nullable() }).strict().parse(req.body);
      const post = await ForumPost.findOne({ _id: req.params.id, author: req.user._id, institution: req.user.institution, status: 'published' });
      if (!post) return res.status(404).json({ error: 'Only the discussion author can select an answer.' });
      if (input.replyId && !await ForumReply.exists({ _id: input.replyId, post: post._id, status: 'published' })) return res.status(400).json({ error: 'Answer must belong to this discussion.' });
      post.acceptedReply = input.replyId; await post.save(); res.json({ ok: true, acceptedReply: post.acceptedReply });
    } catch (err) { next(err); }
  });

  app.delete('/api/v1/forum/posts/:id', requireAuth, userLimiter, async (req, res, next) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid post ID' });
      const post = await ForumPost.findOne({ _id: req.params.id, institution: req.user.institution, status: { $in: ['published', 'locked'] } });
      if (!post) return res.status(404).json({ error: 'Discussion not found' });
      if (String(post.author) !== String(req.user._id) && !['moderator', 'admin'].includes(req.user.role)) return res.status(403).json({ error: 'Only the author or an authorized moderator can withdraw this post.' });
      post.status = 'removed'; await post.save();
      await AuditLog.create({ actor: req.user._id, action: 'forum_post.withdrawn', targetType: 'ForumPost', targetId: String(post._id), metadata: { moderation: String(post.author) !== String(req.user._id) } });
      res.json({ ok: true });
    } catch (err) { next(err); }
  });

  app.post('/api/v1/forum/posts/:id/report', requireAuth, userLimiter, forumWriteLimiter, async (req, res, next) => {
    try {
      if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid post ID' });
      const input = z.object({ reason: z.enum(['harassment', 'inappropriate_content', 'safety_concern', 'spam', 'other']), details: z.string().max(1500).default('') }).strict().parse(req.body);
      assertNoContactDetails(input.details);
      const post = await ForumPost.findOne({ _id: req.params.id, institution: req.user.institution });
      if (!post) return res.status(404).json({ error: 'Discussion not found' });
      if (String(post.author) === String(req.user._id)) return res.status(400).json({ error: 'You cannot report your own post.' });
      const report = await Report.create({ reporter: req.user._id, institution: req.user.institution, reportedUser: post.author, reason: input.reason, details: `[Forum post ${post._id}] ${input.details}`.slice(0, 1500) });
      res.status(201).json({ report: { id: String(report._id), status: report.status } });
    } catch (err) { next(err); }
  });

}
