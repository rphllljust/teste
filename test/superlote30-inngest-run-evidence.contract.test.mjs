import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const file=new URL('../integrations/nextcrm-bridge-overlay/inngest/functions/cisne-account-sync-receipt.ts',import.meta.url);
const source=readFileSync(file,'utf8');

test('S30 receipt uses durable Inngest run/step, verifies real PostgreSQL account before declaring acceptance',()=>{
 assert.match(source,/async\(\{event,runId,attempt,step\}\)=>/);
 assert.match(source,/CISNE_INNGEST_RUN_ID_UNAVAILABLE/);
 assert.match(source,/step\.run\("cisne-verify-persisted-account-v1"/);
 assert.match(source,/prismadb\.crm_Accounts\.findUnique/);
 assert.match(source,/account\.external_ref!==d\.erp_client_id/);
 assert.match(source,/account\.deletedAt/);
 assert.match(source,/runId,attempt/);
 assert.match(source,/erpEventId:d\.erp_event_id/);
 assert.match(source,/inngestEventId:event\.id/);
 assert.match(source,/run_id:runId/);
 assert.match(source,/function_id:"cisne-account-sync-receipt"/);
 assert.doesNotMatch(source,/process\.env\.CISNE_NEXTCRM_BRIDGE_SECRET/);
});

test('S30 receipt rejects forged payload and does not assert Inngest terminal status before engine confirmation',()=>{
 assert.match(source,/CISNE_SYNC_EVENT_SCHEMA_INVALID/);
 assert.match(source,/CISNE_SYNC_ACCOUNT_NOT_PERSISTED_OR_REVOKED/);
 assert.match(source,/CISNE_SYNC_TENANT_SCOPE_MISMATCH/);
 assert.match(source,/d\.tenant_key!==configuredTenant/);
 assert.match(source,/process\.env\.CISNE_NEXTCRM_INSTANCE_KEY/);
 assert.doesNotMatch(source,/run_status:\s*["'](?:SUCCESS|COMPLETED)["']/);
});
