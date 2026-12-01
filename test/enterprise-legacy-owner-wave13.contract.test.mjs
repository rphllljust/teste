import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const route=readFileSync(new URL('../app/api/enterprise/tenants/[id]/legacy-owners/route.ts',import.meta.url),'utf8');
const migration=readFileSync(new URL('../drizzle-pg/0060_enterprise_legacy_owner_bridge.sql',import.meta.url),'utf8');
test('legacy access is anchored to server-owned staging actor and two distinct approved identities',()=>{
 assert.match(route,/CISNE_STAGING_ACTOR_ID/);
 assert.match(route,/CISNE_STAGING_AUTH_MODE/);
 assert.match(route,/cisne_erp_owner_declarations/);
 assert.match(route,/requested_by_actor_id===ctx!\.actorId/);
 assert.match(route,/SEGREGATION_OF_DUTIES/);
 assert.match(route,/CROSS_TENANT_OWNER/);
});
test('historical portfolio is read-only and never changes source owner or actor',()=>{
 assert.match(route,/link\?\.state==='approved'\?await counts/);
 assert.doesNotMatch(route,/(?:UPDATE|DELETE) (?:crm_opportunities|service_orders|invoices|payables|clients)/);
 assert.match(migration,/legacy_owner_id text NOT NULL UNIQUE/);
 assert.match(migration,/svc_forbid_mutation/);
});
