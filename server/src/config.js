import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  CLIENT_ORIGIN: z.string().url().default('http://localhost:5173'),
  MONGODB_URI: z.string().min(1).default('mongodb://127.0.0.1:27017/maskchat'),
  COOKIE_SECRET: z.string().min(32).default('development-only-change-this-secret-32chars'),
  OBSERVABILITY_WINDOW_MS: z.coerce.number().int().min(10000).max(3600000).default(60000),
  OBSERVABILITY_MAX_SAMPLES: z.coerce.number().int().min(100).max(50000).default(10000),
  ERROR_RATE_ALERT: z.coerce.number().min(0.01).max(1).default(0.1),
  HTTP_P95_ALERT_MS: z.coerce.number().min(100).max(60000).default(1500),
  EVENT_LOOP_P99_ALERT_MS: z.coerce.number().min(10).max(10000).default(250),
  COOKIE_SECURE: z.enum(['true', 'false']).default('false'),
  COOKIE_SAMESITE: z.enum(['lax', 'none']).default('lax'),
  ALLOW_DEV_AUTH: z.enum(['true', 'false']).default('true'),
  DEMO_MODE: z.enum(['true', 'false']).default('false'),
  DEMO_SESSION_MINUTES: z.coerce.number().int().min(5).max(480).default(120),
  ADMIN_EMAIL: z.string().email().optional(),
  TRUST_PROXY: z.string().optional(),
  REDIS_URL: z.string().optional(),
  RUN_WORKER: z.enum(['true', 'false']).default('true'),
  SMTP_URL: z.string().optional(),
  OIDC_ISSUER: z.string().url().optional(),
  OIDC_CLIENT_ID: z.string().optional(),
  OIDC_CLIENT_SECRET: z.string().optional(),
  OIDC_REDIRECT_URI: z.string().url().optional(),
  // JSON map of verified email domain -> institution name, e.g. {"college.edu":"Example University"}
  SSO_INSTITUTION_MAP: z.string().default('{}'),
  ID_ENCRYPTION_KEY: z.string().min(24).optional(),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(5).max(100000).default(30),
  ID_STORAGE: z.enum(['fs', 's3']).default('fs'),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().default('us-east-1'),
  S3_ENDPOINT: z.string().url().optional(),
  S3_PREFIX: z.string().default('id-documents/'),
  // Bucket-side encryption requested on every upload. Use 'none' for S3-compatible stores without KMS (the app-level ID_ENCRYPTION_KEY still applies).
  S3_SSE: z.enum(['AES256', 'aws:kms', 'none']).default('AES256'),
  METRICS_TOKEN: z.string().min(16).optional(),
  MAIL_FROM: z.string().default('MaskChat <no-reply@maskchat.local>'),
  NOTIFICATION_RETENTION_DAYS: z.coerce.number().int().min(7).max(3650).default(90),
  AUDIT_RETENTION_DAYS: z.coerce.number().int().min(30).max(3650).default(180),
  ID_RETENTION_DAYS: z.coerce.number().int().min(0).max(3650).default(0),
  INSTITUTION_DOMAINS: z.string().default('galgotiacollege.edu'),
  INSTITUTION_EMAIL_PATTERN: z.string().min(1).default('^[^.]+\\.(?<cohort>\\d{2})(?<institutionCode>[a-z]{3})(?<degreeCode>[a-z])(?<programCode>[a-z]{2,5})(?<studentCode>\\d+)@(?<domain>[^@]+)$'),
  REQUIRE_INSTITUTION_DOMAIN: z.enum(['true', 'false']).default('false'),
  PRIVATE_UPLOAD_DIR: z.string().min(1).default('./private-uploads'),
  AI_API_KEY: z.string().optional(),
  AI_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
  AI_MODEL: z.string().min(1).default('gpt-4o-mini'),
  AI_DAILY_LIMIT: z.coerce.number().int().min(1).max(1000).default(20),
  JUNIOR_MENTOR_MIN_RATING: z.coerce.number().min(0).max(5).default(4.5),
  JUNIOR_MENTOR_MIN_SESSIONS: z.coerce.number().int().min(0).max(10000).default(5)
});
const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
  process.exit(1);
}
export const config = {
  ...parsed.data,
  CLIENT_ORIGIN: new URL(parsed.data.CLIENT_ORIGIN).origin,
  COOKIE_SECURE: parsed.data.COOKIE_SECURE === 'true',
  ALLOW_DEV_AUTH: parsed.data.ALLOW_DEV_AUTH === 'true',
  DEMO_MODE: parsed.data.DEMO_MODE === 'true',
  INSTITUTION_DOMAINS: parsed.data.INSTITUTION_DOMAINS.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean),
  INSTITUTION_EMAIL_PATTERN: parsed.data.INSTITUTION_EMAIL_PATTERN,
  REQUIRE_INSTITUTION_DOMAIN: parsed.data.REQUIRE_INSTITUTION_DOMAIN === 'true',
  ADMIN_EMAIL: parsed.data.ADMIN_EMAIL?.toLowerCase(),
  ID_ENCRYPTION_KEY: parsed.data.ID_ENCRYPTION_KEY,
  AUTH_RATE_LIMIT_MAX: parsed.data.AUTH_RATE_LIMIT_MAX,
  ID_STORAGE: parsed.data.ID_STORAGE,
  S3_BUCKET: parsed.data.S3_BUCKET,
  S3_REGION: parsed.data.S3_REGION,
  S3_ENDPOINT: parsed.data.S3_ENDPOINT,
  S3_PREFIX: parsed.data.S3_PREFIX,
  S3_SSE: parsed.data.S3_SSE,
  SSO_ENABLED: Boolean(parsed.data.OIDC_ISSUER && parsed.data.OIDC_CLIENT_ID && parsed.data.OIDC_CLIENT_SECRET && parsed.data.OIDC_REDIRECT_URI),
  SSO_INSTITUTION_MAP: (() => { try { const v = JSON.parse(parsed.data.SSO_INSTITUTION_MAP); return v && typeof v === 'object' ? v : {}; } catch { return {}; } })(),
  RUN_WORKER: parsed.data.RUN_WORKER === 'true',
  // 'true' / number of hops / comma list of CIDRs, as accepted by Express.
  TRUST_PROXY: ((raw) => raw === 'true' ? true : raw === 'false' ? false : /^\d+$/.test(raw) ? Number(raw) : raw)(parsed.data.TRUST_PROXY ?? (parsed.data.NODE_ENV === 'production' ? '1' : '0'))
};
try { new RegExp(config.INSTITUTION_EMAIL_PATTERN, 'i'); } catch { throw new Error('INSTITUTION_EMAIL_PATTERN must be a valid regular expression'); }
if (config.NODE_ENV === 'production') {
  if (!process.env.INSTITUTION_DOMAINS?.trim() || !config.INSTITUTION_DOMAINS.length) throw new Error('Set INSTITUTION_DOMAINS explicitly to the institution-approved email domains');
  if (config.COOKIE_SECRET === 'development-only-change-this-secret-32chars' || /replace-with|change-this|example/i.test(config.COOKIE_SECRET)) throw new Error('Set COOKIE_SECRET to a strong, randomly generated secret in production');
  if (!config.COOKIE_SECURE) throw new Error('COOKIE_SECURE=true is required in production');
  if (config.ALLOW_DEV_AUTH) throw new Error('ALLOW_DEV_AUTH must be false in production');
  if (!config.REQUIRE_INSTITUTION_DOMAIN) throw new Error('REQUIRE_INSTITUTION_DOMAIN=true is required in production');
  if (new URL(config.CLIENT_ORIGIN).protocol !== 'https:') throw new Error('CLIENT_ORIGIN must use HTTPS in production');
  if (/localhost|127\.0\.0\.1/i.test(config.MONGODB_URI)) throw new Error('MONGODB_URI must point to a non-local production database');
  if (parsed.data.ID_STORAGE === 's3' && !parsed.data.S3_BUCKET) throw new Error('Set S3_BUCKET when ID_STORAGE=s3');
  if (parsed.data.ID_STORAGE === 'fs' && !process.env.PRIVATE_UPLOAD_DIR?.trim()) throw new Error('Set PRIVATE_UPLOAD_DIR explicitly to a private persistent storage location in production');
}
