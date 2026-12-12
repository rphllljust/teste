import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../integrations/nextcrm-bridge-overlay/inngest/functions/cisne-account-sync-receipt.ts',import.meta.url),'utf8');

test('ASYNC-10: invalid schema and cross-tenant business events are permanent failures',()=>{
 assert.match(source,/import \{NonRetriableError\} from "inngest";/);
 assert.match(source,/throw new NonRetriableError\("CISNE_SYNC_EVENT_SCHEMA_INVALID"\)/);
 assert.match(source,/throw new NonRetriableError\("CISNE_SYNC_TENANT_SCOPE_MISMATCH"\)/);
 assert.ok(source.indexOf('CISNE_SYNC_TENANT_SCOPE_MISMATCH') <
  source.indexOf('prismadb.crm_Accounts.findUnique'),
 'Tenant must be verified before any account database step');
});
test('ASYNC-08: a temporarily absent account remains retriable, never faked as persisted',()=>{
 assert.match(source,/if\(!account\)\s+throw Error\("CISNE_SYNC_ACCOUNT_NOT_PERSISTED"\)/);
 assert.match(source,/if\(account\.deletedAt\)\s+throw new NonRetriableError\("CISNE_SYNC_ACCOUNT_REVOKED"\)/);
 assert.match(source,/if\(account\.external_ref!==d\.erp_client_id\)\s+throw new NonRetriableError\("CISNE_SYNC_ACCOUNT_REFERENCE_MISMATCH"\)/);
 assert.match(source,/retries:3/);
 assert.doesNotMatch(source,/return \{accepted:true\}[\s\S]*?account\.external_ref/);
});
test('ASYNC-10: terminal failure cannot be confused with a completed HML receipt',()=>{
 const route=readFileSync(new URL('../integrations/nextcrm-bridge-overlay/app/api/internal/erp-inngest-run-evidence/route.ts',import.meta.url),'utf8');
 assert.match(route,/terminalSuccess:state==="COMPLETED"&&!!endedAt/);
 assert.match(route,/if\(state==="COMPLETED"&&!endedAt\)/);
 assert.match(route,/payload\.tenant_key!==tenant/);
});
