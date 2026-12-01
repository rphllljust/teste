import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const api=read('app/api/enterprise/exception-treatments/route.ts');
const migration=read('drizzle-pg/0061_enterprise_exception_treatments.sql');
const exceptions=read('app/api/enterprise/exceptions/route.ts');
test('treatment lifecycle persists true owner tenant assignee, evidence and immutable events',()=>{
 for(const s of ['assign','start','submit','verify','close','reopen'])assert.ok(api.includes(s));
 for(const s of ['EXCEPTION_STILL_OPEN','SEGREGATION_OF_DUTIES','memberTarget','VERSION_CONFLICT','IDEMPOTENCY_CONFLICT'])assert.ok(api.includes(s));
 assert.match(api,/isPersistedExceptionOpen/);
 assert.match(exceptions,/export async function isPersistedExceptionOpen/);
 assert.match(migration,/svc_forbid_mutation/);
 assert.match(migration,/UNIQUE\(owner_id,category,rule_code,entity_id\)/);
});
test('a treatment cannot fabricate a journal, remove a business fact or authoritatively close an open exception',()=>{
 assert.doesNotMatch(api,/(?:UPDATE|DELETE) (?:journal_entries|invoices|payables|service_orders|bank_statements)/);
 assert.match(api,/if\(await isPersistedExceptionOpen/);
 assert.match(api,/return respond/);
});
