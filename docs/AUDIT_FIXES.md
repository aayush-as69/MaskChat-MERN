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
- **Done:** structured weekly availability slots (mentor profile and match request) feed match scoring; free-text windows still work.
- **Done:** top-3 parallel match offers (first accept wins, atomic), with queue integration tests for fan-out, blocks, simultaneous accepts, declines and expiry.
- **Done since:** `app.js` and `main.jsx` are split into modules with lazy-loaded pages; `window.prompt/confirm` are replaced by accessible dialogs; ID documents can be encrypted at rest (`ID_ENCRYPTION_KEY`); OIDC sign-in exists and is tested against a mock identity provider; old reports are backfilled with their institution at startup; integration tests run in CI against real MongoDB and Redis.
- **Done:** ID documents go through a storage interface with a local-volume driver (default) and an S3-compatible driver (`ID_STORAGE=s3`, bucket-side encryption, tested against a real S3 API in CI). **Open:** operators still own backups and restore drills.
- **Open:** OIDC has not been run against a real college identity provider.

## Round 3 (audit follow-up)
- B1 mentor list filtered by tenant/ban/block/approval in MongoDB before the cap.
- B2 logout, password change/reset, ban and account deletion disconnect live sockets.
- B3 only credential endpoints share the 30/15-minute limiter; `/auth/me` does not.
- B4 chat Report and Block UI; B8 older-message paging and refetch on reconnect.
- B5 native `bcrypt`; B6 group-session tenant filter in MongoDB; B7 ratings need messages from both sides.
- B9 AI/forum limiters keyed per account; reset mail limited to one per 2 minutes per account.
- B10 contact-detail filter no longer flags ordinary sentences; B11 retention windows configurable.
- Structure: `app.js` split into `routes/*.js` + `helpers.js`; client split into `ui.jsx` + lazy `pages/*.jsx` (initial bundle ~375 kB to ~181 kB).
- New: OIDC SSO (untested against a real IdP), token-protected Prometheus `/api/v1/metrics`, accessible dialogs, skip link, reduced motion.
- Tests: realtime (handshake, non-member send, socket kick), tenancy, reset flow, Redis two-instance (CI); image build and smoke test job; Dependabot.
