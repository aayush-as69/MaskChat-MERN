# MaskChat Documentation

This directory contains the technical documentation for the MERN implementation of MaskChat.

## Documentation map

Start with the [project README](../README.md) for setup, configuration and commands.

### Guides

| Document | Purpose |
|---|---|
| [Deployment](DEPLOYMENT.md) | Frontend/backend deployment, Docker images and production configuration |
| [Runbook](RUNBOOK.md) | Day-to-day operations, health checks and incident steps |
| [SSO setup](SSO_SETUP.md) | OIDC sign-in configuration and production gate |
| [Security & privacy](SECURITY_PRIVACY.md) | Authentication, authorization, privacy and abuse controls |
| [Mentor verification](MENTOR_VERIFICATION.md) | Mentor eligibility, ID storage and review workflow |
| [Matching, groups & operations](MATCHING_GROUPS_OPERATIONS.md) | Matching queue, group sessions and operational controls |
| [AI integration](AI_INTEGRATION.md) | AI assistant architecture, limits and configuration |
| [Testing](TESTING.md) | Unit, client and integration tests, and what CI runs |

### Historical records

These documents record past audits and validation runs. They are kept as written and may not match the current code.

| Document | Purpose |
|---|---|
| [Rebuild audit](REBUILD_AUDIT.md) | Review of the original MaskChat archive before the MERN rebuild |
| [Feature parity audit](FEATURE_PARITY_AUDIT.md) | Reference feature inventory and implementation status at the time |
| [Audit fixes](AUDIT_FIXES.md) | Remediation notes from the full audit |
| [Review refinements](REVIEW_REFINEMENTS.md) | Follow-up changes from code review |
| [Final test report](FINAL_TEST_REPORT.md) | Recorded validation results |

## System overview

MaskChat is split into a React/Vite client and an Express/Node backend. MongoDB is the persistent data store and Socket.IO provides authenticated real-time messaging. Redis is optional and, when `REDIS_URL` is set, shares Socket.IO events and rate limits across API instances.

```text
React/Vite
   │
   ├── REST API ───────────────┐
   │                           ▼
   └── Socket.IO ───────► Express API
                              │
                    ┌─────────┼─────────┐
                    ▼         ▼         ▼
                Auth/RBAC   Matching  Moderation
                    │         │         │
                    └─────────┼─────────┘
                              ▼
                         MongoDB/Mongoose
```

The backend remains authoritative for identity, permissions, matching, moderation and session state. UI controls are not security boundaries.

## Documentation rule

When implementation changes, update the relevant document in the same change. Do not document planned functionality as implemented. Security claims must be backed by the server code and tests.