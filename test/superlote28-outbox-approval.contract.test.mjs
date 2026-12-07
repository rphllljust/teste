import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
const migration=readFileSync(new URL('../drizzle-pg/0058_nextcrm_approval_event_reliability.sql',import.meta.url),'utf8');
const prior=readFileSync(new URL('../drizzle-pg/0057_nextcrm_automatic_sync.sql',import.meta.url),'utf8');
const manifest=readFileSync(new URL('../scripts/migrate-postgres.mjs',import.meta.url),'utf8');
const e2e=readFileSync(new URL('./superlote26-dual-postgres-e2e.ts',import.meta.url),'utf8');

test('S28 keeps one client-change event per committed client version, while approvals may repeat',()=>{
 assert.match(prior,/UNIQUE\(erp_client_id,event_kind,source_version\)/);
 assert.match(migration,/WHERE event_kind='client.changed'/);
 assert.match(migration,/DROP CONSTRAINT %I/);
 assert.match(migration,/pg_get_constraintdef\(oid\)/);
 assert.doesNotMatch(migration,/DELETE\s+FROM\s+nextcrm_erp_sync_outbox/i);
 assert.doesNotMatch(migration,/TRUNCATE\s+nextcrm_erp_sync_outbox/i);
 assert.match(migration,/CREATE OR REPLACE FUNCTION cisne27_identity_event/);
 assert.match(migration,/CREATE OR REPLACE FUNCTION cisne27_account_event/);
 assert.match(migration,/OLD.verified_at IS DISTINCT FROM NEW.verified_at/);
 assert.match(manifest,/0058_nextcrm_approval_event_reliability/);
});

test('S28 real E2E covers renewed identities/accounts, original version, rollback and no duplicate CRM',()=>{
 assert.match(e2e,/identityBefore\+1/);
 assert.match(e2e,/accountBefore\+1/);
 assert.match(e2e,/versionBeforeReapproval/);
 assert.match(e2e,/transaction.query\('ROLLBACK'\)/);
 assert.match(e2e,/rolled-back client must have no outbox event/);
 assert.match(e2e,/reapprovals may not create duplicate CRM accounts/);
});

test('S28 account creation forbids implicit business reapproval, even during concurrent requests',()=>{
 const create=readFileSync(new URL('../app/api/clients/[id]/nextcrm/profile/route.ts',import.meta.url),'utf8');
 assert.match(create,/assertApprovedMapping\(existing\.rows\[0\]/);
 assert.match(create,/assertApprovedMapping\(locked\.rows\[0\]/);
 assert.match(create,/WHERE erp_client_id=\$1 LIMIT 1/);
 assert.match(create,/FOR SHARE OF c,i/);
 assert.match(create,/ON CONFLICT \(erp_client_id\) DO NOTHING/);
 assert.doesNotMatch(create,/ON CONFLICT \(erp_client_id\) DO UPDATE SET/);
 assert.match(create,/lookupAccountForClient\(identity\.nextcrmSubjectId, id, instanceKey\)/);
 assert.match(e2e,/revoked mapping may not be reactivated by the ordinary create endpoint/);
 assert.match(e2e,/SELECT active FROM nextcrm_erp_client_account_mappings/);
});

test('S28 dual PostgreSQL E2E exercises actual ERP client handlers before the outbox processor',()=>{
 assert.match(e2e,/registerClient\(/);
 assert.match(e2e,/commandClient\(/);
 assert.match(e2e,/client handler insertion and outbox trigger are atomic/);
 assert.match(e2e,/versioned ERP handler must generate its own outbox event/);
});

test('SL29 owner-scoped HML synchronization exposes outbox and signed CRM provenance',()=>{
 const route=readFileSync(new URL('../app/api/clients/[id]/nextcrm/route.ts',import.meta.url),'utf8');
 const hml=readFileSync(new URL('./superlote28-hml-functional.spec.mjs',import.meta.url),'utf8');
 assert.match(route,/RAILWAY_ENVIRONMENT_NAME === 'homologation'/);
 assert.match(route,/CISNE_HML_RELEASE_CHANNEL === 'superlote28'/);
 assert.match(route,/erp_owner_id=\$2/);
 assert.match(route,/event_kind AS "eventKind"/);
 assert.match(route,/source_version AS "sourceVersion"/);
 assert.match(route,/hmlEvidence \? 16 : 1/);
 assert.match(route,/\.\.\.outboxEvidence/);
 assert.match(route,/lookupAccountForClient\(subjectId, id, instanceKey\)/);
 assert.match(hml,/mark\('SYNC-02','PASS'/);
 assert.match(hml,/mark\('SYNC-04','PASS'/);
 assert.match(hml,/mark\('UI-12','PASS'/);
});


test('S30 preserves real ERP outbox ID through signed bridge and Inngest, and escalates only terminal worker failures',()=>{
 const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
 const verifier=read('lib/integrations/nextcrm/nextcrm-http-account-verifier.ts');
 const worker=read('lib/integrations/nextcrm/automatic-sync.ts');
 const emit=read('integrations/nextcrm-bridge-overlay/lib/erp-bridge/account-sync-event.ts');
 const update=read('integrations/nextcrm-bridge-overlay/app/api/internal/erp-account-update/route.ts');
 const inngest=read('integrations/nextcrm-bridge-overlay/inngest/functions/cisne-account-sync-receipt.ts');
 const lookup=read('integrations/nextcrm-bridge-overlay/app/api/internal/erp-account-lookup/route.ts');
 const cron=read('scripts/nextcrm-automatic-sync.ts');
 assert.match(worker,/remote\.accountId,\{name:v\.legal_name\},row\.id/);
 assert.match(worker,/CISNE_SYNC_OUTBOX_COMPLETED/);
 assert.match(verifier,/sourceEventId\?: string/);
 assert.match(verifier,/sourceEventId \? \{sourceEventId\}/);
 assert.match(update,/sourceEventId: uuid\.optional\(\)/);
 assert.match(update,/receiptEventId/);
 assert.match(emit,/erp_event_id:sourceEventId/);
 assert.match(inngest,/CISNE_INNGEST_ACCOUNT_RECEIPT_VERIFIED/);
 assert.match(inngest,/erp_event_id:d\.erp_event_id/);
 assert.match(lookup,/crm_Accounts\.count/);
 assert.match(lookup,/if\(accountCount!==1\)return reply\(404/);
 assert.match(cron,/CISNE_SYNC_DEFERRED_RETRY/);
 assert.match(cron,/if\(outgoing\.dead\|\|incoming\.pollErrors\)/);
 assert.doesNotMatch(cron,/if\(outgoing\.retried\|\|outgoing\.dead/);
});

test('S30 HML dual-control account reapproval forbids single-owner bypass and writes an audited outbox event',()=>{
 const api=readFileSync(new URL('../app/api/clients/[id]/nextcrm/approvals/route.ts',import.meta.url),'utf8');
 assert.match(api,/RAILWAY_ENVIRONMENT_NAME!=='homologation'/);
 assert.match(api,/CISNE_HML_RELEASE_CHANNEL!=='superlote28'/);
 assert.match(api,/NEXTCRM_SECOND_OWNER_REQUIRED/);
 assert.match(api,/d.identity_actor_id<>\$2/);
 assert.match(api,/lookupAccountForClient\(m.nextcrm_subject_id,id,instance\)/);
 assert.match(api,/NEXTCRM_REVOCATION_PROOF_REQUIRED/);
 assert.match(api,/nextcrmAccountApproval/);
 assert.match(api,/account.approved/);
 assert.match(api,/verified_at=clock_timestamp\(\)/);
 assert.match(api,/approvalReference:p.approvalReference/);
 assert.match(api,/reason:p.reason/);
 assert.doesNotMatch(api,/ON CONFLICT[^\n]*DO UPDATE/i);
 assert.match(api,/replayed:true/);
});

test('S30 worker distinguishes revoked mapping from absent mapping before all remote mutations',()=>{
 const worker=readFileSync(new URL('../lib/integrations/nextcrm/automatic-sync.ts',import.meta.url),'utf8');
 const e2e=readFileSync(new URL('./superlote26-dual-postgres-e2e.ts',import.meta.url),'utf8');
 assert.match(worker,/m\.active AS account_active/);
 assert.match(worker,/LEFT JOIN nextcrm_erp_client_account_mappings m ON m\.erp_client_id=c\.id/);
 assert.match(worker,/if\(v\.account_active!==true\|\|!v\.account_verified_at\)/);
 assert.match(worker,/block\('OWNER_MAPPING_REVOKED'\)/);
 assert.match(e2e,/revokedOutboxCycle=await processOutbox\(db\)/);
 assert.match(e2e,/blockedOutbox\.rows\[0\]\?\.last_error_code,'OWNER_MAPPING_REVOKED'/);
});

test('S30 the signed Inngest ingress receipt is validated and linked to the exact ERP outbox event',()=>{
 const verifier=readFileSync(new URL('../lib/integrations/nextcrm/nextcrm-http-account-verifier.ts',import.meta.url),'utf8');
 const worker=readFileSync(new URL('../lib/integrations/nextcrm/automatic-sync.ts',import.meta.url),'utf8');
 assert.match(verifier,/receiptEventId: string/);
 assert.match(verifier,/\^cisne-\[a-f0-9\]\{64\}\$/);
 assert.match(verifier,/return \{ accountId, receiptEventId:x.receiptEventId \}/);
 assert.match(worker,/const delivery=await verifier.updateAccountForClient/);
 assert.match(worker,/inngestEventId:delivery.receiptEventId/);
 assert.match(worker,/remote.accountId,\{name:v.legal_name\},row.id/);
});
