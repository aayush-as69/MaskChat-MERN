# Testing

## Run

```bash
npm ci
npm --workspace server run lint
npm test                 # server unit tests (node --test), then client tests (vitest run)
npm run build            # production client build
```

Integration tests run against real services and are skipped when their variables are missing:

```bash
MONGO_TEST_URI=mongodb://127.0.0.1:27017/maskchat_test \
REDIS_URL=redis://127.0.0.1:6379 \
S3_TEST_ENDPOINT=http://127.0.0.1:8333 AWS_ACCESS_KEY_ID=... AWS_SECRET_ACCESS_KEY=... \
npm --workspace server run test:integration
```

`test:integration` runs `server/src/integration/*.integration.js` with `--test-concurrency=1`. Use a dedicated, disposable test database.

## Current coverage

### Server unit tests (`server/src/*.test.js`)

| File | Covers |
|---|---|
| `app.test.js` | Health without a database, anonymous rejection on protected and new mentor/forum/AI routes, CSRF token issue and enforcement, demo access off by default, reviewer-note redaction, token-version invalidation, availability windows, contact-detail false positives |
| `demo.test.js`, `demo.auth.test.js` | Demo account list, role restrictions, CSRF/origin on demo sign-in, demo token claim and expiry, `blockDemo`, production verification gate, demo tokens invalidated when `DEMO_MODE` is off, sandboxed demo account creation |
| `matching.test.js` | Expertise ranking and reasons, exclusion of unavailable/other-institution mentors, language and time-window boosts, weekly-slot overlap |
| `idstore.test.js`, `idcrypto.test.js` | Filesystem store (private files, no overwrite or traversal), S3 key/SSE mapping, AES-256-GCM round trip and tamper detection |
| `pii.test.js` | Contact-detail filter |
| `ratelimit.test.js` | Local-fallback rate limiter |
| `observability.test.js` | Request/socket/process metrics, alert thresholds |

### Client tests (`client/src/*.test.jsx`)

Vitest with jsdom: an accessible render smoke test, every page module exports a component, and the weekly `SlotEditor`.

### Integration tests (`server/src/integration/`)

| File | Needs | Covers |
|---|---|---|
| `api.integration.js` | MongoDB | `ADMIN_EMAIL` promotion, logout revocation, notifications, contact-detail rejection in matching notes, one rating per completed session, institution-scoped bans, account deletion anonymisation |
| `realtime.integration.js` | MongoDB | Socket handshake auth, membership on join/send, live contact filter, socket disconnect on logout/password change, cross-institution mentor isolation, single-use password reset |
| `matching.integration.js` | MongoDB | Offers to the best three mentors, fewer-than-three case, blocked mentors excluded, concurrent accepts create one session, decline/expiry behaviour |
| `moderation.integration.js` | MongoDB | Institution-scoped forum remove/lock/restore, report institution backfill |
| `sso.integration.js` | MongoDB | OIDC against an in-process mock IdP: status, verified sign-in creating a verified account, rejection of unverified email, unmapped domain, forged state and banned accounts |
| `redis.integration.js` | MongoDB + Redis | Messages relayed across two API instances, shared rate-limit counters |
| `idstore.integration.js` | S3-compatible server | Encrypted S3 round trip |

## Continuous integration

`.github/workflows/ci.yml` runs on pushes to `main`, pull requests and manual dispatch:

1. **verify** (Node 22, MongoDB 7 and Redis 7 services): `npm ci`, server lint, `npm test`, start SeaweedFS as an S3-compatible server, integration tests, client build.
2. **image**: builds the API Docker image and runs it with production settings, then checks `/api/v1/ready`, `/api/v1/health` and that the container user is not root.

## Existing database upgrade

If the database was used with the earlier conversation-wide message idempotency index, run:

```bash
npm --workspace server run migrate:message-idempotency
```

Run this once with the target `MONGODB_URI` before deploying the updated socket code. The migration creates the sender-scoped unique index before dropping the legacy index.

## Still not covered

- Browser end-to-end workflows (two real browsers chatting and reconnecting).
- Live AI provider behaviour (only anonymous rejection is tested; no mocked-provider tests).
- A real institutional identity provider.
- Load testing and an external penetration test.

Do not describe tests as passing unless commands were actually executed in the target environment.

## Security regression checklist

- CSRF: state-changing requests without a matching CSRF cookie/header or with a mismatched Origin return 403.
- Reports: reject unknown reported users, non-member targets, messages from another conversation, and message evidence not authored by the reported user.
- Session concurrency: parallel requests for the same student/mentor pair produce at most one live session due to the unique sparse `activePairKey` index. Terminal transitions clear that key.
- Blocking: blocked pairs cannot discover each other, request/accept/start sessions, or send messages.
- Production identity gate: local registration is unavailable in production and accounts without a trusted `institutionVerifiedAt` (set by SSO) cannot authenticate.
