import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import { User, Conversation, Message, UserBlock, MentorApplication } from './models.js';
import { config } from './config.js';
import { isCurrentToken } from './auth.js';
import { containsContactDetails, PII_ERROR } from './pii.js';
import { observeSocketEvent, timed, elapsed, incrementMetric } from './observability.js';

const blockedWords = [/\b(?:kill yourself|go die)\b/i];
function safeMessage(body) {
  const value = String(body || '').trim();
  if (!value || value.length > 4000) return { ok: false, error: 'Messages must be between 1 and 4000 characters.' };
  if (containsContactDetails(value)) return { ok: false, error: PII_ERROR };
  if (blockedWords.some((pattern) => pattern.test(value))) return { ok: false, error: 'Please keep messages respectful.' };
  return { ok: true, value };
}

export async function attachRedisAdapter(io) {
  if (!config.REDIS_URL) return false;
  // Optional: required only when running more than one API instance (with sticky sessions).
  const [{ createAdapter }, { createClient }] = await Promise.all([import('@socket.io/redis-adapter'), import('redis')]);
  const pub = createClient({ url: config.REDIS_URL }); const sub = pub.duplicate();
  await Promise.all([pub.connect(), sub.connect()]);
  io.adapter(createAdapter(pub, sub));
  io.redisClients = [pub, sub]; // closed on shutdown so the process can exit cleanly
  return true;
}

export async function closeRedisAdapter(io) { await Promise.allSettled((io.redisClients || []).map((c) => c.quit())); }

export function attachSocketServer(httpServer) {
  const io = new Server(httpServer, { cors: { origin: config.CLIENT_ORIGIN, credentials: true }, maxHttpBufferSize: 1e5 });
  io.use(async (socket, next) => {
    try {
      if (socket.handshake.headers.origin !== config.CLIENT_ORIGIN) return next(new Error('Invalid request origin'));
      const cookie = socket.handshake.headers.cookie || '';
      const token = cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith('maskchat_session='))?.split('=').slice(1).join('=');
      if (!token) return next(new Error('Authentication required'));
      const payload = jwt.verify(decodeURIComponent(token), config.COOKIE_SECRET, { issuer: 'maskchat' });
      const user = await User.findById(payload.sub).select('+institutionVerifiedAt +tokenVersion');
      if (!user || user.isBanned || !isCurrentToken(payload, user)) return next(new Error('Authentication required'));
      if (user.isDemo) { if (!config.DEMO_MODE || payload.demo !== true) return next(new Error('Authentication required')); }
      else if (config.NODE_ENV === 'production' && !user.institutionVerifiedAt) return next(new Error('Authentication required'));
      socket.data.user = { id: String(user._id), alias: user.alias, role: user.role };
      next();
    } catch { next(new Error('Authentication required')); }
  });
  io.on('connection', (socket) => {
    // User-scoped delivery rooms let us re-check current conversation membership before each emit.
    socket.join(`user:${socket.data.user.id}`);
    const messageTimes = [];
    const joinTimes = [];
    // Membership cache for best-effort typing events only; sends always re-check the database.
    const memberCache = new Map();
    let lastTyping = 0;
    socket.on('conversation:join', async ({ conversationId } = {}, ack = () => {}) => {
      const started = timed();
      try {
        const now = Date.now();
        while (joinTimes.length && now - joinTimes[0] > 60_000) joinTimes.shift();
        if (joinTimes.length >= 30) return ack({ error: 'Too many join attempts. Please wait.' });
        joinTimes.push(now);
        if (typeof conversationId !== 'string' || conversationId.length > 100) return ack({ error: 'Invalid conversation' });
        const convo = await Conversation.findOne({ _id: conversationId, members: socket.data.user.id });
        if (!convo) return ack({ error: 'Conversation not found' });
        if (socket.data.user.role === 'mentor' && !await MentorApplication.exists({ applicant: socket.data.user.id, status: 'approved' })) return ack({ error: 'Mentor privileges are not currently approved.' });
        observeSocketEvent('conversation_join', elapsed(started), true); ack({ ok: true });
      } catch { observeSocketEvent('conversation_join', elapsed(started), false); ack({ error: 'Unable to join conversation' }); }
    });
    socket.on('message:send', async (payload = {}, ack = () => {}) => {
      const started = timed();
      try {
        const now = Date.now();
        while (messageTimes.length && now - messageTimes[0] > 10_000) messageTimes.shift();
        if (messageTimes.length >= 20) return ack({ error: 'You are sending messages too quickly. Please pause briefly.' });
        messageTimes.push(now);
        const { conversationId, body, clientMessageId } = payload;
        if (typeof conversationId !== 'string' || typeof clientMessageId !== 'string' || clientMessageId.length > 100) return ack({ error: 'Invalid message payload' });
        const checked = safeMessage(body);
        if (!checked.ok) return ack({ error: checked.error });
        const convo = await Conversation.findOne({ _id: conversationId, members: socket.data.user.id }).select('members').lean();
        if (!convo) return ack({ error: 'Conversation not found' });
        if (socket.data.user.role === 'mentor' && !await MentorApplication.exists({ applicant: socket.data.user.id, status: 'approved' })) return ack({ error: 'Mentor privileges are not currently approved.' });
        const blocked = await UserBlock.exists({ $or: [
          { blocker: socket.data.user.id, blocked: { $in: convo.members.filter((id) => String(id) !== socket.data.user.id) } },
          { blocked: socket.data.user.id, blocker: { $in: convo.members.filter((id) => String(id) !== socket.data.user.id) } }
        ] });
        if (blocked) return ack({ error: 'Messaging is unavailable because one participant has blocked the other.' });
        const message = await Message.findOneAndUpdate(
          { conversation: convo._id, sender: socket.data.user.id, clientMessageId },
          { $setOnInsert: { conversation: convo._id, sender: socket.data.user.id, senderAlias: socket.data.user.alias, body: checked.value, clientMessageId } },
          { upsert: true, new: true, runValidators: true }
        );
        await Conversation.updateOne({ _id: convo._id }, { $max: { lastMessageAt: message.createdAt } });
        const event = {
          id: String(message._id), conversationId, senderId: String(message.sender),
          senderAlias: message.senderAlias, body: message.body, createdAt: message.createdAt,
          clientMessageId: message.clientMessageId
        };
        // Do not broadcast to a stale conversation room: a user removed from a group may still
        // have an old socket subscription. Deliver only to members in the current DB record.
        for (const memberId of convo.members) io.to(`user:${String(memberId)}`).emit('message:new', event);
        incrementMetric('messages_sent'); observeSocketEvent('message_send', elapsed(started), true); ack({ ok: true, messageId: String(message._id) });
      } catch (err) {
        observeSocketEvent('message_send', elapsed(started), false);
        if (err?.code === 11000) return ack({ ok: false, error: 'Duplicate message' });
        ack({ error: 'Message could not be sent' });
      }
    });
    socket.on('conversation:typing', async ({ conversationId, typing } = {}) => {
      if (typeof conversationId !== 'string' || conversationId.length > 100) return;
      const now = Date.now();
      // Always let "stopped typing" through; throttle "started typing" to one event per second.
      if (typing && now - lastTyping < 1000) return;
      if (typing) lastTyping = now;
      try {
        let entry = memberCache.get(conversationId);
        if (!entry || entry.expires < now) {
          const convo = await Conversation.findOne({ _id: conversationId, members: socket.data.user.id }).select('members').lean();
          if (!convo) { memberCache.delete(conversationId); return; }
          if (memberCache.size > 50) memberCache.clear();
          entry = { members: convo.members.map(String), expires: now + 30_000 };
          memberCache.set(conversationId, entry);
        }
        const event = { conversationId, alias: socket.data.user.alias, typing: Boolean(typing) };
        for (const memberId of entry.members) {
          if (memberId !== socket.data.user.id) io.to(`user:${memberId}`).emit('conversation:typing', event);
        }
      } catch { /* Typing indicators are best-effort and must not affect messaging. */ }
    });
  });
  return io;
}
