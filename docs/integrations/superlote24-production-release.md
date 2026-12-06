# CISNE ERP / NextCRM — Superlote 24 | Release gate

## Scope / hard safety boundary
Production is an active system. NEVER seed test identities, customers, files or service orders in production. Tests that create data run only against disposable CI PostgreSQL/MinIO. No cross-database transaction is promised. Multi-tenant auth and document ACL fail closed.

### Separate Railway projects
- CISNE ERP project `0835d357-6037-42e6-a534-6456422e1cf3`; production env `7d1bee71-e423-4f3a-9fd7-620e2ce7643e`; frontend/API service `115a9215-a563-41cc-8d24-f2d0474d75d1`.
- NextCRM project `797f2729-2050-491a-b09b-edc0faebf787`; production env `3bf6c6c4-1322-465f-850c-dfddce546689`; Web service `3588c32f-157b-4803-86fa-eb89dc82c28f`.
- The NextCRM PG17, MinIO, Inngest and gateways are their existing independent services, not copies of staging.
- Existing production-specific internal bridge: `https://nextcrm-bridge-gateway-production.up.railway.app`; public NextCRM sign-in: `https://nextcrm-gateway-production.up.railway.app/en/sign-in`.

## Last pre-Superlote24 known-good application revisions
- ERP: `276cd5df4587b51f85174e1c396f6026eb960162`; deploy `fbe895d0-b05f-492b-91be-0fd58839ad70`.
- NextCRM Web: `a009b5c8d1765f6664873041c8315b03e5127c9b`; deploy `38ed4487-bd17-4070-85e0-44c4c3429263`; Dockerfile `/Dockerfile.nextcrm`.
- The old application revisions do NOT implement the new production bridge flow; rolling back may restore availability without restoring new integration features.

## Production deployment order (no GO without gates)
1. Require successful GitHub CI for the exact immutable release commit: `quality`, `Full application source and build`, NextCRM signed account+document Prisma integration, custom NextCRM image boot, production image build, MinIO signed-file checks, PostgreSQL handlers and security invariants.
2. Ensure PostgreSQL+MinIO health and check readiness; do not recreate schemas or disks. No new NextCRM DDL in this release; the existing startup applies only pending reviewed upstream Prisma migrations. Review migration log before deciding rollout.
3. Set NextCRM Web service Dockerfile to `/Dockerfile.nextcrm.production`. Deploy precisely the approved release SHA of `rphllljust/teste`; wait for SUCCESS and validate logs, existing data, and no demo seed.
4. Keep the existing NextCRM public and signed Caddy gateways unchanged. Confirm exact allowlisted private APIs and rejection of unsigned/forged HMAC; never open generic /api/internal from the public login gateway.
5. Deploy the **same approved release SHA** to ERP web service; preserve all existing production secrets and `CISNE_NEXTCRM_BASE_URL`. Check `/api/health/ready` and log origins.
6. Validate read-only browser and gateway smoke; for a legitimate mapped and authorized ERP subject, validate `/api/integrations/nextcrm/health` returns signed 404-negative proof. Do not assert a positive B2B business flow merely from HTTP 200 health.
7. Execute full positive business transactions ONLY in disposable CI/HML (real PostgreSQL+MinIO), then check genuine existing production mappings and permitted reads when operator-approved. Do not create production fixtures.
8. Require permission-gated CRM link in production, real authenticated NextCRM session; do NOT suggest SSO exists.
9. Record service deployment IDs, exact published SHAs, CI job IDs, signed request correlation IDs (never secrets), real matched customer/document examples, approvals and any unverified flow explicitly.

## Field authority / sync contract
- ERP is system of record for core client legal name, document ID, business ownership and OS state. The NextCRM bridge account update endpoint accepts only CRM-owned contact/billing/shipping/description fields (no legal name, ERP id, owner id, OS state, or tenant changes).
- ERP↔NextCRM identity mapping requires an approved, verified, active ERP actor ↔ CRM user association. A new account is created by a signed server command only after mapped identity and ownership checks, then the ERP writes its mapping inside a local SQL transaction. Duplicate request produces same account id; missing mapping is NOT silently inferred by name.
- ERP owns OS and OS transitions. NextCRM stores CRM account/document metadata only. OS document links are immutable/audited ERP metadata, reauthorized on every lookup. No cross-system 2PC.
- File download requires fresh CRM ACL + account association, exact version+SHA256, a 60-second presigned GET for approved MinIO `documents/` object, no redirect following, byte cap and final SHA256 digest verification.

## Rollback / recovery
- **Code rollback is not data rollback.** Restore NextCRM Web old `/Dockerfile.nextcrm` and pin old immutable SHA `a009b5c8...` if the new NextCRM container fails; inspect latest logs and errors first. Deploy ERP old SHA `276cd5df...` if required. Pin deployments explicitly: do NOT use branch HEAD for rollback.
- Keep all Postgres/MinIO volumes and production credentials; never wipe DB/bucket or backfill from HML. No destructive migration is authorized. A failed application deploy must not run arbitrary database repair.
- Railway built-in manual/PITR backups were unavailable under the last checked plan. An independent verified backup/restore procedure is a release risk before significant production writes. No claim of completed backup.
- Never disclose HMAC secrets, DB connection strings, user emails, tokens, or credentials in workflow logs or this document.

## Acceptance matrix (initial statuses, updated only from evidence)
| Criterion | Evidence required |
|---|---|
| Deployment versions and service health | Railway SUCCESS deploy IDs + 8 live replicas |
| HMAC connectivity | Real HTTP signed request to deployed backend, verified signed reply, negative forgery test |
| Account/tenant sync | Verified user mapping, actual create/lookup/update, duplicate replay, persisted SQL and denial tests |
| Document/OS | Real versioned private file, ACL+digest, persisted immutable metadata link and authorized retrieval |
| Navigation | Authenticated mapped user receives production HTTPS link; unauthorized user does not |
| Resilience | CI failure/retry/timeout/denied cross-owner; no partial success claimed |
| Full production GO | All above + legitimate production reads + backup/recovery evidence + login email configured |

**Never confuse CI success, code implemented, deployed service, and production business transactions. If positive transactions cannot be executed without inserting fake records in production, mark them NOT VALIDATED in production.**
