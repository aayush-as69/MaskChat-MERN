import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import * as oidc from 'openid-client';
import { User, AuditLog } from '../models.js';
import { config } from '../config.js';
import { setSessionCookie } from '../auth.js';
import { hashPassword } from '../auth.js';
import { logger, serializeError } from '../logger.js';

const FLOW_COOKIE = 'maskchat_sso';
let discovered = null;
// Plain-HTTP identity providers are only accepted outside production (local mock IdP in tests).
const insecureOk = config.NODE_ENV !== 'production' && String(config.OIDC_ISSUER).startsWith('http://');
const discover = () => (discovered ||= oidc.discovery(new URL(config.OIDC_ISSUER), config.OIDC_CLIENT_ID, config.OIDC_CLIENT_SECRET, undefined, insecureOk ? { execute: [oidc.allowInsecureRequests] } : undefined).catch((error) => { discovered = null; throw error; }));

// Verified institutional sign-in (OpenID Connect, authorization code + PKCE). Disabled unless OIDC_* is configured.
export function registerSsoRoutes(app, ctx) {
  const { credentialLimiter } = ctx;
  app.get('/api/v1/auth/sso/status', (_req, res) => res.json({ enabled: config.SSO_ENABLED }));

  app.get('/api/v1/auth/sso/login', credentialLimiter, async (_req, res, next) => {
    try {
      if (!config.SSO_ENABLED) return res.status(404).json({ error: 'SSO is not configured.' });
      const oidcConfig = await discover();
      const verifier = oidc.randomPKCECodeVerifier();
      const state = oidc.randomState();
      const nonce = oidc.randomNonce();
      const url = oidc.buildAuthorizationUrl(oidcConfig, {
        redirect_uri: config.OIDC_REDIRECT_URI, scope: 'openid email profile', state, nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256'
      });
      const flow = jwt.sign({ verifier, state, nonce }, config.COOKIE_SECRET, { expiresIn: '10m', issuer: 'maskchat-sso' });
      res.cookie(FLOW_COOKIE, flow, { httpOnly: true, secure: config.COOKIE_SECURE, sameSite: 'lax', path: '/api/v1/auth/sso', maxAge: 10 * 60_000 });
      res.redirect(url.href);
    } catch (err) { next(err); }
  });

  app.get('/api/v1/auth/sso/callback', credentialLimiter, async (req, res) => {
    const fail = (reason) => res.redirect(`${config.CLIENT_ORIGIN}/login?sso_error=${encodeURIComponent(reason)}`);
    try {
      if (!config.SSO_ENABLED) return fail('not_configured');
      const flow = jwt.verify(req.cookies?.[FLOW_COOKIE] || '', config.COOKIE_SECRET, { issuer: 'maskchat-sso' });
      res.clearCookie(FLOW_COOKIE, { path: '/api/v1/auth/sso' });
      const oidcConfig = await discover();
      const current = new URL(config.OIDC_REDIRECT_URI); current.search = new URL(req.originalUrl, 'http://x').search;
      const tokens = await oidc.authorizationCodeGrant(oidcConfig, current, { pkceCodeVerifier: flow.verifier, expectedState: flow.state, expectedNonce: flow.nonce, idTokenExpected: true });
      const claims = tokens.claims();
      const email = String(claims?.email || '').toLowerCase();
      if (!email || claims.email_verified !== true) return fail('email_not_verified');
      const institution = config.SSO_INSTITUTION_MAP[email.split('@')[1]];
      if (!institution) return fail('institution_not_allowed');
      let user = await User.findOne({ email }).select('+institutionVerifiedAt +tokenVersion');
      if (user?.isBanned || user?.deletedAt) return fail('account_unavailable');
      if (!user) {
        user = await User.create({ email, alias: `Student-${crypto.randomBytes(3).toString('hex')}`, institution, role: 'student', institutionVerifiedAt: new Date(), passwordHash: await hashPassword(crypto.randomBytes(24).toString('hex')) });
        await AuditLog.create({ actor: user._id, action: 'auth.sso_registered', targetType: 'User', targetId: String(user._id) });
      } else if (!user.institutionVerifiedAt) {
        await User.updateOne({ _id: user._id }, { $set: { institutionVerifiedAt: new Date(), institution } });
      }
      setSessionCookie(res, user);
      res.redirect(`${config.CLIENT_ORIGIN}/app`);
    } catch (error) { logger.warn('sso_callback_failed', serializeError(error)); fail('sign_in_failed'); }
  });
}
