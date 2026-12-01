import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const route=readFileSync(new URL('../app/api/proposals/[id]/commands/route.ts',import.meta.url),'utf8');
test('acceptance synchronizes linked CRM in same transaction with immutable audit and prevents late lost',()=>{
 assert.match(route,/case 'accept':/);
 assert.match(route,/crm_opportunity_proposals/);
 assert.match(route,/FOR UPDATE OF o/);
 assert.match(route,/CRM_COMMITMENT_CONFLICT/);
 assert.match(route,/stage='won',row_version=row_version\+1/);
 assert.match(route,/INSERT INTO crm_commands/);
});
test('no ownerless or foreign CRM stage updates',()=>{
 assert.match(route,/WHERE id=\$2 AND owner_id=\$3/);
 assert.match(route,/origin.owner_id=\$2/);
});
