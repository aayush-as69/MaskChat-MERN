// Forum moderation actions and report backfill against a real MongoDB. Skipped when MONGO_TEST_URI is unset.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const uri = process.env.MONGO_TEST_URI; const skip = uri ? false : 'MONGO_TEST_URI not set';
process.env.NODE_ENV = 'test'; process.env.CLIENT_ORIGIN = 'http://localhost:5173';
if (uri) process.env.MONGODB_URI = uri;
let server; let base; let mongoose; let models;
before(async () => {
  if (skip) return;
  ({ default: mongoose } = await import('mongoose')); models = await import('../models.js');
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
const register = async (email, alias, institution) => { const c = new Client(); const r = await c.req('POST', '/api/v1/auth/register', { email, password: 'correct-horse-9', alias, institution }); assert.equal(r.status, 201, JSON.stringify(r.body)); c.id = r.body.user.id; return c; };

test('moderators can remove, lock and restore forum posts in their own institution only', { skip }, async () => {
  const mod = await register('mod@t.edu', 'Mod', 'Campus A'); await models.User.updateOne({ _id: mod.id }, { role: 'moderator' });
  const outsiderMod = await register('mod2@t.edu', 'Mod2', 'Campus B'); await models.User.updateOne({ _id: outsiderMod.id }, { role: 'moderator' });
  const student = await register('s@t.edu', 'Stud', 'Campus A');
  const post = await models.ForumPost.create({ author: student.id, alias: 'Stud', institution: 'Campus A', category: new mongoose.Types.ObjectId(), title: 'Hello world', body: 'A normal question about exams', status: 'published' });
  const url = `/api/v1/moderation/forum/posts/${post._id}/action`;
  assert.equal((await student.req('POST', url, { action: 'remove', reason: 'not allowed' })).status, 403);
  assert.equal((await outsiderMod.req('POST', url, { action: 'remove', reason: 'other campus' })).status, 404);
  assert.equal((await mod.req('POST', url, { action: 'lock', reason: 'cooling off' })).body.status, 'locked');
  assert.equal((await mod.req('POST', url, { action: 'remove', reason: 'rule violation' })).body.status, 'removed');
  assert.equal((await mod.req('POST', url, { action: 'lock', reason: 'invalid from removed' })).status, 404);
  assert.equal((await mod.req('POST', url, { action: 'restore', reason: 'reviewed again' })).body.status, 'published');
  assert.equal(await models.AuditLog.countDocuments({ action: /^forum_post\./ }), 3);
});

test('old reports without an institution are backfilled so institution moderators can see them', { skip }, async () => {
  const { backfillReportInstitutions } = await import('../bootstrap.js');
  const a = await register('ra@t.edu', 'RA', 'Campus A'); const b = await register('rb@t.edu', 'RB', 'Campus A');
  const raw = await models.Report.collection.insertOne({ reporter: new mongoose.Types.ObjectId(a.id), reportedUser: new mongoose.Types.ObjectId(b.id), reason: 'harassment', details: '', status: 'open', createdAt: new Date(), updatedAt: new Date() });
  assert.equal(await backfillReportInstitutions(), 1);
  assert.equal((await models.Report.findById(raw.insertedId).lean()).institution, 'Campus A');
  assert.equal(await backfillReportInstitutions(), 0);
});
