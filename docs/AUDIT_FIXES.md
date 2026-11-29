# Audit remediation notes

Addresses the MaskChat-MERN full audit. Changes are uncommitted in the working tree.

## Fixed
- **Prod-critical:** `trust proxy` (env `TRUST_PROXY`, default 1 in production); 500s are always logged as JSON with a request ID (`X-Request-Id`).
- **Admin bootstrap:** `ADMIN_EMAIL` (now optional, no default) promotes an existing account at startup and on login.
- **Privacy:** shared contact-detail filter (`pii.js`, handles "name at gmail dot com", handles, URLs) on chat, AI, match notes, forum posts/replies/edits and report details. UI copy no longer overpromises.
- **Auth:** dummy-bcrypt on unknown email (timing); server-side logout/password-change revocation (`tokenVersion` in JWT, enforced in HTTP and Socket.IO); change-password; forgot/reset-password (SHA-256 hashed single-use tokens, 30 min, `SMTP_URL`); account export and deletion (anonymisation).
- **Product loops:** session rating (`POST /sessions/:id/rating`, atomic running average) which unlocks the junior-recommendation pathway; notification read endpoints + UI; ban/unban + alias lookup; moderator institution scoping, evidence viewer (audit-logged); forum reply removal; admin/moderator dead-end on session status removed.
- **Serialisers:** whitelist serialisers for conversations, notifications, group sessions, reports.
- **Performance:** admin N+1 -> one aggregation; `/mentors` and dashboard filter in MongoDB (institution, ban, blocks, approval) with caps; batched candidate-eligibility in refresh + worker; typing events throttled (client 2s, server 1/s) with a 30 s membership cache; `lastMessageAt` via `$max` update instead of `save()`; sessions list pagination; message cursor tiebreak on `_id`; metrics snapshot cached 5 s; global JSON parser skipped for the raw upload route; extra indexes (notifications, sessions, messages, recommendations).
- **Data retention:** TTL indexes (notifications 90 d, AI usage 90 d, audit 365 d); optional ID-document purge (`ID_RETENTION_DAYS`).
- **Hardening:** ID documents served as `attachment` + sandbox CSP; `originalName` no longer stored; per-user rate limiters; AI failures no longer consume daily quota; institution names whitespace-normalised and case-matched on registration.
- **Ops:** optional Redis Socket.IO adapter (`REDIS_URL`), `RUN_WORKER`, non-overlapping worker ticks, graceful `io.close()`.
- **Client:** shared socket disconnected on logout, typing throttle, forum search debounce, error boundary, rating UI, notifications mark-read, account page, forgot/reset pages, moderation evidence + ban.
- **CI/Docker:** single workflow (Node 20/22, `npm ci`, lint, Mongo 7 service, integration tests); ESLint config added; multi-stage-free API image with `npm ci --omit=dev`, non-root user, `.dockerignore`; compose marked dev-only plus `docker-compose.prod.yml`.

## Not done (needs product decisions or larger work)
- Top-3 parallel match offers and structured availability windows.
- Splitting `app.js` / `main.jsx` into modules and route-level code splitting.
- Replacing `window.prompt/confirm` with modals.
- S3 storage / encryption at rest for ID documents; SSO/OIDC.
- Reports created before this change have no `institution`, so only platform admins see them.
- Integration tests (`npm --workspace server run test:integration`, needs `MONGO_TEST_URI`) were written but could not be run where this was developed (no MongoDB available).
