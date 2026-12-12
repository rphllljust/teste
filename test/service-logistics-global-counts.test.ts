import test from 'node:test';
import assert from 'node:assert/strict';
import {getServiceLogistics} from '../lib/application/service-logistics';

type Query=Parameters<typeof getServiceLogistics>[0];
const actor='f5ed12b3-59f6-4a48-b8c8-3ef897ee3d3a';
const tenant='847b1387-dc40-42c3-99a2-53e6ee64bdac';
const need='cf52cf82-0f85-42e0-8ae9-c6f88c9186ce';
const order='8e652c23-3807-4af5-8056-fad0e6ddcaca';
const asResult=(rows:Array<Record<string,unknown>>)=>({rows,rowCount:rows.length});
const context={tenantId:tenant,needId:need,actorId:actor};
function fixture(activeReservations:number,activeAllocations:number,verified=true,materialCoverage=false){
 const queries:string[]=[];
 const q:Query=async (sql,params=[])=>{
  queries.push(sql);
  if(sql.includes('SELECT m.role FROM enterprise_tenant_memberships'))
   return asResult([{role:'owner'}]);
  if(sql.includes('FROM cisne_erp_owner_declarations d'))
   return asResult(verified?[{one:1}]:[]);
  if(sql.includes('FROM svc_needs n LEFT JOIN service_orders o'))
   return asResult([{orderId:order,ledgerOwnerId:actor,orderStatus:'completed',needStatus:'completed'}]);
  if(sql.includes('FROM svc_plan_lines'))
   return asResult([{kind:'material',n:1},{kind:'vehicle',n:1}]);
  if(sql.includes('SELECT r.id,r.item_id'))
   return asResult(Array.from({length:101},(_,i)=>({id:'r-'+i,status:'released'})));
  if(sql.includes('FROM svc_material_plan_bindings'))
   return asResult([{ok:materialCoverage}]);
  if(sql.includes('SELECT a.id,a.row_version'))
   return asResult(Array.from({length:101},(_,i)=>({id:'a-'+i,status:'released'})));
  if(sql.includes('FROM inventory_consumption_events e'))
   return asResult([]);
  if(sql.includes('SELECT (SELECT COUNT(*)::int FROM inventory_reservations')){
   assert.deepEqual(params,[actor,order],'global aggregate must remain owner/order scoped');
   assert.match(sql,/a.status='active'/);
   assert.match(sql,/r.status IN \('reserved','consumed'\)/);
   return asResult([{activeReservations,activeAllocations}]);
  }
  throw Error('Unexpected query: '+sql.slice(0,120));
 };
 return {q,queries};
}

test('closed OS cannot appear fully released when a booking is outside 101-row display cap',async()=>{
 const f=fixture(1,1,true,true);
 const result=await getServiceLogistics(f.q,context);
 assert.equal(result.status,'ATTENTION_REQUIRED');
 assert.equal(result.summary?.activeAllocationCount,1);
 assert.equal(result.summary?.reservationCount,1);
 assert.equal(result.summary?.truncated,true);
 assert.equal(result.resources.length,100);
 assert.equal(result.reservations.length,100);
 assert.equal(result.findings.find(x=>x.code==='RESOURCE_RELEASE_PENDING')?.ok,false);
 assert.equal(result.findings.find(x=>x.code==='MATERIAL_RESERVATIONS')?.ok,true);
 assert.equal(result.findings.find(x=>x.code==='RESOURCE_ALLOCATIONS')?.ok,true);
});

test('zero global active resources and stock cannot be inferred from historical sample',async()=>{
 const f=fixture(0,0);
 const result=await getServiceLogistics(f.q,context);
 assert.equal(result.summary?.activeAllocationCount,0);
 assert.equal(result.findings.find(x=>x.code==='RESOURCE_RELEASE_PENDING')?.ok,true);
 assert.equal(result.findings.find(x=>x.code==='MATERIAL_RESERVATIONS')?.ok,false);
});

test('unverified owner cannot probe global active inventory/asset counts',async()=>{
 const f=fixture(2,3,false);
 await assert.rejects(()=>getServiceLogistics(f.q,context),{status:403,code:'FORBIDDEN'});
 assert.equal(f.queries.length,2);
});
