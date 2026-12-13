# MaskChat operations runbook

## Services and health
- `GET /api/v1/health` liveness; `GET /api/v1/ready` readiness (503 until MongoDB is connected).
- `GET /api/v1/metrics` Prometheus text, requires `Authorization: Bearer $METRICS_TOKEN` (404 without a token configured).
- Logs are JSON, one line per event, with `requestId` (also returned to clients on 500s). Search by `requestId` to trace a failure.

## Scaling out
1. Set `REDIS_URL` on every API instance (Socket.IO adapter). Without it the API warns `socket_single_instance_only`.
2. Use sticky sessions at the load balancer for the websocket transport.
3. Set `RUN_WORKER=false` on all but one or two replicas; the matching worker uses atomic claims so extra workers are safe, only wasteful.
4. Rate limits automatically use Redis when `REDIS_URL` is set (shared across replicas) and fail open to per-instance memory if Redis is down.

## Incident playbooks
- **Elevated 5xx**: check `/admin/ops/alerts`, find a failing `requestId` in logs, check MongoDB readiness first.
- **Chat not delivering across instances**: confirm Redis reachable from all instances; look for `socket_redis_adapter_enabled` at startup.
- **User reports harassment**: Moderation → evidence (messages are only visible to institution moderators through the audited evidence endpoint) → ban. Banning disconnects live sockets immediately.
- **Account compromise**: password change/reset or logout increments `tokenVersion`, invalidating all existing sessions and sockets.
- **Mail not sending**: without `SMTP_URL` the mailer logs metadata only (never bodies in production). Configure SMTP and `MAIL_FROM`.

## Data retention (configurable)
| Data | Setting | Default |
|---|---|---|
| Notifications, AI usage records | `NOTIFICATION_RETENTION_DAYS` | 90 days (TTL index) |
| Audit log | `AUDIT_RETENTION_DAYS` | 180 days (TTL index) |
| Mentor ID documents | `ID_RETENTION_DAYS` | 0 = keep; otherwise purged N days after the application is finished (job runs every 6 hours on `RUN_WORKER=true` instances) |
| Password reset tokens | fixed | 30 minutes, single use |
Changing a TTL setting requires re-syncing indexes (`collMod` or drop and recreate the TTL index).

## Backups and restore
MongoDB backups (Atlas snapshots or `mongodump`) must be configured by the operator; this repository does not do it. Test a restore before pilot launch. Private ID uploads live in `PRIVATE_UPLOAD_DIR` (default) or in an S3-compatible bucket when `ID_STORAGE=s3` (`S3_BUCKET`, `S3_REGION`, optional `S3_ENDPOINT`, `S3_SSE`). Enable bucket versioning/backups there, and set `ID_ENCRYPTION_KEY` so documents are also encrypted by the app before upload; back the key up separately.

## Institutional sign-in (OIDC)
Set `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_REDIRECT_URI` (`https://api.example/api/v1/auth/sso/callback`) and `SSO_INSTITUTION_MAP` (`{"college.edu":"Example University"}`). Only verified emails on mapped domains are accepted. The flow is covered by a mock-IdP integration test in CI but has not been run against a real identity provider; test with your IdP's staging tenant before enabling in production. Details: [SSO_SETUP.md](SSO_SETUP.md).
