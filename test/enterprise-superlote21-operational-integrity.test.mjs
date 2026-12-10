import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import {formatCivilDatePTBR} from '../lib/ui/civil-date.ts';
import {isTrustedOperationsResponse,isTrustedFinanceSnapshot,isCertifiedReceivableMetric} from '../lib/ui/overview-evidence.ts';
const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('civil date is stable and rejects invalid calendar dates',()=>{
 assert.equal(formatCivilDatePTBR('2026-12-05'),'05/12/2026');
 assert.equal(formatCivilDatePTBR('2026-01-01T00:00:00Z'),'01/01/2026');
 assert.equal(formatCivilDatePTBR('2026-02-30'),'2026-02-30');
});
test('OS list drops obsolete requests and never asserts measurement completed by OS status',()=>{
 const ui=source('app/ServiceOperationsWorkspace.tsx');
 assert.match(ui,/listRequest\.current\?\.abort\(\)/);
 assert.match(ui,/signal:controller\.signal/);
 assert.match(ui,/if\(controller\.signal\.aborted\)return/);
 assert.match(ui,/Medições: \{selected\.relations\?\.measurements\?\?'—'\}/);
 assert.doesNotMatch(ui,/selected\.status==='COMPLETED'\?'progress-step done'/);
});
test('procurement query does not masquerade as empty on failure',()=>{
 const ui=source('app/ProcurementWorkspace.tsx');
 assert.match(ui,/totalQuantity>0/);
 assert.match(ui,/!listLoading&&!listError&&!data\?\.items\.length/);
 assert.match(ui,/\[query,status,page,refresh,initialOrderId\]\)/);
 assert.match(ui,/setListError\(e instanceof Error\?e.message:/);
});
test('governance uses a safe API response parser',()=>{
 assert.match(source('app/EnterpriseGovernanceWorkspace.tsx'),/readApiJson<T>\(response,'Operação empresarial indisponível\.'/);
});

test('overview refuses contradictory totals and malformed operational projections',()=>{
 const good={source:'postgres_owner_scoped_operations',generatedAt:'2026-12-10T20:50:36.000Z',
  summary:{total:43,draft:4,executing:2,overdue:0,unmeasured:10,authorized:3},
  pageInfo:{page:1,pageSize:8,total:43,hasMore:true},
  items:[{id:'02621A0A',title:'Locação autorizada',client:'Cliente de homologação',category:'Locação',
   status:'completed',dueDate:null,overdue:false,unmeasured:true,
   evidence:{measurements:0,invoices:0,executions:1}}]};
 assert.equal(isTrustedOperationsResponse(good),true);
 assert.equal(isTrustedOperationsResponse({...good,source:'unverified'}),false);
 assert.equal(isTrustedOperationsResponse({...good,summary:{...good.summary,total:2}}),false);
 assert.equal(isTrustedOperationsResponse({...good,pageInfo:{...good.pageInfo,hasMore:false}}),false);
 assert.equal(isTrustedOperationsResponse({...good,items:[{...good.items[0],status:'cancelled'}]}),false);
 assert.equal(isTrustedOperationsResponse({...good,items:[{...good.items[0],evidence:{...good.items[0].evidence,measurements:-1}}]}),false);
 assert.equal(isTrustedOperationsResponse({...good,items:[{...good.items[0],dueDate:'not-a-date'}]}),false);
});
test('receivables require an available, nonnegative persisted-ledger authority',()=>{
 const metric={metricId:'receivables.outstanding',value:'105000',count:17,status:'available',authority:'receivables.persistedSettlementLedger.v1'};
 assert.equal(isTrustedFinanceSnapshot({generatedAt:'2026-12-10T20:50:36Z',metrics:[metric]}),true);
 assert.equal(isCertifiedReceivableMetric(metric,'receivables.outstanding'),true);
 assert.equal(isCertifiedReceivableMetric({...metric,authority:'unknown'},'receivables.outstanding'),false);
 assert.equal(isCertifiedReceivableMetric({...metric,value:'-105000'},'receivables.outstanding'),false);
 assert.equal(isCertifiedReceivableMetric({...metric,count:-1},'receivables.outstanding'),false);
 assert.equal(isCertifiedReceivableMetric({...metric,status:'unknown'},'receivables.outstanding'),false);
 assert.equal(isCertifiedReceivableMetric({...metric,metricId:'receivables.overdue'},'receivables.outstanding'),false);
 assert.equal(isTrustedFinanceSnapshot({generatedAt:'2026-12-10T20:50:36Z',metrics:[{...metric,count:NaN}]}),false);
});
