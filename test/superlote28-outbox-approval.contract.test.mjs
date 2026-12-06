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
