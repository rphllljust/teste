import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import {formatCivilDatePTBR} from '../lib/ui/civil-date.ts';
import {isTrustedOperationsResponse,isTrustedFinanceSnapshot,isCertifiedReceivableMetric,isCertifiedCycleMetric,isCertifiedClosedPeriodMetric} from '../lib/ui/overview-evidence.ts';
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

test('cycle metrics must come from a matching source and remain exact nonnegative integers',()=>{
 for(const [id,authority] of [
  ['billing.invoiced','billing.persistedInvoiceLedger.v1'],
  ['receivables.settled','receivables.persistedSettlementLedger.v1'],
  ['accounting.invoices.posted','accounting.verifiedInvoiceJournal.v1']
 ]){
  const metric={metricId:id,authority,value:'0',count:0,status:'available'};
  assert.equal(isCertifiedCycleMetric(metric,id),true);
  assert.equal(isCertifiedCycleMetric({...metric,value:'123456789123456789'},id),true);
  assert.equal(isCertifiedCycleMetric({...metric,authority:'unknown'},id),false);
  assert.equal(isCertifiedCycleMetric({...metric,value:'-1'},id),false);
  assert.equal(isCertifiedCycleMetric({...metric,count:-1},id),false);
  assert.equal(isCertifiedCycleMetric({...metric,status:'unknown'},id),false);
  assert.equal(isCertifiedCycleMetric({...metric,metricId:'receivables.outstanding'},id),false);
 }
 assert.equal(isCertifiedCycleMetric(undefined,'billing.invoiced'),false);
 assert.equal(isCertifiedCycleMetric({metricId:'billing.invoiced',authority:'billing.persistedInvoiceLedger.v1',value:'1',count:1,status:'available'},'unknown'),false);
});
test('period closure is certified only by the correct stored competence source',()=>{
 const closed={metricId:'finance.period.closed',authority:'finance.persistedPeriodCloses.v1',value:'1',count:1,status:'available'};
 assert.equal(isCertifiedClosedPeriodMetric(closed),true);
 assert.equal(isCertifiedClosedPeriodMetric({...closed,value:'0',count:0}),true);
 assert.equal(isCertifiedClosedPeriodMetric({...closed,value:'0'}),false);
 assert.equal(isCertifiedClosedPeriodMetric({...closed,value:'2',count:2}),false);
 assert.equal(isCertifiedClosedPeriodMetric({...closed,authority:'unverified'}),false);
 assert.equal(isCertifiedClosedPeriodMetric({...closed,status:'unknown'}),false);
});
