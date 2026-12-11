/* eslint-disable @typescript-eslint/no-explicit-any -- SQL fixtures and JSON-projected route payloads */
/* Actual business route handlers against disposable PostgreSQL, not a mocked MRP. */
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET as mrpGet,POST as mrpPost} from '../../app/api/mrp/route';
import {POST as mrpCommand} from '../../app/api/mrp/commands/route';
import {POST as stock} from '../../app/api/inventory/route';
import {POST as procure} from '../../app/api/procurement/route';
import {POST as poCommand} from '../../app/api/procurement/[id]/commands/route';
import {POST as receive} from '../../app/api/procurement/[id]/receipts/route';
import {validateMrpSnapshot} from '../../app/MRPWorkspace';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw Error('MRP business integration requires disposable PostgreSQL');
const target=new URL(process.env.DATABASE_URL);
if(!['localhost','127.0.0.1'].includes(target.hostname) ||
 !['/cisne_ci','/cisne_test'].includes(target.pathname) ||
 !['cisne_ci','cisne_test'].includes(target.username))
 throw Error('NO_GO: refusing MRP fixture outside disposable CI database');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:3});
after(async()=>{await closeDatabase();await pool.end();});
const actor=randomUUID(),outsider=randomUUID(),itemId=randomUUID(),orderId=randomUUID();
const tenant=randomUUID(),needId=randomUUID(),binding=randomUUID(),supplierId=randomUUID();
const poId=randomUUID(),poLineId=randomUUID();
const tomorrow=new Date(Date.now()+7*86400_000).toISOString().slice(0,10);
const r=(who:string,path:string,body?:unknown)=>setTestIdentity(new Request('http://localhost'+path,{
 method:body===undefined?'GET':'POST',headers:{'content-type':'application/json'},
 ...(body===undefined?{}:{body:JSON.stringify(body)}),
}),who);
const payload=async(response:Response,status:number)=>{
 const data=await response.json() as Record<string,any>;
 assert.equal(response.status,status,JSON.stringify(data));
 return data;
};
test('MRP consolidates OS demand, physical reservations, approved PO and receipt; stale approval cannot buy',async()=>{
 await payload(await stock(r(actor,'/api/inventory',{
  type:'create',id:itemId,sku:'MRP-'+itemId.slice(0,8),name:'Synthetic MRP SKU',
  unit:'un',minimum:'4',
 })),201);
 await payload(await stock(r(actor,'/api/inventory',{
  type:'move',id:randomUUID(),itemId,direction:'in',quantity:'5',
  reference:'Synthetic inbound stock',orderId:null,
 })),201);
 await pool.query(`INSERT INTO service_orders
 (id,owner_id,title,client,category,description,created_at,status,version)
 VALUES($1,$2,'MRP client order','Synthetic client','field','demand plan',now(),'authorized',1)`,[orderId,actor]);
 await pool.query(`INSERT INTO enterprise_tenants(id,slug,name,status,created_by,created_at)
  VALUES($1,$2,'MRP CI tenant','active',$3,now()::text)`,[tenant,'mrp-'+tenant.slice(0,10),actor]);
 await pool.query(`INSERT INTO svc_needs
  (id,tenant_id,channel,origin_ref,client_name,contact_name,service_description,
   location,requested_date,priority,status,order_id,created_by_actor_id)
  VALUES($1,$2,'phone','MRP-CI','Synthetic client','Synthetic operator',
    'Complete service work','Synthetic site','2099-01-01','normal','converted',$3,$4)`,
   [needId,tenant,orderId,actor]);
 await pool.query(`INSERT INTO svc_plan_revisions
  (id,tenant_id,need_id,revision,reason,lines,actor_id,correlation_id)
  VALUES($1,$2,$3,1,'Approved current test plan','[{"kind":"material"}]'::jsonb,$4,$5)`,
  [randomUUID(),tenant,needId,actor,randomUUID()]);
 await pool.query(`INSERT INTO svc_material_plan_bindings
  (id,tenant_id,need_id,plan_revision,resource_ref,unit,item_id,owner_id,
   planned_quantity_milli,actor_id,command_key,request_hash,correlation_id)
  VALUES($1,$2,$3,1,'MRP synthetic material','un',$4,$5,10000,$5,$6,$7,$8)`,
  [binding,tenant,needId,itemId,actor,randomUUID(),'ci-hash',randomUUID()]);
 const initial=await payload(await mrpGet(r(actor,'/api/mrp')),200);
 assert.equal(validateMrpSnapshot(initial),true,
  'the UI must consume a real PostgreSQL source with complete numeric stock and OS demand projections');
 const first=initial.currentProjection.find((x:any)=>x.materialId===itemId);
 assert.equal(first.openOsDemandMilli,10000,'latest versioned OS demand is counted');
 assert.equal(first.physicalMilli,5000);
 assert.equal(first.netReplenishmentMilli,9000,'OS 10 plus safety 4 minus available 5');
 const foreignView=await payload(await mrpGet(r(outsider,'/api/mrp')),200);
 assert.equal(validateMrpSnapshot(foreignView),true);
 assert.deepEqual(foreignView.currentProjection,[],'foreign owner cannot read business demand');
 assert.deepEqual(foreignView.recommendations,[],'foreign owner cannot inspect another actor MRP decision history');
 const planned=await payload(await mrpPost(r(actor,'/api/mrp',{horizonDays:30})),201);
 assert.equal(planned.shortages,1);
 const list=await payload(await mrpGet(r(actor,'/api/mrp')),200);
 const rec=list.recommendations.find((x:any)=>x.materialId===itemId);
 assert.equal(rec.netRequirement,9000);
 await payload(await mrpCommand(r(actor,'/api/mrp/commands',{
  command:'approve',recommendationId:rec.recommendationId,expectedVersion:1,
 })),200);
 await payload(await stock(r(actor,'/api/inventory',{
  type:'reserve',id:randomUUID(),itemId,sourceDocumentType:'service-order',
  sourceDocumentId:orderId,quantity:'3',reference:'Approved OS reservation',
 })),201);
 const reserved=await payload(await mrpGet(r(actor,'/api/mrp')),200);
 assert.equal(validateMrpSnapshot(reserved),true);
 const reservation=reserved.currentProjection.find((x:any)=>x.materialId===itemId);
 assert.equal(reservation.reservedMilli,3000);
 assert.equal(reservation.openOsDemandMilli,7000);
 assert.equal(reservation.netReplenishmentMilli,9000,'reserving stock cannot double count demand');

 await payload(await procure(r(actor,'/api/procurement',{
  type:'supplier',id:supplierId,legalName:'Synthetic supplier MRP',
  document:'MRP-'+supplierId,email:'',
 })),201);
 await payload(await procure(r(actor,'/api/procurement',{
  type:'order',id:poId,supplierId,reference:'CI-MRP-'+poId.slice(0,8),
  expectedOn:tomorrow,freight:'0',additionalCosts:'0',
  lines:[{id:poLineId,itemId,quantity:'4',unitPrice:'5',discount:'0',tax:'0'}],
 })),201);
 await payload(await poCommand(r(actor,'/api/procurement/'+poId+'/commands',{
  key:randomUUID(),version:1,command:'approve',
 }),{params:Promise.resolve({id:poId})}),200);
 const forecast=await payload(await mrpGet(r(actor,'/api/mrp')),200);
 const current=forecast.currentProjection.find((x:any)=>x.materialId===itemId);
 assert.equal(current.approvedPoForecastMilli,4000);
 assert.equal(current.netReplenishmentMilli,5000);
 const stale=await payload(await mrpCommand(r(actor,'/api/mrp/commands',{
  command:'convert',recommendationId:rec.recommendationId,expectedVersion:2,
  purchaseOrderId:randomUUID(),lineId:randomUUID(),supplierId,
  reference:'STALE-MRP-REF',expectedOn:tomorrow,unitPrice:'5',
 })),409);
 assert.equal(stale.code,'MRP_REPLAN_REQUIRED','obsolete PO approval fails closed');
 assert.equal((await mrpCommand(r(actor,'/api/mrp/commands',{
  command:'reject',recommendationId:rec.recommendationId,expectedVersion:2,
  reason:'short',
 }))).status,400,'approved revocation requires meaningful reason');
 assert.equal((await mrpCommand(r(outsider,'/api/mrp/commands',{
  command:'reject',recommendationId:rec.recommendationId,expectedVersion:2,
  reason:'Foreign actor must not revoke approvals',
 }))).status,404);
 const revoked=await payload(await mrpCommand(r(actor,'/api/mrp/commands',{
  command:'reject',recommendationId:rec.recommendationId,expectedVersion:2,
  reason:'Original requirement superseded by newly approved supplier purchase',
 })),200);
 assert.equal(revoked.approvalStatus,'rejected');
 const audit=await pool.query('SELECT from_status,to_status,reason FROM mrp_events WHERE recommendation_id=$1 AND command=\'reject\'',
  [rec.recommendationId]);
 assert.equal(audit.rows[0].from_status,'approved');
 assert.match(audit.rows[0].reason,/superseded/);
 const recalculated=await payload(await mrpPost(r(actor,'/api/mrp',{horizonDays:30})),201);
 assert.equal(recalculated.recommendations,1,'approved but stale planning can be safely superseded');
 const renewed=await payload(await mrpGet(r(actor,'/api/mrp')),200);
 assert.ok(renewed.recommendations.some((x:any)=>x.materialId===itemId&&
  x.approvalStatus==='draft'&&x.netRequirement===5000));
 
 await payload(await receive(r(actor,'/api/procurement/'+poId+'/receipts',{
  key:randomUUID(),version:2,reference:'CI-MRP-RECEIPT',
  lines:[{lineId:poLineId,accepted:'4',rejected:'0'}],
 }),{params:Promise.resolve({id:poId})}),201);
 const after=await payload(await mrpGet(r(actor,'/api/mrp')),200);
 assert.equal(validateMrpSnapshot(after),true,
  'MRP recommendations must remain parseable after receiving real PO stock movements');
 const physical=after.currentProjection.find((x:any)=>x.materialId===itemId);
 assert.equal(physical.approvedPoForecastMilli,0,'delivered PO is no longer forecast');
 assert.equal(physical.physicalMilli,9000,'physical stock increases only on actual receipt');
 const actualMovements=await pool.query('SELECT COALESCE(SUM(delta),0)::int AS amount FROM inventory_movements WHERE item_id=$1 AND owner_id=$2',[itemId,actor]);
 assert.equal(physical.physicalMilli,actualMovements.rows[0].amount,
  'frontend MRP physical inventory must reconcile exactly with persisted stock movements, not purchase forecast');
 assert.equal(physical.openOsDemandMilli,7000);
 assert.equal(physical.netReplenishmentMilli,5000);
 console.log('CISNE_MRP_OS_TO_PO_TO_STOCK_DISPOSABLE_PG_SUCCESS');
});
