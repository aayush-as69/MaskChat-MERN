import http from 'node:http';
import mongoose from 'mongoose';
import { config } from './config.js';
import { createApp } from './app.js';
import { attachSocketServer, attachRedisAdapter, closeRedisAdapter } from './socket.js';
import { processMatchingQueueBatch } from './matching-queue.js';
import { purgeExpiredIdDocuments } from './retention.js';
import { promoteBootstrapAdmin, backfillReportInstitutions, backfillOfferedMentors } from './bootstrap.js';
import { incrementMetric } from './observability.js';
import { logger, serializeError } from './logger.js';
import { enableRedisRateLimits, closeRedisRateLimits } from './ratelimit.js';

const app = createApp();
const server = http.createServer(app);
const io = attachSocketServer(server);
app.get('setIo')(io);

async function start() {
  await mongoose.connect(config.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
  if (await attachRedisAdapter(io)) logger.info('socket_redis_adapter_enabled');
  else if (config.NODE_ENV === 'production') logger.warn('socket_single_instance_only', { hint: 'Set REDIS_URL before running more than one API instance.' });
  if (await enableRedisRateLimits()) logger.info('ratelimit_redis_enabled');
  await promoteBootstrapAdmin();
  await backfillOfferedMentors().catch((error) => logger.error('offer_backfill_failed', serializeError(error)));
  await backfillReportInstitutions().catch((error) => logger.error('report_backfill_failed', serializeError(error)));
  // The worker uses atomic claims, so extra instances are safe; set RUN_WORKER=false on API-only replicas to avoid wasted polling.
  if (config.RUN_WORKER) {
    let running = false;
    const tick = async () => {
      if (running) return; running = true; // never overlap ticks in one process
      try { await processMatchingQueueBatch(); } catch (error) { incrementMetric('matching_queue_worker_errors'); logger.error('matching_queue_worker_failed', serializeError(error)); } finally { running = false; }
    };
    setInterval(tick, 15_000).unref();
    setInterval(() => purgeExpiredIdDocuments().catch((error) => logger.error('retention_failed', serializeError(error))), 6 * 3600_000).unref();
  }
  server.listen(config.PORT, () => logger.info('api_listening', { port: config.PORT }));
}
async function shutdown(signal) {
  logger.info('shutting_down', { signal });
  io.close();
  server.close(async () => { await closeRedisAdapter(io); await closeRedisRateLimits(); await mongoose.disconnect(); process.exit(0); });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => logger.error('unhandled_rejection', serializeError(reason)));
start().catch((error) => { logger.error('startup_failed', serializeError(error)); process.exit(1); });
