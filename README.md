<div align="center">

# 🎭 MaskChat

**Privacy-first peer mentorship for verified campus communities.**

Students get matched with approved senior mentors, and nobody has to reveal who they are.

[![CI](https://github.com/aayush-as69/MaskChat-MERN/actions/workflows/ci.yml/badge.svg)](https://github.com/aayush-as69/MaskChat-MERN/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/node-20%20%7C%2022-339933?logo=node.js&logoColor=white)
![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Vite-5%2B-646CFF?logo=vite&logoColor=white)
![Express](https://img.shields.io/badge/Express-4-000000?logo=express&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-Mongoose%208-47A248?logo=mongodb&logoColor=white)
![Socket.IO](https://img.shields.io/badge/Socket.IO-realtime-010101?logo=socket.io&logoColor=white)

[Quick start](#-quick-start) · [Features](#-features) · [Architecture](#-architecture) · [Security](#-security-model) · [Docs](#-documentation) · [Status](#-project-status)

</div>

---

## ✨ Features

| | Area | What you get |
|---|---|---|
| 🔐 | **Authentication** | HttpOnly session cookies, password hashing, CSRF + origin protection, password reset, optional OIDC institutional sign-in |
| 🎭 | **Identity privacy** | Stable anonymous aliases; contact details are blocked in chat, notes, forum and reports |
| ✅ | **Mentor verification** | ID upload, institution-scoped review, approval, suspension and revocation |
| 🤝 | **Matching** | Institution, topic, language and weekly-slot ranking; a persisted queue offers each request to the top three mentors at once, first accept wins |
| 🎓 | **Mentoring** | 1:1 sessions, group sessions, invitations, capacity limits, ratings that need a real two-sided conversation |
| 💬 | **Realtime chat** | Authenticated Socket.IO rooms, membership re-checks on every send, live sockets dropped on logout, ban or password change |
| 🛡️ | **Safety** | Report and block from the chat, moderator evidence view, audited bans, institution-scoped moderation |
| 🗣️ | **Community** | Forum with posts, replies, votes and accepted answers |
| 🤖 | **AI study assistant** | Optional server-side gateway; API keys never reach the browser |
| 📈 | **Operations** | Health and readiness probes, JSON logs with request IDs, token-protected Prometheus metrics, incident records |
| ♿ | **Accessibility** | Skip link, live message region, accessible dialogs, reduced-motion support |

## 🏗️ Architecture

```mermaid
flowchart LR
  UI["React + Vite SPA<br/>(lazy-loaded pages)"] -->|REST| API
  UI -->|Socket.IO| RT
  subgraph Node["Express / Node"]
    API["REST routes<br/>auth · mentoring · matching · forum · moderation"]
    RT["Socket.IO server"]
    W["Matching worker"]
  end
  API --> DB[("MongoDB")]
  RT --> DB
  W --> DB
  RT <-.->|"optional adapter"| R[("Redis")]
  API -.->|"OIDC"| IdP["Institution IdP"]
```

```text
client/            React 18 + Vite frontend (ui.jsx shared pieces, pages/ lazy-loaded)
server/
  src/routes/      REST route modules (auth, sso, mentoring, matchingQueue, groupSessions,
                   chat, moderation, mentorApplications, forum, account, ops, ai)
  src/helpers.js   shared serializers and query helpers
  src/socket.js    Socket.IO auth, rooms, throttling, optional Redis adapter
  src/integration/ tests that run against real MongoDB / Redis
docs/              security, deployment, runbook, testing and audit notes
```

## 🚀 Quick start

**Requirements:** Node.js 20+, npm 10+, and MongoDB (local or Atlas).

```bash
git clone https://github.com/aayush-as69/MaskChat-MERN.git
cd MaskChat-MERN
npm install

cp server/.env.example server/.env      # set MONGODB_URI
cp client/.env.example client/.env

npm run dev                              # API on :4000, client on :5173
```

Open <http://localhost:5173>.

Optional local seed data (development only, never deploy these credentials):

```bash
npm run seed
```

### Useful commands

| Command | Purpose |
|---|---|
| `npm run dev` | Run API and client together |
| `npm test` | Server unit tests and client tests |
| `npm run build` | Production client build |
| `npm --workspace server run lint` | ESLint for the API |
| `npm --workspace server run test:integration` | Real-database tests (needs `MONGO_TEST_URI`, plus `REDIS_URL` for the two-instance test) |

### Key configuration

| Variable | Purpose |
|---|---|
| `MONGODB_URI` | Database connection (non-local in production) |
| `COOKIE_SECRET` | Strong random secret for session signing |
| `CLIENT_ORIGIN` | Allowed browser origin (HTTPS in production) |
| `INSTITUTION_DOMAINS` | Approved institutional email domains |
| `ADMIN_EMAIL` | Account promoted to platform admin on login |
| `REDIS_URL` | Enables multi-instance Socket.IO |
| `OIDC_*`, `SSO_INSTITUTION_MAP` | Institutional sign-in (see [SSO setup](docs/SSO_SETUP.md)) |
| `SMTP_URL`, `MAIL_FROM` | Password-reset email |
| `METRICS_TOKEN` | Bearer token for `/api/v1/metrics` |
| `NOTIFICATION_RETENTION_DAYS`, `AUDIT_RETENTION_DAYS` | Data retention windows |
| `ID_STORAGE`, `S3_*`, `ID_ENCRYPTION_KEY` | Where ID documents live (private volume or S3-compatible bucket) and app-level encryption |

The full list with defaults lives in `server/.env.example`.

## 🔒 Security model

The backend is the security boundary; UI controls are never authorization.

- Server-side role and institution checks on every route, with tenant filters applied in MongoDB.
- HttpOnly cookies, bcrypt hashing, constant-time login path, CSRF double-submit plus origin checks.
- Token versioning: logout, password change or reset invalidates all sessions and live sockets.
- Per-account rate limits, with stricter limits on credential endpoints and heavy writes.
- Mentor privileges only after approval; institutional ID images stay in private storage and are served as sandboxed attachments.
- Production start-up refuses unsafe configuration (weak secrets, non-HTTPS origin, dev auth enabled).

Read [docs/SECURITY_PRIVACY.md](docs/SECURITY_PRIVACY.md) before deploying.

## 🧪 Testing and CI

GitHub Actions runs on Node 20 and 22 with MongoDB and Redis service containers:

lint → unit tests → integration tests (auth, tenancy, realtime, password reset, cross-instance Redis relay) → client build → Docker image build and smoke test.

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

The API needs a host with persistent WebSocket support. A non-root `Dockerfile` and `docker-compose.prod.yml` are included. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) and [docs/RUNBOOK.md](docs/RUNBOOK.md).

## 📚 Documentation

| Doc | Topic |
|---|---|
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
