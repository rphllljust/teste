import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyPayablesOverview} from '../lib/ui/finance-payables-evidence.ts';

const metric=(count=4,value='5147663700')=>({
 metricId:'payables.outstanding',status:'available',authority:'payables.persistedLedger.v1',count,value
});
const sample=[
 {id:'p1',supplier:'Fornecedor A',sourceReference:'PED-001',description:'Obrigação documentada',amountScaled:'5000000000',paidScaled:'0',outstandingScaled:'5000000000',dueDate:'2026-12-21'},
 {id:'p2',supplier:'Fornecedor B',sourceReference:'PED-002',description:'Obrigação documentada',amountScaled:'100000000',paidScaled:'0',outstandingScaled:'100000000',dueDate:'2026-12-22'},
 {id:'p3',supplier:'Fornecedor C',sourceReference:'PED-003',description:'Obrigação documentada',amountScaled:'40000000',paidScaled:'0',outstandingScaled:'40000000',dueDate:'2026-12-23'},
 {id:'p4',supplier:'Fornecedor D',sourceReference:'PED-004',description:'Obrigação documentada',amountScaled:'7663700',paidScaled:'0',outstandingScaled:'7663700',dueDate:'2026-12-24'}
];
const payload=(rows=sample,hasMore=false,total=rows.length)=>({items:rows,pageInfo:{total,sourceTotal:total,hasMore}});
test('four titles reconcile exactly to R$514,766.37 in scaled BigInt arithmetic',()=>{
 const r=verifyPayablesOverview(metric(),payload());
 assert.equal(r.status,'consistent');assert.equal(r.rows.length,4);
 assert.equal(r.expectedCount,4);
});
test('mismatching independent snapshots never assert settlement or matching evidence',()=>{
 assert.equal(verifyPayablesOverview(metric(4,'5147663701'),payload()).status,'divergent');
 assert.equal(verifyPayablesOverview(metric(3),payload()).status,'divergent');
});
test('paging, null payload and incomplete totals fail closed',()=>{
 assert.equal(verifyPayablesOverview(metric(),payload(sample,true,30)).status,'partial');
 assert.equal(verifyPayablesOverview(metric(),payload(sample,false,5)).status,'partial');
 assert.equal(verifyPayablesOverview(metric(),payload(sample,false,2)).status,'unavailable');
 assert.equal(verifyPayablesOverview(metric(),null).status,'unavailable');
});
test('each title must have an origin and coherent principal-paid balance',()=>{
 assert.equal(verifyPayablesOverview(metric(),payload(sample.map((s,i)=>i===0?{...s,paidScaled:'-1'}:s))).status,'unavailable');
 assert.equal(verifyPayablesOverview(metric(),payload(sample.map((s,i)=>i===0?{...s,sourceReference:null}:s))).status,'unavailable');
 assert.equal(verifyPayablesOverview(metric(),payload(sample.map((s,i)=>i===0?{...s,dueDate:'2026/12/01'}:s))).status,'unavailable');
 assert.equal(verifyPayablesOverview(metric(),payload(sample.map((s,i)=>i===0?{...s,outstandingScaled:'-1'}:s))).status,'unavailable');
});
test('metric source, integer values and nonnegative counts must be certified',()=>{
 assert.equal(verifyPayablesOverview({...metric(),authority:'unknown'},payload()).status,'unavailable');
 assert.equal(verifyPayablesOverview({...metric(),value:'-100'},payload()).status,'unavailable');
 assert.equal(verifyPayablesOverview({...metric(),count:NaN},payload()).status,'unavailable');
 assert.equal(verifyPayablesOverview({...metric(),metricId:'billing.invoiced'},payload()).status,'unavailable');
});
test('large amounts are compared without floating point loss',()=>{
 const rows=[{...sample[0],amountScaled:'9007199254740993',outstandingScaled:'9007199254740993',paidScaled:'0'}];
 assert.equal(verifyPayablesOverview(metric(1,'9007199254740993'),payload(rows)).status,'consistent');
});
