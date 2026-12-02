import express from 'express';
import crypto from 'node:crypto';


import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { rateLimit, ipKeyGenerator } from './ratelimit.js';

import { User } from './models.js';
import { config } from './config.js';
import { CSRF_COOKIE, createCsrfToken, csrfCookieOptions } from './auth.js';

import { logger, requestId, serializeError } from './logger.js';





import { observeHttp, timed, elapsed } from './observability.js';

export { publicApplication, adminApplication } from './helpers.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerSsoRoutes } from './routes/sso.js';
import { registerMentoringRoutes } from './routes/mentoring.js';
import { registerMatchingQueueRoutes } from './routes/matchingQueue.js';
import { registerGroupSessionsRoutes } from './routes/groupSessions.js';
import { registerChatRoutes } from './routes/chat.js';
import { registerModerationRoutes } from './routes/moderation.js';
import { registerMentorApplicationsRoutes } from './routes/mentorApplications.js';
import { registerForumRoutes } from './routes/forum.js';
import { registerAccountRoutes } from './routes/account.js';
import { registerOpsRoutes } from './routes/ops.js';
import { registerAiRoutes } from './routes/ai.js';


export function createApp() {
  const app = express();
  const userKey = (req) => (req.user ? `u:${req.user._id}` : ipKeyGenerator(req.ip));
  // These run after requireAuth, so key by account: shared campus NAT IPs must not throttle everyone together.
  const aiLimiter = rateLimit({ name: 'ai', windowMs: 60_000, limit: 8, standardHeaders: true, legacyHeaders: false, keyGenerator: userKey });
  const forumWriteLimiter = rateLimit({ name: 'forum-write', windowMs: 60_000, limit: 20, standardHeaders: true, legacyHeaders: false, keyGenerator: userKey });
  const userLimiter = rateLimit({ name: 'user', windowMs: 60_000, limit: 300, standardHeaders: true, legacyHeaders: false, keyGenerator: userKey });
  const heavyWriteLimiter = rateLimit({ name: 'heavy-write', windowMs: 60_000, limit: 20, standardHeaders: true, legacyHeaders: false, keyGenerator: userKey });
  const idUploadLimiter = rateLimit({ name: 'id-upload', windowMs: 60 * 60_000, limit: 5, standardHeaders: true, legacyHeaders: false });
  app.disable('x-powered-by');
  // Behind Vercel/Render/Nginx req.ip is the proxy unless Express is told how many hops to trust.
  app.set('trust proxy', config.TRUST_PROXY);
  app.use(requestId);
  app.use(helmet());
  app.use(cors({ origin: config.CLIENT_ORIGIN, credentials: true }));
  // The ID-upload route reads a raw body, so the global JSON parser must not touch it.
  const jsonParser = express.json({ limit: '32kb' });
  app.use((req, res, next) => (/^\/api\/v1\/mentor-applications\/[a-f\d]{24}\/id$/i.test(req.path) ? next() : jsonParser(req, res, next)));
  app.use(cookieParser());
  app.use((req, res, next) => { const started = timed(); res.on('finish', () => { const route = req.route?.path ? `${req.baseUrl || ''}${req.route.path}` : req.path.replace(/[a-f\d]{24}/gi, ':id'); const durationMs = elapsed(started); observeHttp({ method: req.method, route, status: res.statusCode, durationMs }); if (route !== '/api/v1/health' && route !== '/api/v1/ready') logger.info('http_request', { id: req.id, method: req.method, route, status: res.statusCode, durationMs }); }); next(); });
  // Double-submit CSRF protection for all state-changing browser requests.
  app.get('/api/v1/csrf', (_req, res) => {
    const existing = _req.cookies?.[CSRF_COOKIE];
    const token = typeof existing === 'string' && /^[a-f0-9]{64}$/.test(existing) ? existing : createCsrfToken();
    res.cookie(CSRF_COOKIE, token, csrfCookieOptions());
    res.set('Cache-Control', 'no-store');
    res.json({ csrfToken: token });
  });
  app.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.get('origin');
    if (origin !== config.CLIENT_ORIGIN) return res.status(403).json({ error: 'Invalid request origin' });
    const cookieToken = req.cookies?.[CSRF_COOKIE];
    const headerToken = req.get('x-csrf-token');
    if (!cookieToken || !headerToken || cookieToken.length !== headerToken.length || !crypto.timingSafeEqual(Buffer.from(cookieToken), Buffer.from(headerToken))) {
      return res.status(403).json({ error: 'CSRF validation failed. Refresh and try again.' });
    }
    next();
  });
  const credentialLimiter = rateLimit({ name: 'credential', windowMs: 15 * 60_000, limit: config.AUTH_RATE_LIMIT_MAX, standardHeaders: true, legacyHeaders: false });
  for (const route of ['login', 'register', 'forgot-password', 'reset-password', 'change-password']) app.use(`/api/v1/auth/${route}`, credentialLimiter);
  app.get('/api/v1/health', (_req, res) => res.set('Cache-Control', 'no-store').json({ status: 'ok', service: 'maskchat-api', uptimeSeconds: Math.round(process.uptime()) }));
  app.get('/api/v1/ready', (_req, res) => { const ready = User.db.readyState === 1; res.set('Cache-Control', 'no-store').status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not_ready', database: ready ? 'connected' : 'disconnected' }); });
  // Revocation must also end live sockets, otherwise a banned/logged-out user keeps chatting until the tab closes.
  const kickSockets = (userId) => { try { req_io()?.in(`user:${userId}`).disconnectSockets(true); } catch { /* best effort */ } };
  let ioRef = null; const req_io = () => ioRef; app.set('setIo', (io) => { ioRef = io; });
  const ctx = { userKey, aiLimiter, forumWriteLimiter, userLimiter, heavyWriteLimiter, idUploadLimiter, credentialLimiter, kickSockets };
  registerAuthRoutes(app, ctx);
  registerSsoRoutes(app, ctx);
  registerMentoringRoutes(app, ctx);
  registerMatchingQueueRoutes(app, ctx);
  registerGroupSessionsRoutes(app, ctx);
  registerChatRoutes(app, ctx);
  registerModerationRoutes(app, ctx);
  registerMentorApplicationsRoutes(app, ctx);
  registerForumRoutes(app, ctx);
  registerAccountRoutes(app, ctx);
  registerOpsRoutes(app, ctx);
  registerAiRoutes(app, ctx);

  app.use((err, _req, res, _next) => {
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Request body exceeds the configured size limit.' });
    if (err?.name === 'ZodError') return res.status(400).json({ error: 'Invalid request', details: err.issues.map((x) => ({ path: x.path.join('.'), message: x.message })) });
    if (err?.code === 11000) return res.status(409).json({ error: 'A record with those details already exists' });
    if (err?.name === 'ValidationError' || err?.name === 'CastError') return res.status(400).json({ error: 'Invalid data' });
    if (err?.expose && err.status) return res.status(err.status).json({ error: err.message });
    // Always log unexpected errors (including production) with the request ID so a 500 can be traced.
    logger.error('unhandled_error', { id: _req.id, method: _req.method, path: _req.path, ...serializeError(err) });
    res.status(500).json({ error: 'Unexpected server error', requestId: _req.id });
  });
  return app;
}

