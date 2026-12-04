import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

test('tenant KPIs are complete while the human exception queue stays deliberately capped',()=>{
 const svc=read('lib/application/service-control-tower.ts');
 const route=read('app/api/enterprise/tenants/[id]/service-needs/control-tower/route.ts');
 const ui=read('app/ServiceNeedsControlTower.tsx');
 assert.match(svc,/FROM \(\$\{entrySql\}\) complete_scope/);
 assert.match(svc,/SUM\(invoice_posting_gaps\)/);
 assert.match(svc,/SUM\(receipt_posting_gaps\)/);
 assert.match(svc,/SUM\(bank_match_gaps\)/);
 assert.match(svc,/scope:'tenant_owned_service_needs_full_scope'/);
 assert.match(svc,/n\.requested_date,n\.created_at,n\.id LIMIT 200/);
 assert.doesNotMatch(svc,/bankUnmatchedReceipts:entries\.rows\.reduce/);
 assert.match(route,/SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY/);
 assert.match(svc,/memberRole\(q,c\.tenantId,c\.actorId,false\)/);
 const authorization=read('lib/application/service-needs.ts');
 assert.match(authorization,/lockRows\?' FOR SHARE OF m,t':''/);
 assert.match(authorization,/lockRows=true/);
 assert.match(ui,/os três contadores financeiros abrangem toda a empresa/);
 assert.match(ui,/formatEnterpriseCents\(board\.finance\.billed_cents\)/);
 assert.match(ui,/enterpriseCentsDifference\(board\.finance\.billed_cents,board\.finance\.received_cents\)/);
 assert.doesNotMatch(ui,/Math\.max\(0,Number\(board\.finance\.billed_cents/);
 assert.match(ui,/não substitui o saldo do razão contábil conciliado/);
});
test('audit UI remounts on order switch to prevent cross-order cursor contamination',()=>{
 const s=read('app/components/enterprise/EnterpriseOrderAuditTimeline.tsx');
 assert.match(s,/return <OrderAuditTimeline key=\{orderId\} orderId=\{orderId\}\/\>/);
 assert.match(s,/function OrderAuditTimeline\(\{orderId\}/);
 assert.match(s,/abort\.abort\(\)/);
 assert.match(s,/data\.orderId!==orderId/);
});
