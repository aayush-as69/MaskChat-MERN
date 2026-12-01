// End-to-end OIDC test against an in-process mock identity provider (authorization code + PKCE, signed ID tokens).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import net from 'node:net';
import express from 'express';

const uri = process.env.MONGO_TEST_URI;
const skip = uri ? false : 'MONGO_TEST_URI not set';
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

let idp; let idpPort; let apiPort; let apiServer; let mongoose; let jose; let privateKey; let publicJwk;
let nextClaims = {}; const codes = new Map();

before(async () => {
  if (skip) return;
  jose = await import('jose'); ({ default: mongoose } = await import('mongoose'));
  const pair = await jose.generateKeyPair('RS256', { extractable: true }); privateKey = pair.privateKey;
  publicJwk = { ...(await jose.exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  idpPort = await freePort(); apiPort = await freePort();
  const issuer = `http://127.0.0.1:${idpPort}`;
  Object.assign(process.env, { NODE_ENV: 'test', CLIENT_ORIGIN: 'http://localhost:5173', MONGODB_URI: uri, OIDC_ISSUER: issuer, OIDC_CLIENT_ID: 'maskchat', OIDC_CLIENT_SECRET: 'secret-secret-secret', OIDC_REDIRECT_URI: `http://127.0.0.1:${apiPort}/api/v1/auth/sso/callback`, SSO_INSTITUTION_MAP: JSON.stringify({ 't.edu': 'Test College' }) });

  const app = express(); app.use(express.urlencoded({ extended: false }));
  app.get('/.well-known/openid-configuration', (_q, r) => r.json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks`, response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'] }));
  app.get('/jwks', (_q, r) => r.json({ keys: [publicJwk] }));
  app.get('/authorize', (req, res) => {
    const code = crypto.randomBytes(8).toString('hex');
    codes.set(code, { challenge: req.query.code_challenge, nonce: req.query.nonce, claims: { ...nextClaims } });
    const back = new URL(req.query.redirect_uri); back.searchParams.set('code', code); back.searchParams.set('state', req.query.state); res.redirect(back.href);
  });
  app.post('/token', async (req, res) => {
    const entry = codes.get(req.body.code); codes.delete(req.body.code);
    if (!entry) return res.status(400).json({ error: 'invalid_grant' });
    const challenge = crypto.createHash('sha256').update(req.body.code_verifier || '').digest('base64url');
    if (challenge !== entry.challenge) return res.status(400).json({ error: 'invalid_grant', error_description: 'PKCE mismatch' });
    const idToken = await new jose.SignJWT({ nonce: entry.nonce, ...entry.claims }).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(issuer).setAudience('maskchat').setSubject('sub-1').setIssuedAt().setExpirationTime('5m').sign(privateKey);
    res.json({ access_token: 'at', token_type: 'Bearer', id_token: idToken, expires_in: 300 });
  });
  idp = http.createServer(app); await new Promise((r) => idp.listen(idpPort, r));

  const models = await import('../models.js'); const { createApp } = await import('../app.js');
  await mongoose.connect(uri); await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(models).filter((m) => m?.syncIndexes).map((m) => m.syncIndexes()));
  apiServer = http.createServer(createApp()); await new Promise((r) => apiServer.listen(apiPort, r));
});
after(async () => { if (skip) return; await new Promise((r) => idp.close(r)); await new Promise((r) => apiServer.close(r)); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

const api = (path, headers = {}) => fetch(`http://127.0.0.1:${apiPort}${path}`, { redirect: 'manual', headers });
async function signIn(claims, tamperState = false) {
  nextClaims = claims;
  const start = await api('/api/v1/auth/sso/login'); assert.equal(start.status, 302);
  const flow = start.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const authorize = await fetch(start.headers.get('location'), { redirect: 'manual' }); assert.equal(authorize.status, 302);
  const back = new URL(authorize.headers.get('location')); if (tamperState) back.searchParams.set('state', 'forged');
  const callback = await api(back.pathname + back.search, { Cookie: flow });
  return { callback, location: new URL(callback.headers.get('location')), session: callback.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('maskchat_session=')) };
}

test('status endpoint reports SSO enabled', { skip }, async () => { assert.deepEqual(await (await api('/api/v1/auth/sso/status')).json(), { enabled: true }); });

test('verified institutional email signs in and creates a verified account', { skip }, async () => {
  const { location, session } = await signIn({ email: 'new.student@t.edu', email_verified: true });
  assert.equal(location.pathname, '/app'); assert.ok(session, 'session cookie issued');
  const me = await (await api('/api/v1/auth/me', { Cookie: session })).json();
  assert.equal(me.user.institution, 'Test College');
});

test('unverified email, unmapped domain, and forged state are rejected', { skip }, async () => {
  assert.equal((await signIn({ email: 'x@t.edu', email_verified: false })).location.searchParams.get('sso_error'), 'email_not_verified');
  assert.equal((await signIn({ email: 'x@other.com', email_verified: true })).location.searchParams.get('sso_error'), 'institution_not_allowed');
  const forged = await signIn({ email: 'y@t.edu', email_verified: true }, true);
  assert.equal(forged.location.searchParams.get('sso_error'), 'sign_in_failed'); assert.equal(forged.session, undefined);
});

test('banned accounts cannot sign in through SSO', { skip }, async () => {
  const { User } = await import('../models.js');
  await signIn({ email: 'banned@t.edu', email_verified: true });
  await User.updateOne({ email: 'banned@t.edu' }, { $set: { isBanned: true } });
  const result = await signIn({ email: 'banned@t.edu', email_verified: true });
  assert.equal(result.location.searchParams.get('sso_error'), 'account_unavailable');
});
