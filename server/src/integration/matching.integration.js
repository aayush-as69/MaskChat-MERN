// Parallel match offers (top 3), first-accept-wins, decline/expiry behaviour against a real MongoDB. Skipped when MONGO_TEST_URI is unset.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';

const uri = process.env.MONGO_TEST_URI; const skip = uri ? false : 'MONGO_TEST_URI not set';
process.env.NODE_ENV = 'test'; process.env.CLIENT_ORIGIN = 'http://localhost:5173';
if (uri) process.env.MONGODB_URI = uri;
let server; let base; let mongoose; let models; let queue;
before(async () => {
  if (skip) return;
  ({ default: mongoose } = await import('mongoose')); models = await import('../models.js'); queue = await import('../matching-queue.js');
  const { createApp } = await import('../app.js');
  await mongoose.connect(uri); await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(models).filter((m) => m?.syncIndexes).map((m) => m.syncIndexes()));
  server = http.createServer(createApp()); await new Promise((r) => server.listen(0, r)); base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { if (skip) return; await new Promise((r) => server.close(r)); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

class Client {
  constructor() { this.cookies = new Map(); }
  async req(method, path, body) {
    if (!this.cookies.has('maskchat_csrf')) await this.#send('GET', '/api/v1/csrf');
    return this.#send(method, path, body);
  }
  async #send(method, path, body) {
    const headers = { Origin: 'http://localhost:5173', 'Content-Type': 'application/json', Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') };
    if (this.cookies.has('maskchat_csrf')) headers['X-CSRF-Token'] = this.cookies.get('maskchat_csrf');
    const res = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    for (const c of res.headers.getSetCookie()) { const [pair] = c.split(';'); const i = pair.indexOf('='); this.cookies.set(pair.slice(0, i), pair.slice(i + 1)); }
    return { status: res.status, body: await res.json().catch(() => null) };
  }
}
let seq = 0;
const register = async (label, institution) => { const c = new Client(); const r = await c.req('POST', '/api/v1/auth/register', { email: `${label}${++seq}${crypto.randomBytes(2).toString('hex')}@t.edu`, password: 'correct-horse-9', alias: `${label}${seq}`, institution }); assert.equal(r.status, 201, JSON.stringify(r.body)); c.id = r.body.user.id; return c; };
async function makeMentor(institution) {
  const m = await register('mentor', institution);
  await models.User.updateOne({ _id: m.id }, { role: 'mentor' });
  await m.req('POST', '/api/v1/auth/logout'); // role is read per request, but start from a clean cookie jar
  const again = await models.User.findById(m.id).lean();
  const fresh = new Client(); const login = await fresh.req('POST', '/api/v1/auth/login', { email: again.email, password: 'correct-horse-9' }); assert.equal(login.status, 200, JSON.stringify(login.body));
  fresh.id = m.id;
  await models.MentorProfile.create({ user: m.id, available: true, expertise: ['DSA'], sessionFormats: ['individual'] });
  await models.MentorApplication.create({ applicant: m.id, institution, pathway: 'senior', status: 'approved', skills: ['DSA'], evidence: 'x'.repeat(40) });
  return fresh;
}
const inbox = async (mentor) => (await mentor.req('GET', '/api/v1/matching/queue/inbox')).body.requests;
async function scenario(mentorCount) {
  const institution = `Campus-${++seq}`;
  const mentors = []; for (let i = 0; i < mentorCount; i++) mentors.push(await makeMentor(institution));
  const student = await register('student', institution);
  return { institution, mentors, student };
}
const holders = async (mentors) => { const out = []; for (const m of mentors) if ((await inbox(m)).length) out.push(m); return out; };

test('a request is offered to the best three mentors at once', { skip }, async () => {
  const { mentors, student } = await scenario(5);
  const r = await student.req('POST', '/api/v1/matching/queue', { topic: 'DSA' });
  assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(r.body.request.status, 'offered'); assert.equal(r.body.request.candidateCount, 3);
  assert.equal((await holders(mentors)).length, 3);
  assert.equal((await models.Notification.countDocuments({ kind: 'match_offer' })) >= 3, true);
});

test('with fewer than three mentors every available mentor gets the offer', { skip }, async () => {
  const { mentors, student } = await scenario(2);
  assert.equal((await student.req('POST', '/api/v1/matching/queue', { topic: 'DSA' })).body.request.candidateCount, 2);
  assert.equal((await holders(mentors)).length, 2);
});

test('blocked mentors are never offered', { skip }, async () => {
  const { mentors, student } = await scenario(4);
  assert.equal((await student.req('POST', `/api/v1/blocks/${mentors[0].id}`)).status < 300, true);
  await student.req('POST', '/api/v1/matching/queue', { topic: 'DSA' });
  assert.equal((await inbox(mentors[0])).length, 0);
  assert.equal((await holders(mentors)).length, 3);
});

test('simultaneous accepts create exactly one session and the others lose cleanly', { skip }, async () => {
  const { mentors, student } = await scenario(4);
  const created = await student.req('POST', '/api/v1/matching/queue', { topic: 'DSA' });
  const offered = await holders(mentors); assert.equal(offered.length, 3);
  const accepts = await Promise.all(offered.map(async (m) => m.req('POST', `/api/v1/matching/queue/${(await inbox(m))[0].id}/accept`)));
  const codes = accepts.map((a) => a.status).sort();
  assert.deepEqual(codes, [201, 404, 404], JSON.stringify(accepts.map((a) => a.body)));
  assert.equal(await models.Session.countDocuments({ matchRequest: created.body.request.id }), 1);
  assert.equal((await models.MatchRequest.findById(created.body.request.id).lean()).status, 'matched');
  assert.equal((await holders(mentors)).length, 0, 'losing mentors no longer see the offer');
});

test('declines only requeue the request once every parallel offer is gone', { skip }, async () => {
  const { mentors, student } = await scenario(3);
  const created = await student.req('POST', '/api/v1/matching/queue', { topic: 'DSA' }); const id = created.body.request.id;
  const [a, b, c] = await holders(mentors);
  assert.equal((await a.req('POST', `/api/v1/matching/queue/${id}/decline`)).body.status, 'offered');
  assert.equal((await b.req('POST', `/api/v1/matching/queue/${id}/decline`)).body.status, 'offered');
  assert.equal((await inbox(c)).length, 1, 'the third mentor still holds the offer');
  assert.equal((await c.req('POST', `/api/v1/matching/queue/${id}/decline`)).body.status, 'queued');
  assert.equal((await models.MatchRequest.findById(id).lean()).status, 'queued');
  assert.equal(await models.Notification.countDocuments({ user: student.id, kind: 'match_update' }), 1);
  assert.equal((await a.req('POST', `/api/v1/matching/queue/${id}/decline`)).status, 404, 'cannot decline twice');
});

test('expired offers move on to the next mentors, never re-offering earlier ones', { skip }, async () => {
  const { mentors, student } = await scenario(5);
  const created = await student.req('POST', '/api/v1/matching/queue', { topic: 'DSA' }); const id = created.body.request.id;
  const first = new Set((await holders(mentors)).map((m) => m.id));
  const t0 = new Date(Date.now() + 60_000);
  await models.MatchRequest.updateOne({ _id: id }, { $set: { expiresAt: new Date(t0.getTime() - 1000) } });
  await queue.processMatchingQueueBatch({ now: t0 });
  assert.equal((await models.MatchRequest.findById(id).lean()).status, 'queued');
  await queue.processMatchingQueueBatch({ now: new Date(t0.getTime() + 31_000) });
  const after = await models.MatchRequest.findById(id).lean();
  assert.equal(after.status, 'offered'); assert.equal(after.offeredMentors.length, 2);
  for (const m of after.offeredMentors) assert.equal(first.has(String(m)), false, 'an earlier mentor was offered again');
  assert.equal(new Set(after.attemptedMentors.map(String)).size, 5);
});
