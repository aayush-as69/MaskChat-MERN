# MaskChat MERN Deployment

## Local development

Use Node.js 22+ and MongoDB. From the repository root:

```bash
npm install
cp server/.env.example server/.env
cp client/.env.example client/.env
npm run dev            # or npm run dev:server and npm run dev:client separately
```

The API defaults to `http://localhost:4000`; Vite defaults to `http://localhost:5173`. `server/.env` is read by the server workspace when launched through its npm script. Keep the two `.env` files out of version control.

For development-only demo accounts, run `npm run seed` with `NODE_ENV=development`. The seeded accounts are defined in `server/src/seed.js` and must never be deployed. The seed command refuses to run when `NODE_ENV=production`.

`docker compose up --build` (root `docker-compose.yml`) runs MongoDB 7 and the API with development settings and a known local secret. It is for local use only.

## Frontend on Vercel

- Project root: `client`
- Build command: `npm run build`
- Output directory: `dist`
- Environment variable: `VITE_API_URL=https://<your-persistent-api-host>`
- `client/vercel.json` rewrites every path to `/` for SPA routing.

Do not put API keys, database URIs, cookie secrets, HMAC keys, or storage credentials in frontend environment variables.

## Backend on a persistent Node host

Use a persistent Node.js host supporting long-lived WebSocket connections. Do not deploy the complete Socket.IO backend as a standard Vercel serverless function. The repository contains no Render, Railway or Vercel backend configuration; use the root `Dockerfile` (Node 22 Alpine, `npm ci --omit=dev --workspace server`, non-root `node` user, port 4000) or run `npm start` on the host.

`docker-compose.prod.yml` is a production template for the API only. It requires `CLIENT_ORIGIN`, `MONGODB_URI`, `COOKIE_SECRET` and `INSTITUTION_DOMAINS` (Compose fails without them), hard-codes the production safety flags, mounts a named volume at `/app/server/private-uploads`, and passes through `TRUST_PROXY` (default 1), `ADMIN_EMAIL` and `REDIS_URL`. Add any other variables you need (SSO, SMTP, S3, AI, `METRICS_TOKEN`) to its `environment` block or your platform.

Set at least:

- `NODE_ENV=production`
- `PORT` (host-provided where applicable)
- `MONGODB_URI`
- `CLIENT_ORIGIN` (exact HTTPS frontend origin)
- `COOKIE_SECRET` (cryptographically random, at least 32 characters)
- `COOKIE_SECURE=true`
- `ALLOW_DEV_AUTH=false`
- `REQUIRE_INSTITUTION_DOMAIN=true`
- `INSTITUTION_DOMAINS=<institution-approved-domain-list>`
- `PRIVATE_UPLOAD_DIR=<absolute-private-persistent-directory>` (with `ID_STORAGE=fs`), or `ID_STORAGE=s3` plus `S3_BUCKET` and related `S3_*` settings
- `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_REDIRECT_URI`, `SSO_INSTITUTION_MAP` for institutional sign-in ([SSO_SETUP.md](SSO_SETUP.md))
- `ADMIN_EMAIL` for the first administrator, `SMTP_URL`/`MAIL_FROM` for password reset, `METRICS_TOKEN` for Prometheus scraping
- `AI_API_KEY`, `AI_BASE_URL`, and `AI_MODEL` only if AI is enabled

Startup fails if any production safety check in `server/src/config.js` is not met (see the README configuration section).

The example user email domain in the project brief (`galgotiacollege.edu`) differs from the reference archive's documented default (`galgotiacollege.edu.in`). Confirm the official domain with the institution before setting `INSTITUTION_DOMAINS`. Do not enable multiple lookalike domains merely to make signup pass.

## Public demo access
Optional. Set `DEMO_MODE=true` (and optionally `DEMO_SESSION_MINUTES`) in the backend environment and redeploy the backend; no frontend change or seed run is needed. The frontend discovers it through `GET /api/v1/auth/demo` and shows the demo buttons. It is independent of `ALLOW_DEV_AUTH`, which must stay `false` in production. Demo users are `isDemo` accounts in "Demo University" with no password; they bypass only the institutional-verification gate and are blocked from reports, mentor applications, ID upload, recommendations and AI. Remove the demo data by deleting users with `isDemo: true` and their records if you retire the feature. See [SECURITY_PRIVACY.md](SECURITY_PRIVACY.md#public-demo-accounts).

## Private ID storage

With `ID_STORAGE=fs` (default), ID files are written to `PRIVATE_UPLOAD_DIR`, outside the frontend's public directory; in production this must be a private persistent volume with strict OS access controls, since an ephemeral filesystem is not sufficient. With `ID_STORAGE=s3`, files go to an S3-compatible bucket (`S3_BUCKET`, `S3_REGION`, optional `S3_ENDPOINT`, `S3_PREFIX`, `S3_SSE`) using the standard AWS credential chain. Set `ID_ENCRYPTION_KEY` to also encrypt documents with AES-256-GCM before storage, and back that key up separately. `ID_RETENTION_DAYS` enables a purge job (every 6 hours, on instances with `RUN_WORKER=true`) for documents of finished applications. Backups remain the operator's job. Never expose a static public URL for an ID document.

## Institutional authentication prerequisite

Local registration is disabled in production, and accounts need a trusted `institutionVerifiedAt`, which OIDC sign-in sets. OIDC is implemented and tested against a mock IdP in CI, but not yet against a live institutional IdP. Do not manually set `institutionVerifiedAt` to bypass this requirement. Complete [SSO_SETUP.md](SSO_SETUP.md) with the institution's staging IdP before enabling real student onboarding.

## AI configuration

The AI endpoint remains disabled if `AI_API_KEY` is empty. The provider must be OpenAI-compatible and support the configured `/chat/completions` endpoint. Use a restricted credential, set usage limits, and verify provider data-handling terms. AI is optional; the rest of MaskChat should remain usable when it is unavailable.

## Database and operations

- Use a least-privilege MongoDB database user and restrict network access.
- Configure MongoDB backups and verify restore procedures.
- To run more than one API instance, set `REDIS_URL` on every instance (Socket.IO adapter and shared rate limits), enable sticky sessions for WebSockets, and set `RUN_WORKER=false` on replicas that should not poll the matching queue. See [RUNBOOK.md](RUNBOOK.md).
- Verify `/api/v1/health` and `/api/v1/ready` after deployment.
- Run two-browser authentication and Socket.IO smoke tests.
- Run dependency audit and security regression tests before release.
