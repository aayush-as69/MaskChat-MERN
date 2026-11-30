// Two API instances sharing one Redis: a message sent through instance 1 must reach a socket on instance 2.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const uri = process.env.MONGO_TEST_URI; const redis = process.env.REDIS_URL;
const skip = uri && redis ? false : 'MONGO_TEST_URI and REDIS_URL required';
process.env.NODE_ENV = 'test'; process.env.CLIENT_ORIGIN = 'http://localhost:5173';
if (uri) process.env.MONGODB_URI = uri;

let mongoose; let models; let ioClient; let closeRedis; const instances = [];
before(async () => {
  if (skip) return;
  ({ default: mongoose } = await import('mongoose')); ({ io: ioClient } = await import('socket.io-client'));
  models = await import('../models.js');
  const { createApp } = await import('../app.js'); const sock = await import('../socket.js'); const { attachSocketServer, attachRedisAdapter } = sock; closeRedis = sock.closeRedisAdapter;
  await mongoose.connect(uri); await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(models).filter((m) => m?.syncIndexes).map((m) => m.syncIndexes()));
  for (let i = 0; i < 2; i++) {
    const app = createApp(); const server = http.createServer(app); const io = attachSocketServer(server);
    assert.equal(await attachRedisAdapter(io), true); app.get('setIo')(io);
    await new Promise((r) => server.listen(0, r)); instances.push({ server, io, base: `http://127.0.0.1:${server.address().port}` });
  }
});
after(async () => { if (skip) return; for (const i of instances) { i.io.close(); await closeRedis(i.io); await new Promise((r) => i.server.close(r)); } await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

async function login(base, email, alias) {
  const jar = new Map();
  const send = async (method, path, body) => {
    const headers = { Origin: 'http://localhost:5173', 'Content-Type': 'application/json', Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') };
    if (jar.has('maskchat_csrf')) headers['X-CSRF-Token'] = jar.get('maskchat_csrf');
    const res = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    for (const c of res.headers.getSetCookie()) { const [pair] = c.split(';'); const i = pair.indexOf('='); jar.set(pair.slice(0, i), pair.slice(i + 1)); }
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  await send('GET', '/api/v1/csrf');
  const r = await send('POST', '/api/v1/auth/register', { email, password: 'correct-horse-9', alias, institution: 'Test College' });
  assert.equal(r.status, 201); return { id: r.body.user.id, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') };
}
const connect = (base, cookie) => new Promise((resolve, reject) => { const s = ioClient(base, { extraHeaders: { Origin: 'http://localhost:5173', Cookie: cookie }, transports: ['websocket'], reconnection: false }); s.on('connect', () => resolve(s)); s.on('connect_error', reject); });

test('messages cross API instances through the Redis adapter', { skip }, async () => {
  const a = await login(instances[0].base, 'ra@t.edu', 'RA'); const b = await login(instances[1].base, 'rb@t.edu', 'RB');
  const session = await models.Session.create({ student: a.id, mentor: b.id, topic: 'DSA', status: 'active' });
  const convo = await models.Conversation.create({ session: session._id, members: [a.id, b.id] });
  const sa = await connect(instances[0].base, a.cookie); const sb = await connect(instances[1].base, b.cookie);
  try {
    const received = new Promise((resolve) => sb.on('message:new', resolve));
    const ack = await new Promise((r) => sa.emit('message:send', { conversationId: String(convo._id), body: 'across instances', clientMessageId: 'x1' }, r));
    assert.ok(ack.ok, JSON.stringify(ack));
    const msg = await Promise.race([received, new Promise((r) => setTimeout(() => r(null), 4000))]);
    assert.equal(msg?.body, 'across instances');
  } finally { sa.close(); sb.close(); }
});
