import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const route=readFileSync(new URL('../app/api/crm/opportunities/[id]/reconcile/route.ts',import.meta.url),'utf8');
test('CRM remediation requires owner, row version, signed accepted proposal and justification',()=>{
 for(const word of ['requestContext(request,true)','expectedVersion','p.status=\'accepted\'','evidence_reference','FOR UPDATE','IDEMPOTENCY_CONFLICT','CRM_LOST_WITH_COMMITMENT'])assert.ok(route.includes(word),word);
 assert.match(route,/WHERE id=\$2 AND owner_id=\$3/);
 assert.match(route,/INSERT INTO crm_commands/);
});
