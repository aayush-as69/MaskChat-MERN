import baseRateLimit, { MemoryStore, ipKeyGenerator } from 'express-rate-limit';
export { ipKeyGenerator };
import { config } from './config.js';
import { logger, serializeError } from './logger.js';

// Rate limits are per-instance in memory by default. When REDIS_URL is set and enableRedisRateLimits() has connected,
// counters live in Redis so limits hold across replicas. Redis problems fail open to the local counter, never block users.
let redisClient = null;
let storeSeq = 0;

export async function enableRedisRateLimits() {
  if (!config.REDIS_URL || redisClient) return false;
  try {
    const { createClient } = await import('redis');
    const client = createClient({ url: config.REDIS_URL });
    client.on('error', (error) => logger.warn('ratelimit_redis_error', serializeError(error)));
    await client.connect();
    redisClient = client;
    return true;
  } catch (error) { logger.warn('ratelimit_redis_unavailable', serializeError(error)); return false; }
}
export async function closeRedisRateLimits() { if (redisClient) { await redisClient.quit().catch(() => {}); redisClient = null; } }

class HybridStore {
  constructor(name) { this.prefix = `maskchat:rl:${name || `anon${++storeSeq}`}:`; this.local = new MemoryStore(); }
  init(options) { this.windowMs = options.windowMs; this.local.init(options); }
  async increment(key) {
    if (redisClient?.isReady) {
      try {
        const redisKey = this.prefix + key;
        const [hits, ttl] = await redisClient.multi().incr(redisKey).pTTL(redisKey).exec();
        let ms = Number(ttl);
        if (ms < 0) { await redisClient.pExpire(redisKey, this.windowMs); ms = this.windowMs; }
        return { totalHits: Number(hits), resetTime: new Date(Date.now() + ms) };
      } catch (error) { logger.warn('ratelimit_redis_failed', serializeError(error)); }
    }
    return this.local.increment(key);
  }
  async decrement(key) { if (redisClient?.isReady) { try { await redisClient.decr(this.prefix + key); return; } catch { /* fall through */ } } return this.local.decrement(key); }
  async resetKey(key) { if (redisClient?.isReady) { try { await redisClient.del(this.prefix + key); } catch { /* ignore */ } } return this.local.resetKey(key); }
}

// `name` must be stable and identical on every replica so they share one counter.
export function rateLimit({ name, ...options }) { return baseRateLimit({ ...options, store: new HybridStore(name) }); }
