<div align="center">

# 🎭 MaskChat

**Privacy-first peer mentorship for verified campus communities.**

Students get matched with approved senior mentors, and nobody has to reveal who they are.

[![CI](https://github.com/aayush-as69/MaskChat-MERN/actions/workflows/ci.yml/badge.svg)](https://github.com/aayush-as69/MaskChat-MERN/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/node-%3E%3D22-339933?logo=node.js&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)
![Express](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-Mongoose%209-47A248?logo=mongodb&logoColor=white)
![Socket.IO](https://img.shields.io/badge/Socket.IO-4-010101?logo=socket.io&logoColor=white)

[Quick start](#-quick-start) · [Features](#-features) · [Architecture](#%EF%B8%8F-architecture) · [Configuration](#%EF%B8%8F-configuration) · [API](#-api-overview) · [Security](#-security-model) · [Docs](#-documentation)

</div>

---

## 📖 Overview

MaskChat is a MERN rebuild of the original MaskChat project. Students sign in with their institution, are matched with approved mentors by topic, language and weekly availability, and chat in authenticated realtime rooms under stable anonymous aliases. The backend is the security boundary: roles, institution scoping, mentor approval and moderation are enforced server-side.

## ✨ Features

| | Area | What you get |
|---|---|---|
| 🔐 | **Authentication** | HttpOnly JWT session cookies, bcrypt hashing, CSRF double-submit + origin checks, password change/reset, token versioning, optional OIDC institutional sign-in |
| 🎭 | **Identity privacy** | Stable anonymous aliases; contact details are blocked in chat, notes, forum and reports |
| ✅ | **Mentor verification** | Senior and junior (three-recommendation) applications, private ID upload, institution-scoped admin review, approval, suspension and revocation |
| 🤝 | **Matching** | Institution, expertise, rating, language and weekly-slot ranking; a persisted queue offers each request to the top three mentors at once, first accept wins, offers expire after 15 minutes |
| 🎓 | **Mentoring** | 1:1 sessions, group sessions with capacity, invite-only visibility and invitations, ratings that require a real two-sided conversation |
| 💬 | **Realtime chat** | Authenticated Socket.IO rooms, membership re-checks on every send, live sockets dropped on logout, ban or password change |
| 🛡️ | **Safety** | Report and block from the chat, moderator evidence view, audited bans, institution-scoped moderation, forum post remove/lock/restore |
| 🗣️ | **Community** | Institution-scoped forum with posts, replies, votes and accepted answers |
| 🤖 | **AI study assistant** | Optional server-side OpenAI-compatible gateway with daily limits; API keys never reach the browser |
| 🧾 | **Your data** | Account data export (JSON) and account deletion |
| 🧪 | **Public demo mode** | Optional passwordless, sandboxed student and mentor demo accounts (`DEMO_MODE`) |
| 📈 | **Operations** | Health/readiness probes, JSON logs with request IDs, token-protected Prometheus metrics, admin ops dashboard, alerts and incident records |
| ♿ | **Accessibility** | Skip link, live message region, accessible dialogs, reduced-motion support |

## 🏗️ Architecture

```mermaid
flowchart LR
  UI["React 19 + Vite SPA<br/>(lazy-loaded pages)"] -->|"REST /api/v1"| API
  UI -->|Socket.IO| RT
  subgraph Node["Express 5 / Node 22"]
    API["REST routes<br/>auth · sso · mentoring · matching · groups<br/>chat · moderation · forum · account · ops · ai"]
    RT["Socket.IO server"]
    W["Matching worker<br/>+ ID retention job"]
  end
  API --> DB[("MongoDB")]
  RT --> DB
  W --> DB
  RT <-.->|"optional adapter"| R[("Redis")]
  API <-.->|"shared rate limits"| R
  API -.->|"ID documents"| S3[("Private volume<br/>or S3-compatible")]
  API -.->|"OIDC"| IdP["Institution IdP"]
  API -.->|"optional"| LLM["OpenAI-compatible API"]
```

- The matching worker polls every 15 seconds (`RUN_WORKER=true`) and uses atomic claims, so extra workers are safe.
- With `REDIS_URL` set, Socket.IO fan-out and rate-limit counters are shared across instances (sticky sessions required).
- The web client is deployed separately from the API; the API needs a host with persistent WebSockets.

## 🧰 Tech stack

| Layer | Technology |
|---|---|
| Client | React 19, React Router 7, Vite 8, axios, socket.io-client, lucide-react |
| Server | Node.js 22+, Express 5, Socket.IO 4, Mongoose 9, Zod 4, helmet, express-rate-limit, jsonwebtoken, bcrypt, openid-client, nodemailer |
| Optional server deps | `redis` + `@socket.io/redis-adapter`, `@aws-sdk/client-s3` |
| Data | MongoDB 7 (CI), Redis 7 (optional) |
| Testing | Node test runner + supertest (server), Vitest + Testing Library + jsdom (client) |
| Tooling | npm workspaces, ESLint, Docker, GitHub Actions |

## 🚀 Quick start

**Requirements:** Node.js 22+, npm 10+, and MongoDB (local or Atlas).

```bash
git clone https://github.com/aayush-as69/MaskChat-MERN.git
cd MaskChat-MERN
npm install

cp server/.env.example server/.env      # set MONGODB_URI if not local
cp client/.env.example client/.env      # VITE_API_URL=http://localhost:4000

npm run dev                              # API on :4000, client on :5173
```

Open <http://localhost:5173>. In development (`ALLOW_DEV_AUTH=true`) you can register locally.

Optional local seed data (development only; the script refuses to run in production):

```bash
npm run seed
```

The seeded demo accounts are defined in `server/src/seed.js`. Never deploy them.

**Docker (local only):** `docker compose up --build` starts MongoDB and the API on port 4000 with development settings; run the client with `npm run dev:client`.

### Useful commands

| Command | Purpose |
|---|---|
| `npm run dev` | Run API and client together (`concurrently`) |
| `npm run dev:server` / `npm run dev:client` | Run one side only |
| `npm test` | Server unit tests, then client tests |
| `npm run build` | Production client build (`client/dist`) |
| `npm start` | Start the API (`node src/index.js`) |
| `npm run seed` | Seed development demo data |
| `npm --workspace server run lint` | ESLint for the API |
| `npm --workspace server run test:integration` | Real-service tests (needs `MONGO_TEST_URI`; `REDIS_URL` and `S3_TEST_ENDPOINT` enable the Redis and S3 tests) |
| `npm --workspace server run migrate:message-idempotency` | One-off index migration for databases from the earlier build |

## ⚙️ Configuration

Copy [`server/.env.example`](server/.env.example) (the complete template) to `server/.env`. All variables are validated with Zod in [`server/src/config.js`](server/src/config.js). The root `.env.example` is a shorter legacy subset; the server does not read it, but a root `.env` is where Docker Compose looks for `${VAR}` values.

### Core

| Variable | Default | Purpose |
|---|---|---|
| `NODE_ENV` | `development` | `development`, `test` or `production` |
| `PORT` | `4000` | API port |
| `CLIENT_ORIGIN` | `http://localhost:5173` | Exact allowed browser origin (HTTPS in production) |
| `MONGODB_URI` | `mongodb://127.0.0.1:27017/maskchat` | Database (must be non-local in production) |
| `COOKIE_SECRET` | dev placeholder | Session signing secret, at least 32 characters |
| `COOKIE_SECURE` | `false` | Must be `true` in production |
| `COOKIE_SAMESITE` | `lax` | `lax` or `none` (cross-site client) |
| `ALLOW_DEV_AUTH` | `true` | Local registration; must be `false` in production |
| `ADMIN_EMAIL` | | Existing account promoted to platform admin at startup / next login |
| `TRUST_PROXY` | `1` in production, else `0` | Proxy hops (or `true`/CIDRs) for client IPs |
| `LOG_LEVEL` | `info` (`error` in tests) | JSON log level |

### Institutions, SSO and demo

| Variable | Default | Purpose |
|---|---|---|
| `INSTITUTION_DOMAINS` | `galgotiacollege.edu` | Approved email domains; must be set explicitly in production |
| `INSTITUTION_EMAIL_PATTERN` | see example | Regex extracting cohort/institution/program codes from emails |
| `REQUIRE_INSTITUTION_DOMAIN` | `false` | Enforce the domain list; must be `true` in production |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_REDIRECT_URI` | | SSO is enabled when all four are set |
| `SSO_INSTITUTION_MAP` | `{}` | JSON map of verified email domain to institution name |
| `DEMO_MODE` | `false` | Public passwordless demo accounts |
| `DEMO_SESSION_MINUTES` | `120` | Demo session length (5–480) |

### Storage, mail, scaling and retention

| Variable | Default | Purpose |
|---|---|---|
| `REDIS_URL` | | Socket.IO Redis adapter and shared rate limits |
| `RUN_WORKER` | `true` | Run the matching worker and ID retention job on this instance |
| `ID_STORAGE` | `fs` | `fs` (private volume) or `s3` |
| `PRIVATE_UPLOAD_DIR` | `./private-uploads` | ID document directory; must be set explicitly in production with `fs` |
| `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`, `S3_PREFIX`, `S3_SSE` | `us-east-1`, `id-documents/`, `AES256` | S3-compatible ID storage (credentials from the standard AWS chain) |
| `ID_ENCRYPTION_KEY` | | Optional AES-256-GCM encryption of ID documents (24+ chars) |
| `ID_RETENTION_DAYS` | `0` (keep) | Delete ID documents of finished applications after N days |
| `NOTIFICATION_RETENTION_DAYS` | `90` | TTL for notifications and AI usage records |
| `AUDIT_RETENTION_DAYS` | `180` | TTL for audit log entries |
| `SMTP_URL`, `MAIL_FROM` | | Password-reset email via nodemailer (unset = not sent) |
| `AUTH_RATE_LIMIT_MAX` | `30` | Credential requests per IP per 15 minutes |

### AI, matching policy and observability

| Variable | Default | Purpose |
|---|---|---|
| `AI_API_KEY` | | Enables the AI assistant (server-side only) |
| `AI_BASE_URL`, `AI_MODEL`, `AI_DAILY_LIMIT` | `https://api.openai.com/v1`, `gpt-4o-mini`, `20` | OpenAI-compatible provider settings |
| `JUNIOR_MENTOR_MIN_RATING`, `JUNIOR_MENTOR_MIN_SESSIONS` | `4.5`, `5` | Recommender eligibility for junior mentor applications |
| `METRICS_TOKEN` | | Bearer token (16+ chars) for `/api/v1/metrics`; endpoint is 404 without it |
| `OBSERVABILITY_WINDOW_MS`, `OBSERVABILITY_MAX_SAMPLES`, `ERROR_RATE_ALERT`, `HTTP_P95_ALERT_MS`, `EVENT_LOOP_P99_ALERT_MS` | `60000`, `10000`, `0.1`, `1500`, `250` | In-process metrics and alert thresholds |

**Client:** `VITE_API_URL` is the API base URL (see [`client/.env.example`](client/.env.example)). Never put secrets in `VITE_` variables.

> [!IMPORTANT]
> With `NODE_ENV=production` the API refuses to start on unsafe settings: default or placeholder `COOKIE_SECRET`, `COOKIE_SECURE=false`, `ALLOW_DEV_AUTH=true`, `REQUIRE_INSTITUTION_DOMAIN=false`, a non-HTTPS `CLIENT_ORIGIN`, a local `MONGODB_URI`, missing `INSTITUTION_DOMAINS`, or missing `PRIVATE_UPLOAD_DIR` / `S3_BUCKET`.

## 🔌 API overview

All REST routes live under `/api/v1`. State-changing requests need the CSRF token from `GET /api/v1/csrf` and an allowed `Origin`.

| Area | Routes |
|---|---|
| Health | `GET /health`, `GET /ready`, `GET /metrics` (bearer `METRICS_TOKEN`) |
| Auth | `POST /auth/register` (dev only), `/auth/login`, `/auth/logout`, `/auth/change-password`, `/auth/forgot-password`, `/auth/reset-password`, `GET /auth/me`, `GET`/`POST /auth/demo` |
| SSO | `GET /auth/sso/status`, `/auth/sso/login`, `/auth/sso/callback` |
| Mentoring | `/dashboard`, `/mentors`, `/mentors/me`, `/sessions`, `/sessions/:id/status`, `/sessions/:id/rating` |
| Matching | `/matching/queue`, `/matching/queue/me`, `/matching/queue/inbox`, `/matching/queue/:id/{accept,decline,refresh,cancel}` |
| Groups | `/group-sessions`, `/group-sessions/:id/{join,leave,invite,manage}` |
| Chat and safety | `/conversations`, `/conversations/:id/messages`, `/reports`, `/blocks`, `/notifications` |
| Mentor applications | `/mentor-applications`, `/mentor-applications/me`, `/mentor-applications/:id/id`, `/mentor-applications/recommendable`, `/mentor-applications/:id/recommendations`, `/admin/mentor-applications/...` |
| Forum | `/forum/categories`, `/forum/posts`, replies, votes, accepted answer, reports |
| Moderation and admin | `/moderation/reports`, evidence, forum actions, `/admin/users`, `/admin/users/:id/ban`, `/admin/ops/{metrics,alerts,incidents,pilot-readiness}` |
| Account and AI | `GET /account/export`, `DELETE /account`, `POST /ai/ask` |

Socket.IO events: `conversation:join`, `conversation:typing`, `message:send`.

## 🔒 Security model

The backend is the security boundary; UI controls are never authorization.

- Server-side role and institution checks on every route, with tenant filters applied in MongoDB.
- HttpOnly cookies, bcrypt hashing, constant-time login path, CSRF double-submit plus origin checks, helmet headers, 32 KB JSON limit.
- Token versioning: logout, password change or reset invalidates all sessions and live sockets.
- Per-account rate limits, with stricter limits on credential endpoints, heavy writes, ID uploads and AI.
- Mentor privileges only after approval; ID documents stay in private storage (optionally encrypted) and are served only to authorised reviewers.
- In production, accounts without a trusted `institutionVerifiedAt` (set by SSO) cannot sign in.
- Production start-up refuses unsafe configuration.

Read [docs/SECURITY_PRIVACY.md](docs/SECURITY_PRIVACY.md) before deploying.

## 🧪 Testing and CI

```bash
npm test                                         # server unit + client tests
npm --workspace server run lint
MONGO_TEST_URI=mongodb://127.0.0.1:27017/maskchat_test \
  npm --workspace server run test:integration    # real MongoDB (+ Redis / S3 when configured)
npm run build
```

[GitHub Actions](.github/workflows/ci.yml) runs on pushes to `main`, pull requests and manual dispatch, on Node 22 with MongoDB 7 and Redis 7 service containers:

lint → unit and client tests → SeaweedFS S3 server → integration tests (auth, tenancy, realtime, matching, moderation, password reset, SSO with a mock IdP, Redis cross-instance relay, S3 storage) → client build → Docker image build and production-config smoke test (readiness, health, non-root user).

See [docs/TESTING.md](docs/TESTING.md).

## ☁️ Deployment

```text
Static frontend (Vercel, Netlify…)
        │ HTTPS
        ▼
Persistent Node + Express host  ──  Socket.IO (+ Redis when scaling out)
        │
        ▼
   MongoDB Atlas
```

- **Frontend:** `client/vercel.json` provides the SPA rewrite; build with `VITE_API_URL` pointing at the API.
- **API:** the root [`Dockerfile`](Dockerfile) builds a non-root API image (port 4000). [`docker-compose.prod.yml`](docker-compose.prod.yml) is a production template whose required variables must be supplied; [`docker-compose.yml`](docker-compose.yml) is local-only.

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) and [docs/RUNBOOK.md](docs/RUNBOOK.md).

## 🗂️ Project structure

```text
MaskChat-MERN/
├── client/
│   ├── src/
│   │   ├── main.jsx          app shell and routes
│   │   ├── ui.jsx            shared UI pieces
│   │   ├── api.js, socket.js API and realtime clients
│   │   ├── pages/            lazy-loaded pages
│   │   └── *.test.jsx        Vitest tests
│   └── vercel.json           SPA rewrite
├── server/
│   ├── src/
│   │   ├── index.js          bootstrap: MongoDB, Redis, worker, retention
│   │   ├── app.js            Express app, middleware, limiters
│   │   ├── config.js         Zod-validated environment
│   │   ├── routes/           auth, sso, mentoring, matchingQueue, groupSessions, chat,
│   │   │                     moderation, mentorApplications, forum, account, ops, ai
│   │   ├── socket.js         Socket.IO auth, rooms, throttling, Redis adapter
│   │   ├── matching*.js      ranking and queue worker
│   │   ├── idstore.js, idcrypto.js, retention.js   ID document storage
│   │   ├── models.js, seed.js, demo.js, bootstrap.js
│   │   ├── *.test.js         unit tests
│   │   └── integration/      tests against real MongoDB / Redis / S3
│   └── scripts/              one-off migrations
├── docs/
├── Dockerfile
├── docker-compose.yml        local development
└── docker-compose.prod.yml   production template
```

## 📚 Documentation

| Doc | Topic |
|---|---|
| [docs/README.md](docs/README.md) | Documentation index |
| [docs/SECURITY_PRIVACY.md](docs/SECURITY_PRIVACY.md) | Security and privacy |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Deployment |
| [docs/RUNBOOK.md](docs/RUNBOOK.md) | Operations, scaling, incidents, retention |
| [docs/SSO_SETUP.md](docs/SSO_SETUP.md) | Institutional authentication |
| [docs/MENTOR_VERIFICATION.md](docs/MENTOR_VERIFICATION.md) | Mentor verification |
| [docs/MATCHING_GROUPS_OPERATIONS.md](docs/MATCHING_GROUPS_OPERATIONS.md) | Matching, groups, operations |
| [docs/AI_INTEGRATION.md](docs/AI_INTEGRATION.md) | AI assistant |
| [docs/TESTING.md](docs/TESTING.md) | Test strategy |
| [docs/AUDIT_FIXES.md](docs/AUDIT_FIXES.md) | Audit remediation log |

## ⚠️ Known limitations

- OIDC sign-in is tested end to end against an in-process mock identity provider in CI, but not yet against a real college identity provider.
- Rate limits use Redis when `REDIS_URL` is set (shared across replicas), otherwise per-instance memory.
- The AI assistant depends on an external provider and is not a safety system.
- Backups, ID-storage retention and restore drills are the operator's responsibility.
- No load testing or real-user pilot data yet.

## 🧭 Project status

**Pilot-stage engineering project.** It demonstrates the product and its security boundaries; it does not claim institutional approval, legal compliance or a completed production identity-provider integration.

## 👥 Contributors

<a href="https://github.com/aayush-as69"><img src="https://github.com/aayush-as69.png" width="64" alt="Aayush Singh" /></a>
<a href="https://github.com/1Kaushaljha"><img src="https://github.com/1Kaushaljha.png" width="64" alt="Kaushal Jha" /></a>

[Aayush Singh](https://github.com/aayush-as69) · [Kaushal Jha](https://github.com/1Kaushaljha)

## 📄 License

No license file has been added yet. Until one is, all rights are reserved by the authors.
