import crypto from 'node:crypto';
import { z } from 'zod';
import { User, AuditLog, PasswordReset } from '../models.js';
import { config } from '../config.js';
import { requireAuth, blockDemo, hashPassword, checkPassword, setSessionCookie, clearSessionCookie, publicUser, revokeSessionFromRequest } from '../auth.js';
import { logger, serializeError } from '../logger.js';
import { sendMail } from '../mailer.js';
import { promoteBootstrapAdmin } from '../bootstrap.js';
import { ensureDemoUser, demoAccountList, DEMO_ACCOUNTS } from '../demo.js';
import { escapeRegex, parseInstitutionalEmail } from '../helpers.js';

export function registerAuthRoutes(app, ctx) {
  const { userLimiter, kickSockets } = ctx;

  app.post('/api/v1/auth/register', async (req, res, next) => {
    try {
      if (config.NODE_ENV === 'production') return res.status(503).json({ error: 'Institutional sign-up is unavailable until verified institutional SSO is configured.' });
      if (!config.ALLOW_DEV_AUTH) return res.status(403).json({ error: 'Local registration is disabled.' });
      const input = z.object({
        email: z.string().email().max(254).transform((v) => v.toLowerCase()),
        password: z.string().min(10).max(128),
        alias: z.string().trim().min(2).max(40),
        institution: z.string().trim().min(2).max(120),
        role: z.literal('student').default('student'),
        interests: z.array(z.string().trim().min(1).max(40)).max(12).default([])
      }).parse(req.body);
      if (config.REQUIRE_INSTITUTION_DOMAIN && !config.INSTITUTION_DOMAINS.some((domain) => input.email.endsWith(`@${domain}`))) return res.status(400).json({ error: 'Use an approved institutional email address.' });
      const institutionParts = parseInstitutionalEmail(input.email) || {};
      // Reuse the existing spelling of an institution so "Demo University" and "demo university" cannot split scoping.
      const existingInstitution = await User.findOne({ institution: new RegExp(`^${escapeRegex(input.institution)}$`, 'i') }).select('institution').lean();
      if (existingInstitution) input.institution = existingInstitution.institution;
      const { password, ...profile } = input; // never pass the plaintext password into the model (strict schema would reject it)
      const user = await User.create({ ...profile, ...institutionParts, role: 'student', institutionVerifiedAt: null, passwordHash: await hashPassword(password) });
      setSessionCookie(res, user);
      res.status(201).json({ user: publicUser(user) });
    } catch (err) { next(err); }
  });

  app.post('/api/v1/auth/login', async (req, res, next) => {
    try {
      const input = z.object({ email: z.string().email().transform((v) => v.toLowerCase()), password: z.string().min(1).max(128) }).parse(req.body);
      const user = await User.findOne({ email: input.email }).select('+passwordHash +email +institutionVerifiedAt +tokenVersion');
      // Always run bcrypt (against a dummy hash when the account is missing) so timing does not reveal registered emails.
      const passwordOk = await checkPassword(input.password, user?.passwordHash);
      if (!user || user.isDemo || !passwordOk || user.isBanned) return res.status(401).json({ error: 'Invalid email or password' });
      if (config.ADMIN_EMAIL && user.email === config.ADMIN_EMAIL && user.role !== 'admin') { await promoteBootstrapAdmin(); user.role = 'admin'; }
      if (config.NODE_ENV === 'production' && !user.institutionVerifiedAt) return res.status(403).json({ error: 'Institutional identity has not been verified. Use your institution sign-in.' });
      setSessionCookie(res, user);
      res.json({ user: publicUser(user) });
    } catch (err) { next(err); }
  });
  // Public demo access (opt-in via DEMO_MODE=true). Signs the visitor into a shared, sandboxed demo account.
  app.get('/api/v1/auth/demo', (_req, res) => {
    res.set('Cache-Control', 'no-store').json({ enabled: config.DEMO_MODE, accounts: config.DEMO_MODE ? demoAccountList() : [], sessionMinutes: config.DEMO_SESSION_MINUTES });
  });
  app.post('/api/v1/auth/demo', async (req, res, next) => {
    try {
      if (!config.DEMO_MODE) return res.status(404).json({ error: 'Demo access is not enabled.' });
      const input = z.object({ role: z.enum(Object.keys(DEMO_ACCOUNTS)) }).strict().parse(req.body);
      const user = await ensureDemoUser(input.role);
      if (!user || user.isBanned) return res.status(503).json({ error: 'The demo account is temporarily unavailable.' });
      setSessionCookie(res, user, { demo: true });
      res.json({ user: publicUser(user) });
    } catch (err) { next(err); }
  });
  app.post('/api/v1/auth/logout', async (req, res) => { const uid = await revokeSessionFromRequest(req).catch(() => null); if (uid) kickSockets(uid); clearSessionCookie(res); res.json({ ok: true }); });
  app.post('/api/v1/auth/change-password', requireAuth, userLimiter, blockDemo, async (req, res, next) => {
    try {
      const input = z.object({ currentPassword: z.string().min(1).max(128), newPassword: z.string().min(10).max(128) }).strict().parse(req.body);
      const user = await User.findById(req.user._id).select('+passwordHash +tokenVersion');
      if (!await checkPassword(input.currentPassword, user.passwordHash)) return res.status(401).json({ error: 'Current password is incorrect.' });
      user.passwordHash = await hashPassword(input.newPassword); user.tokenVersion = (user.tokenVersion || 0) + 1; await user.save();
      setSessionCookie(res, user); kickSockets(String(user._id));
      await AuditLog.create({ actor: user._id, action: 'account.password_changed', targetType: 'User', targetId: String(user._id) });
      res.json({ ok: true });
    } catch (err) { next(err); }
  });
  app.post('/api/v1/auth/forgot-password', async (req, res, next) => {
    try {
      const { email } = z.object({ email: z.string().email().max(254).transform((v) => v.toLowerCase()) }).strict().parse(req.body);
      const user = await User.findOne({ email, isDemo: false, isBanned: false }).select('_id +email');
      if (user) {
        // One mail per 2 minutes per account so the endpoint cannot be used to flood a victim's inbox.
        if (await PasswordReset.exists({ user: user._id, expiresAt: { $gt: new Date(Date.now() + 28 * 60_000) } })) return res.json({ ok: true, message: 'If that account exists, a reset link has been sent.' });
        const raw = crypto.randomBytes(32).toString('hex');
        await PasswordReset.deleteMany({ user: user._id });
        await PasswordReset.create({ user: user._id, tokenHash: crypto.createHash('sha256').update(raw).digest('hex'), expiresAt: new Date(Date.now() + 30 * 60_000) });
        await sendMail({ to: email, subject: 'Reset your MaskChat password', text: `Use this link within 30 minutes to choose a new password:\n${config.CLIENT_ORIGIN}/reset-password?token=${raw}\n\nIf you did not ask for this, ignore this email.` }).catch((e) => logger.error('mail_failed', serializeError(e)));
      }
      // Same response whether or not the account exists.
      res.json({ ok: true, message: 'If that account exists, a reset link has been sent.' });
    } catch (err) { next(err); }
  });
  app.post('/api/v1/auth/reset-password', async (req, res, next) => {
    try {
      const input = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/), password: z.string().min(10).max(128) }).strict().parse(req.body);
      const reset = await PasswordReset.findOneAndUpdate({ tokenHash: crypto.createHash('sha256').update(input.token).digest('hex'), usedAt: null, expiresAt: { $gt: new Date() } }, { $set: { usedAt: new Date() } });
      if (!reset) return res.status(400).json({ error: 'This reset link is invalid or has expired.' });
      await User.updateOne({ _id: reset.user }, { $set: { passwordHash: await hashPassword(input.password) }, $inc: { tokenVersion: 1 } }); kickSockets(String(reset.user));
      await AuditLog.create({ actor: reset.user, action: 'account.password_reset', targetType: 'User', targetId: String(reset.user) });
      res.json({ ok: true });
    } catch (err) { next(err); }
  });
  app.get('/api/v1/auth/me', requireAuth, userLimiter, (req, res) => res.json({ user: publicUser(req.user) }));

}
