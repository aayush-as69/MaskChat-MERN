# Institutional SSO setup

MaskChat supports institutional sign-in with OpenID Connect (authorization code flow with PKCE), implemented in `server/src/routes/sso.js` with `openid-client`. It is disabled until configured. The flow is covered by a mock-IdP integration test (`server/src/integration/sso.integration.js`) in CI, but it has **not yet been run against a real college identity provider**.

## Configuration

SSO is enabled when all four OIDC variables are set (`config.SSO_ENABLED`):

| Variable | Purpose |
|---|---|
| `OIDC_ISSUER` | Issuer URL; discovery uses `<issuer>/.well-known/openid-configuration` |
| `OIDC_CLIENT_ID` | Client ID registered with the IdP |
| `OIDC_CLIENT_SECRET` | Client secret (server-side only) |
| `OIDC_REDIRECT_URI` | Must be `https://<api-host>/api/v1/auth/sso/callback` and registered exactly with the IdP |
| `SSO_INSTITUTION_MAP` | JSON map of verified email domain to institution name, for example `{"college.edu":"Example University"}` |

Plain-HTTP issuers are only accepted outside production (used by the local mock IdP in tests).

## Flow

1. The client checks `GET /api/v1/auth/sso/status` (`{ enabled }`) and shows the institution sign-in button.
2. `GET /api/v1/auth/sso/login` creates PKCE verifier, state and nonce, stores them in a signed 10-minute `maskchat_sso` cookie (path `/api/v1/auth/sso`), and redirects to the IdP requesting `openid email profile`.
3. `GET /api/v1/auth/sso/callback` verifies the flow cookie, exchanges the code (validating state, nonce and the ID token), and requires `email_verified === true`.
4. The email domain must appear in `SSO_INSTITUTION_MAP`. Banned or deleted accounts are refused.
5. New users are created as students with a random alias, the mapped institution and a trusted `institutionVerifiedAt`; existing users without that timestamp are marked verified. An `auth.sso_registered` audit event is written for new accounts.
6. The session cookie is set and the browser is redirected to `CLIENT_ORIGIN/app`. Failures redirect to `CLIENT_ORIGIN/login?sso_error=<reason>` (`not_configured`, `email_not_verified`, `institution_not_allowed`, `account_unavailable`, `sign_in_failed`).

The SSO login and callback routes share the credential rate limiter (`AUTH_RATE_LIMIT_MAX` per IP per 15 minutes).

## Production gate

In production, local registration is disabled (`ALLOW_DEV_AUTH=false` is enforced) and login/session middleware rejects users without a trusted `institutionVerifiedAt` timestamp. SSO is therefore the onboarding path for real students. A self-entered institution name or an email suffix is not verification; do not set `institutionVerifiedAt` manually to bypass this. Public demo accounts (`DEMO_MODE`) are the only exception and are sandboxed.

To bootstrap the first administrator, sign in through SSO once, then set `ADMIN_EMAIL` to that account's email; it is promoted at startup and on its next login.

## Before enabling with a real IdP

1. Obtain the issuer URL, client ID, client secret and allowed domain policy from the institution.
2. Register the redirect URI exactly and test against the IdP's staging tenant.
3. Confirm the official email domain(s) before adding them to `SSO_INSTITUTION_MAP` and `INSTITUTION_DOMAINS`.
4. Exercise negative paths (unverified email, unmapped domain, forged state, banned account) in staging; the mock-IdP test covers these locally.
5. Keep local development authentication separate from production SSO.
