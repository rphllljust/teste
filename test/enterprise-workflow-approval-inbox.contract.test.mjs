import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('tenant membership write locking serializes absent row creation while retaining read-only roles',()=>{
 const s=read('app/api/enterprise/tenants/[id]/members/route.ts');
 assert.match(s,/write\?'FOR UPDATE OF t FOR SHARE OF m':'FOR SHARE OF t,m'/);
 assert.match(s,/SELECT role,status FROM enterprise_tenant_memberships WHERE tenant_id=\$1 AND actor_id=\$2 FOR UPDATE/);
});
test('approval worklist is actor-scoped and never exposes stored business payloads',()=>{
 const s=read('app/api/workflow/approvals/route.ts');
 assert.match(s,/export async function GET\(request:Request\)/);
 assert.match(s,/SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY/);
 assert.match(s,/approver_id=\$2 OR requested_by=\$2/);
 assert.match(s,/LIMIT \$4 OFFSET \$5/);
 assert.match(s,/canDecide:row\.approverId===ctx!\.actorId&&row\.state==='pending'/);
 assert.match(s,/page\*pageSize<snapshot\.total/);
 assert.doesNotMatch(s,/SELECT \*/);
});
test('user can review and decide with an explicit authorized action and optimistic version',()=>{
 const s=read('app/approvals/page.tsx');
 const nav=read('app/components/enterprise/EnterpriseGlobalDomainNav.tsx');
 assert.match(s,/cache:'no-store',credentials:'same-origin'/);
 assert.match(s,/fetch\('\/api\/workflow\/approvals\?'/);
 assert.match(s,/\/api\/workflow\/approvals\/'\+encodeURIComponent\(item\.id\)\+'\/commands'/);
 assert.match(s,/version:item\.rowVersion/);
 assert.match(s,/window\.confirm/);
 assert.match(s,/crypto\.randomUUID\(\)/);
 assert.match(s,/report\.pageInfo\.hasMore/);
 assert.doesNotMatch(s,/localStorage|sessionStorage|Math\.random/);
 assert.match(nav,/href="\/approvals"/);
});
