import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const get=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

test('NextCRM exhausted transient events are owner-requeued without bypassing mappings',()=>{
 const route=get('app/api/clients/[id]/nextcrm/retry/route.ts');
 assert.match(route,/requestContext\(request,true\)/);
 assert.match(route,/o.erp_owner_id=\$3/);
 assert.match(route,/o.status='dead'/);
 assert.match(route,/o.status='blocked' AND o.last_error_code='IDENTITY_MAPPING_REQUIRED'/);
 assert.doesNotMatch(route,/o.status='blocked' AND o.last_error_code='OWNER_MAPPING_REVOKED'/);
 assert.match(route,/o.last_error_code=ANY\(\$4::text\[\]\)/);
 assert.match(route,/i.active=true AND i.verified_at IS NOT NULL/);
 assert.match(route,/m.active=false OR m.verified_at IS NULL/);
 assert.match(route,/SET status='pending',attempts=0/);
 assert.match(route,/result.rowCount!==1/);
 assert.doesNotMatch(route,/UPDATE clients SET|UPDATE nextcrm_erp_client_account_mappings/);
});
test('Worker renews and settles only the exact owned lease before side effects',()=>{
 const s=get('lib/integrations/nextcrm/automatic-sync.ts');
 const renew=s.indexOf("SET lease_until=now()+interval '120 seconds'");
 const remote=s.indexOf('const v=await resolveIdentity(db,row,config.instanceKey)');
 assert.ok(renew!==-1 && remote>renew);
 assert.match(s,/if\(lease.rowCount!==1\)continue/);
 assert.match(s,/if\(completedAck.rowCount!==1\)continue/);
 assert.match(s,/if\(disposition.rowCount!==1\)continue/);
 assert.match(s,/lease_until=now\(\)\+interval '40 seconds'/);
});
test('ERP offers a bounded recovery action on actual dead event only',()=>{
 const ui=get('app/ClientsWorkspace.tsx');
 assert.match(ui,/nextcrm\.sync\.status==='dead'/);
 assert.match(ui,/nextcrm\.sync\.lastErrorCode==='IDENTITY_MAPPING_REQUIRED'/);
 assert.match(ui,/nextcrm\/retry/);
 assert.match(ui,/Reprocessar sincronização/);
});
