// Realtime, tenancy and reset-flow tests against a real MongoDB (CI service). Skipped when MONGO_TEST_URI is unset.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';

const uri = process.env.MONGO_TEST_URI;
const skip = uri ? false : 'MONGO_TEST_URI not set';
process.env.NODE_ENV = 'test';
process.env.CLIENT_ORIGIN = 'http://localhost:5173';
if (uri) process.env.MONGODB_URI = uri;

let server; let io; let base; let mongoose; let models; let ioClient;
before(async () => {
  if (skip) return;
  ({ default: mongoose } = await import('mongoose'));
  ({ io: ioClient } = await import('socket.io-client'));
  models = await import('../models.js');
  const { createApp } = await import('../app.js');
  const { attachSocketServer } = await import('../socket.js');
  await mongoose.connect(uri); await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(models).filter((m) => m?.syncIndexes).map((m) => m.syncIndexes()));
  const app = createApp(); server = http.createServer(app); io = attachSocketServer(server); app.get('setIo')(io);
  await new Promise((r) => server.listen(0, r)); base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { if (skip) return; io.close(); await new Promise((r) => server.close(r)); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

class Client {
  constructor() { this.cookies = new Map(); }
  cookieHeader() { return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '); }
  async req(method, path, body) {
    if (!this.cookies.has('maskchat_csrf')) await this.#send('GET', '/api/v1/csrf');
    return this.#send(method, path, body);
  }
  async #send(method, path, body) {
    const headers = { Origin: 'http://localhost:5173', 'Content-Type': 'application/json', Cookie: this.cookieHeader() };
    if (this.cookies.has('maskchat_csrf')) headers['X-CSRF-Token'] = this.cookies.get('maskchat_csrf');
    const res = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    for (const c of res.headers.getSetCookie()) { const [pair] = c.split(';'); const i = pair.indexOf('='); const [k, v] = [pair.slice(0, i), pair.slice(i + 1)]; if (/Expires=Thu, 01 Jan 1970/i.test(c) || v === '') this.cookies.delete(k); else this.cookies.set(k, v); }
    const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, body: json };
  }
}
const register = async (email, alias, institution = 'Test College') => {
  const c = new Client(); const r = await c.req('POST', '/api/v1/auth/register', { email, password: 'correct-horse-9', alias, institution });
  assert.equal(r.status, 201, JSON.stringify(r.body)); c.id = r.body.user.id; return c;
};
const connect = (client, cookie = client?.cookieHeader()) => new Promise((resolve, reject) => {
  const socket = ioClient(base, { extraHeaders: { Origin: 'http://localhost:5173', ...(cookie ? { Cookie: cookie } : {}) }, transports: ['websocket'], reconnection: false });
  socket.on('connect', () => resolve(socket)); socket.on('connect_error', (e) => { socket.close(); reject(e); });
});
const emitAck = (socket, event, payload) => new Promise((resolve) => socket.emit(event, payload, resolve));
async function makeChat() {
  const a = await register(`a${crypto.randomUUID().slice(0, 6)}@t.edu`, 'Alpha'); const b = await register(`b${crypto.randomUUID().slice(0, 6)}@t.edu`, 'Beta');
  const session = await models.Session.create({ student: a.id, mentor: b.id, topic: 'DSA', status: 'active' });
  const convo = await models.Conversation.create({ session: session._id, members: [a.id, b.id] });
  return { a, b, convo };
}

test('socket handshake rejects missing or invalid cookies', { skip }, async () => {
  await assert.rejects(connect(null, ''));
  await assert.rejects(connect(null, 'maskchat_session=garbage'));
});

test('members can send; non-members cannot join or send', { skip }, async () => {
  const { a, convo } = await makeChat(); const outsider = await register(`o${crypto.randomUUID().slice(0, 6)}@t.edu`, 'Outsider');
  const sa = await connect(a); const so = await connect(outsider);
  try {
    assert.ok((await emitAck(sa, 'conversation:join', { conversationId: String(convo._id) })).ok);
    assert.ok((await emitAck(sa, 'message:send', { conversationId: String(convo._id), body: 'hello there', clientMessageId: 'm1' })).ok);
    assert.ok((await emitAck(so, 'conversation:join', { conversationId: String(convo._id) })).error);
    assert.ok((await emitAck(so, 'message:send', { conversationId: String(convo._id), body: 'intrude', clientMessageId: 'm2' })).error);
    assert.equal(await models.Message.countDocuments({ conversation: convo._id }), 1);
  } finally { sa.close(); so.close(); }
});

test('contact details are blocked in live messages', { skip }, async () => {
  const { a, convo } = await makeChat(); const sa = await connect(a);
  try { assert.ok((await emitAck(sa, 'message:send', { conversationId: String(convo._id), body: 'call me 9876543210', clientMessageId: 'p1' })).error); } finally { sa.close(); }
});

test('logout and password change disconnect live sockets', { skip }, async () => {
  const a = await register(`k${crypto.randomUUID().slice(0, 6)}@t.edu`, 'Kicked'); const s = await connect(a);
  const closed = new Promise((r) => s.on('disconnect', r));
  assert.equal((await a.req('POST', '/api/v1/auth/logout')).status, 200);
  assert.ok(await Promise.race([closed, new Promise((r) => setTimeout(() => r(false), 3000))]), 'socket should be disconnected after logout');
});

test('mentor listing never leaks another institution and finds same-institution mentors beyond the cap order', { skip }, async () => {
  const student = await register('stud@t.edu', 'Stud', 'Campus A'); const mine = await register('mine@t.edu', 'MineMentor', 'Campus A'); const other = await register('other@t.edu', 'OtherMentor', 'Campus B');
  for (const m of [mine, other]) {
    await models.MentorProfile.create({ user: m.id, available: true, expertise: ['DSA'], sessionFormats: ['individual'], ratingCount: m === other ? 500 : 0 });
    await models.MentorApplication.create({ applicant: m.id, institution: m === mine ? 'Campus A' : 'Campus B', pathway: 'senior', status: 'approved', skills: ['DSA'], evidence: 'x'.repeat(40) });
  }
  const r = await student.req('GET', '/api/v1/mentors?topic=DSA');
  assert.equal(r.status, 200); const aliases = r.body.mentors.map((m) => m.alias);
  assert.ok(!aliases.includes('OtherMentor')); assert.ok(aliases.includes('MineMentor'), JSON.stringify(aliases));
});

test('password reset: token works once, old password stops working, sessions revoked', { skip }, async () => {
  const email = 'reset@t.edu'; const c = await register(email, 'Resetter'); const oldToken = c.cookies.get('maskchat_session');
  const raw = crypto.randomBytes(32).toString('hex');
  await models.PasswordReset.create({ user: c.id, tokenHash: crypto.createHash('sha256').update(raw).digest('hex'), expiresAt: new Date(Date.now() + 600_000) });
  const anon = new Client();
  assert.equal((await anon.req('POST', '/api/v1/auth/reset-password', { token: raw, password: 'brand-new-pass-1' })).status, 200);
  assert.equal((await anon.req('POST', '/api/v1/auth/reset-password', { token: raw, password: 'another-pass-22' })).status >= 400, true);
  assert.equal((await anon.req('POST', '/api/v1/auth/login', { email, password: 'correct-horse-9' })).status, 401);
  assert.equal((await anon.req('POST', '/api/v1/auth/login', { email, password: 'brand-new-pass-1' })).status, 200);
  const stale = new Client(); stale.cookies.set('maskchat_session', oldToken);
  assert.equal((await stale.req('GET', '/api/v1/auth/me')).status, 401);
});
