# CISNE ERP — HML release hardening (2026-12-04)

Base: `feat/cisne-superlote-operacional-0025`. This change is intended for an
isolated staging review before promoting the branch that Railway deploys.

## Evidence classification

- PostgreSQL and API handler integration are tested on disposable databases.
- An HTTP 200 health response certifies database connectivity and required schema,
  never the existence or quality of tenant/customer/financial fixtures.
- Operational integrity remains separately gated by the authenticated
  `/api/enterprise/transaction-integrity` and multi-persona HML UAT.
- Fiscal workflows remain manual; no external tax gateway is required.

## Identity lifecycle

`scripts/start-staging-with-hml-identities.mjs` is now runtime-only. It does
not create identities, overwrite password hashes, reactivate disabled memberships,
or erase failed login attempts when Railway restarts or redeploys.

For a brand-new staging database only, an authorized operator can explicitly run
`node scripts/bootstrap-staging-identities.mjs` with:
`RAILWAY_ENVIRONMENT_NAME=staging`,
`CISNE_STAGING_AUTH_MODE=individual` and
`CISNE_HML_IDENTITY_BOOTSTRAP_CONFIRM=NEW_IDENTITIES_ONLY`, with the existing
three identity environment variables already securely provisioned.

The bootstrap refuses conflicting usernames, inactive memberships, disabled
accounts, conflicting owner claims and ambiguous tenants. It is idempotent for
existing active exact matches, and never rotates a password. Existing environments
do not need to bootstrap again. Password rotation and role restoration require
an explicitly audited administrative procedure, not a container restart.

## Release acceptance and NO-GO

1. Full quality pipeline green (`quality` and `CISNE full-stack checks`).
2. PostgreSQL migration ledger and handler integration green.
3. Read-only public probe: `node scripts/verify-hml-public-release.mjs`.
4. Strict signed three-persona UAT against the actual HML tenant and persisted
   operational fixture; absence of evidence is NO-GO.
5. No critical results in `/api/enterprise/transaction-integrity`, backed by
   authenticated evidence, including field acceptance, measurement, invoice,
   settlement, bank reconciliation and balanced accounting journals.
6. PostgreSQL backup restore proof for the targeted environment.
7. Only after all gates: merge/fast-forward into the Railway staging branch.

The static route contract has been updated to reflect actual scoped ownership:
a directly owned order OR a verified declared owner with active owner membership
in the same active tenant. The server-side authorization check remains mandatory
before reading any order or measurement event.

## Open operational dependencies

Railway GitHub check-suite enforcement and recurring PostgreSQL backups must be
reviewed at the infrastructure layer. They are NOT certified merely because the
code pipeline reports green. Release decisions must report these explicitly.
