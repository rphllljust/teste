import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
const crm=readFileSync(new URL('../app/api/crm/route.ts',import.meta.url),'utf8');
const route=readFileSync(new URL('../app/api/crm/opportunities/consistency/route.ts',import.meta.url),'utf8');
test('commercial loss cannot silently discard accepted commitment',()=>{
 assert.match(crm,/command.stage==='lost'/);
 assert.match(crm,/p.status='accepted'/);
 assert.match(crm,/c.status IN \('active','closed'\)/);
 assert.match(crm,/CRM_COMMITMENT_CONFLICT/);
});
test('read-only CRM consistency is owner scoped and reports two critical mismatches',()=>{
 assert.match(route,/WHERE o.owner_id=\?/);
 assert.match(route,/CRM_LOST_WITH_COMMITMENT/);
 assert.match(route,/CRM_DOCUMENT_STAGE_DIVERGENCE/);
 assert.doesNotMatch(route,/export async function POST/);
});
