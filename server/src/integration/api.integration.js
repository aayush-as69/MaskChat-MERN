// Runs against a real MongoDB: MONGO_TEST_URI=mongodb://127.0.0.1:27017/maskchat_test npm --workspace server run test:integration
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

const uri = process.env.MONGO_TEST_URI;
const skip = uri ? false : 'MONGO_TEST_URI not set';
process.env.NODE_ENV = 'test';
process.env.CLIENT_ORIGIN = 'http://localhost:5173';
process.env.ADMIN_EMAIL = 'boss@school.edu';
if (uri) process.env.MONGODB_URI = uri;

let server; let base; let mongoose; let models;
before(async () => {
  if (skip) return;
  ({ default: mongoose } = await import('mongoose'));
  models = await import('../models.js');
  const { createApp } = await import('../app.js');
  await mongoose.connect(uri); await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(models).filter((m) => m?.syncIndexes).map((m) => m.syncIndexes()));
  server = createApp().listen(0); base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { if (skip) return; await new Promise((r) => server.close(r)); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

class Client {
  constructor() { this.cookies = new Map(); }
  async req(method, path, body) {
    if (!this.cookies.has('maskchat_csrf')) { await this.#send('GET', '/api/v1/csrf'); }
    return this.#send(method, path, body);
  }
  async #send(method, path, body) {
    const headers = { Origin: 'http://localhost:5173', 'Content-Type': 'application/json', Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') };
    if (this.cookies.has('maskchat_csrf')) headers['X-CSRF-Token'] = this.cookies.get('maskchat_csrf');
    const res = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    for (const c of res.headers.getSetCookie()) { const [pair] = c.split(';'); const i = pair.indexOf('='); const [k, v] = [pair.slice(0, i), pair.slice(i + 1)]; if (/Expires=Thu, 01 Jan 1970/i.test(c) || v === '') this.cookies.delete(k); else this.cookies.set(k, v); }
    const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, body: json };
  }
}
const register = async (email, alias, institution = 'Test College') => { const c = new Client(); const r = await c.req('POST', '/api/v1/auth/register', { email, password: 'correct-horse-9', alias, institution }); assert.equal(r.status, 201, JSON.stringify(r.body)); return c; };

test('ADMIN_EMAIL account becomes admin on login', { skip }, async () => {
  await register('boss@school.edu', 'Boss'); const c = new Client();
  const r = await c.req('POST', '/api/v1/auth/login', { email: 'boss@school.edu', password: 'correct-horse-9' });
  assert.equal(r.body.user.role, 'admin');
});

test('logout revokes the previously issued token', { skip }, async () => {
  const c = await register('a1@test.edu', 'Alpha');
  const token = c.cookies.get('maskchat_session');
  assert.equal((await c.req('GET', '/api/v1/auth/me')).status, 200);
  await c.req('POST', '/api/v1/auth/logout');
  const stolen = new Client(); stolen.cookies.set('maskchat_session', token);
  assert.equal((await stolen.req('GET', '/api/v1/auth/me')).status, 401);
});

test('notifications can be marked read', { skip }, async () => {
  const c = await register('n1@test.edu', 'Noter'); const me = await c.req('GET', '/api/v1/auth/me');
  await models.Notification.create({ user: me.body.user.id, kind: 'x', message: 'hello' });
  assert.equal((await c.req('GET', '/api/v1/dashboard')).body.unreadNotifications, 1);
  assert.equal((await c.req('POST', '/api/v1/notifications/read-all')).status, 200);
  assert.equal((await c.req('GET', '/api/v1/dashboard')).body.unreadNotifications, 0);
});

test('matching note with contact details is rejected', { skip }, async () => {
  const c = await register('m1@test.edu', 'Matcher');
  const r = await c.req('POST', '/api/v1/matching/queue', { topic: 'DSA', note: 'email me at me@x.com' });
  assert.equal(r.status, 400);
});

test('completed session can be rated once and updates the mentor average', { skip }, async () => {
  const student = await register('s1@test.edu', 'Stu'); const mentor = await register('m2@test.edu', 'Ment');
  const sId = (await student.req('GET', '/api/v1/auth/me')).body.user.id; const mId = (await mentor.req('GET', '/api/v1/auth/me')).body.user.id;
  await models.MentorProfile.create({ user: mId, available: true });
  const session = await models.Session.create({ student: sId, mentor: mId, topic: 'DSA', status: 'completed' });
  const convo = await models.Conversation.create({ session: session._id, members: [sId, mId] });
  assert.equal((await student.req('POST', `/api/v1/sessions/${session._id}/rating`, { rating: 5 })).status, 409, 'no conversation yet');
  for (const [i, sender] of [sId, mId, sId, mId].entries()) await models.Message.create({ conversation: convo._id, sender, senderAlias: 'x', body: `hello ${i}`, clientMessageId: `c${i}` });
  assert.equal((await student.req('POST', `/api/v1/sessions/${session._id}/rating`, { rating: 5 })).status, 201);
  assert.equal((await student.req('POST', `/api/v1/sessions/${session._id}/rating`, { rating: 1 })).status, 409);
  const profile = await models.MentorProfile.findOne({ user: mId });
  assert.equal(profile.ratingCount, 1); assert.equal(profile.ratingAverage, 5);
});

test('moderator can ban within institution and banned user is locked out', { skip }, async () => {
  const victim = await register('v1@test.edu', 'Victim'); const vId = (await victim.req('GET', '/api/v1/auth/me')).body.user.id;
  const mod = await register('mod@test.edu', 'Mod'); await models.User.updateOne({ alias: 'Mod' }, { role: 'moderator' });
  assert.equal((await mod.req('PATCH', `/api/v1/admin/users/${vId}/ban`, { banned: true, reason: 'harassment reports' })).status, 200);
  assert.equal((await victim.req('GET', '/api/v1/auth/me')).status, 401);
});

test('account deletion anonymises the user', { skip }, async () => {
  const c = await register('d1@test.edu', 'Leaver'); const id = (await c.req('GET', '/api/v1/auth/me')).body.user.id;
  assert.equal((await c.req('DELETE', '/api/v1/account', { password: 'wrong-password' })).status, 401);
  assert.equal((await c.req('DELETE', '/api/v1/account', { password: 'correct-horse-9' })).status, 200);
  const u = await models.User.findById(id).select('+email'); assert.equal(u.alias, 'Deleted user'); assert.match(u.email, /deleted\.invalid$/);
});
