#!/usr/bin/env node
/** Independent post-deploy evidence after fleet and financial close signed staging UAT.
 * Verify immutable synthetic references created in the immediately previous runs.
 * One connection enforces PostgreSQL read-only; HTTP only GET and signed login.
 */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';

const env=process.env,base='https://cisne-web-staging-staging.up.railway.app';
const runId='CISNE-HML-ENTERPRISE-POST-'+randomUUID().slice(0,8);
const ids={
  vehicle:'c2f23092-91cb-48ac-b6ff-0166a514dcea',
  equipment:'dba5517d-4050-436c-b70b-82eae9ff1287',
  transportation:'01ac739d-8253-4778-ba78-2d649ffc5bd0',
  rental:'a2ec46a8-e2f8-4f81-9d1a-8bdf05a9b654',
  reportVehicle:'5f4c2ca7-54d5-445d-adb8-d015c635e9fe',
  reportEquipment:'24f62590-0847-46f0-be27-43e8a47e66f4',
  bookingVehicle:'931f1205-4acb-410c-b6d4-329347c941b1',
  payable:'cd2303d1-b4b1-484e-bd59-1fb972b1abf7',
  payment:'712e86d3-ea0f-47b6-83e3-c91c2b07caa4',
  reversal:'a49a76b4-39d1-4339-82b6-4996d23f3cbe',
  period:'1cc4865b-1500-412c-aab2-4532650e2b52',
};
const cookies={},roles={ownerA:'OWNER_A',ownerB:'OWNER_B',employee:'EMPLOYEE'};
let pool,db,count=0,failed=false;
const step=(s,d)=>{count++;console.log('CISNE_HML_ENTERPRISE_POST_STEP '+JSON.stringify({runId,stage:s,status:'APROVADO',evidence:d}));};
const sql=async(q,v=[])=>(await db.query(q,v)).rows;
const get=async(role,path,expect=200)=>{
 const r=await fetch(base+path,{method:'GET',redirect:'manual',signal:AbortSignal.timeout(20000),headers:{Origin:base,Accept:'application/json',Cookie:cookies[role]}});
 const j=await r.json().catch(()=>({}));assert.equal(r.status,expect,path+': '+r.status+' '+String(j.code||''));return j;
};
const signin=async(role)=>{
 const k=roles[role],login=env['CISNE_HML_'+k+'_LOGIN'],pass=env['CISNE_HML_'+k+'_PASSPHRASE'];assert.ok(login&&pass,'HML persona not provided');
 const r=await fetch(base+'/api/auth/staging-login',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(20000),headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({login,passphrase:pass})});
 assert.equal(r.status,200);const cookie=(r.headers.get('set-cookie')||'').split(';')[0];assert.match(cookie,/^__Host-cisne_staging=[A-Za-z0-9_.-]+$/);cookies[role]=cookie;assert.equal((await get(role,'/api/auth/staging-login')).authenticated,true);
};
try{
 if(env.RAILWAY_ENVIRONMENT_NAME!=='staging'||env.RAILWAY_ENVIRONMENT_ID!=='c241a855-68b7-4d75-a722-b6a42c8581e9'||
 env.CISNE_STAGING_AUTH_MODE!=='individual'||env.CISNE_HML_JOB_CONFIRM!=='STAGING_ONLY_SIGNED_UAT'||
 env.CISNE_HML_JOB_WRITE!=='VERIFY_ONLY'||env.CISNE_HML_FLEET_WRITE!=='DISABLED'||
 env.CISNE_HML_FINANCE_WRITE!=='DISABLED'||env.CISNE_HML_PROCUREMENT_WRITE!=='DISABLED'||
 env.CISNE_HML_INVENTORY_WRITE!=='DISABLED'||env.CISNE_HML_EXPECT_SHA!=='9b639e5a180cfaa7fa0a89ad9ed9bd81115e5615')
 throw Error('NO_GO:READ_ONLY_POST_DEPLOY_PROOF_NOT_SECURE');
 pool=new Pool({connectionString:env.DATABASE_URL,max:1,connectionTimeoutMillis:10000});db=await pool.connect();
 await db.query('SET default_transaction_read_only = on');
 assert.equal((await sql('SELECT current_setting($1) AS v',['default_transaction_read_only']))[0].v,'on');
 for(const role of Object.keys(roles))await signin(role);
 const owner=env.CISNE_HML_OWNER_A_ACTOR_ID;
 step('THREE_IDENTITIES_AND_SQL_READ_ONLY','3 signed actors and one forced read-only PostgreSQL connection');
 const orders=await sql('SELECT id,category,status,version FROM service_orders WHERE owner_id=$1 AND id=ANY($2::text[])',[owner,[ids.transportation,ids.rental]]);
 assert.equal(orders.length,2);assert.ok(orders.every(x=>x.status==='completed'&&Number(x.version)===4));
 assert.equal(orders.find(x=>x.id===ids.transportation).category,'Transporte');
 assert.equal(orders.find(x=>x.id===ids.rental).category,'Locação');
 const assets=await sql('SELECT id,kind,status,row_version FROM assets WHERE owner_id=$1 AND id=ANY($2::text[])',[owner,[ids.vehicle,ids.equipment]]);
 assert.equal(assets.length,2);
 assert.equal(assets.find(x=>x.id===ids.vehicle).status,'maintenance');
 assert.equal(assets.find(x=>x.id===ids.equipment).status,'active');
 step('FLEET_AND_OS_PERSISTED','2 completed operational OS, vehicle maintenance and equipment active');
 const allocation=await sql('SELECT id,resource_id,order_id,status,row_version FROM resource_allocations WHERE owner_id=$1 AND resource_id=ANY($2::text[])',[owner,[ids.vehicle,ids.equipment]]);
 assert.equal(allocation.length,2);assert.ok(allocation.every(x=>x.status==='released'&&Number(x.row_version)===2));
 const releaseEvents=await sql("SELECT allocation_id,COUNT(*)::int AS n FROM resource_allocation_events WHERE owner_id=$1 AND command='release' AND allocation_id=ANY($2::text[]) GROUP BY allocation_id",[owner,allocation.map(x=>x.id)]);
 assert.equal(releaseEvents.length,2);assert.ok(releaseEvents.every(x=>x.n===1));
 const active=(await get('ownerA','/api/resources/allocations?from=2027-07-14&to=2027-07-16&resourceType=asset&status=active')).items;
 assert.ok(!active.some(x=>[ids.vehicle,ids.equipment].includes(x.resourceId)));
 const foreign=(await get('ownerB','/api/resources/allocations?from=2027-07-14&to=2027-07-16&resourceType=asset&status=all')).items;
 assert.ok(!foreign.some(x=>[ids.vehicle,ids.equipment].includes(x.resourceId)));
 step('ALLOCATIONS_RELEASED','two released bookings with exactly one release event each; no foreign visibility');
 const reports=await sql('SELECT id,order_id,kind,resource_kind,quantity FROM execution_entries WHERE id=ANY($1::text[])',[[ids.reportVehicle,ids.reportEquipment]]);
 assert.equal(reports.length,2);assert.ok(reports.every(x=>x.kind==='report'&&Number(x.quantity)===2000000));
 assert.equal(reports.find(x=>x.id===ids.reportVehicle).resource_kind,'vehicle');
 assert.equal(reports.find(x=>x.id===ids.reportEquipment).resource_kind,'equipment');
 step('EXECUTION_FACTS','two durable reports 2.000000 hour units each, matched to OS');
 const measure=await sql('SELECT id,order_id,execution_entry_id,amount,status FROM measurements WHERE order_id=$1 AND execution_entry_id=$2',[ids.rental,ids.reportEquipment]);
 assert.equal(measure.length,1);assert.equal(Number(measure[0].amount),500000);assert.equal(measure[0].status,'billed','measurement transitions approved -> billed once invoiced');
 const invoices=await sql('SELECT i.id,i.amount,r.id AS receivable_id FROM invoices i JOIN receivables r ON r.invoice_id=i.id WHERE i.order_id=$1',[ids.rental]);
 assert.equal(invoices.length,1);assert.equal(Number(invoices[0].amount),500000);assert.ok(invoices[0].receivable_id);
 step('RENTAL_BILLING_FACTS','rental equipment report -> approved R$50 measurement -> one invoice and receivable');
 const payable=await sql("SELECT p.amount,p.actor_id,x.id,x.kind,x.amount AS event_amount,x.reverses_id FROM payables p JOIN payable_payments x ON x.payable_id=p.id WHERE p.id=$1",[ids.payable]);
 assert.equal(payable.length,2);assert.ok(payable.every(x=>x.actor_id===owner&&Number(x.amount)===90000&&Number(x.event_amount)===90000));
 assert.equal(payable.find(x=>x.kind==='payment').id,ids.payment);
 assert.equal(payable.find(x=>x.kind==='reversal').reverses_id,ids.payment);
 const ar=(await get('ownerA','/api/payables/'+ids.payable)).projection;
 assert.equal(ar.facts?.outstandingScaled,'90000');
 step('FINANCIAL_SOURCE_REVERSAL','original R$9 payment retained, single reversal and outstanding restored');
 const close=await sql("SELECT id,period_start,period_end,status,actor_id FROM finance_period_closes WHERE id=$1",[ids.period]);
 assert.equal(close.length,1);assert.equal(close[0].actor_id,owner);assert.equal(close[0].status,'closed');assert.equal(close[0].period_start,'2096-08-17');assert.equal(close[0].period_end,'2096-08-17');
 const audit=await sql("SELECT COUNT(*)::int AS n FROM finance_audit_events WHERE entity_id=$1 AND action='period_closed'",[ids.period]);
 assert.equal(audit[0].n,1);
 step('CLOSE_PERSISTED_AUDIT','one 2096-08-17 close and one audit record');
 const integrity=await get('ownerA','/api/enterprise/transaction-integrity');
 assert.equal(integrity.summary?.criticalRecords,0);
 assert.equal(integrity.findings?.length,16);
 step('ALL_SIXTEEN_INTEGRITY_RULES','16 rules, zero critical on updated staging SHA');
 console.log('CISNE_HML_ENTERPRISE_POST_VERDICT '+JSON.stringify({runId,sha:env.CISNE_HML_EXPECT_SHA,result:'APROVADO',checks:count,sourceRuns:['CISNE-HML-FLEET-defb7e42','CISNE-HML-FINREV-b17fc78a']}));
}catch(e){
 failed=true;console.log('CISNE_HML_ENTERPRISE_POST_FAIL '+JSON.stringify({runId,error:String(e?.message||e).slice(0,250)}));
 console.log('CISNE_HML_ENTERPRISE_POST_VERDICT '+JSON.stringify({runId,sha:env.CISNE_HML_EXPECT_SHA||'',result:'REPROVADO',checks:count}));
}finally{
 if(db){await db.query('RESET default_transaction_read_only').catch(()=>{});db.release();}
 if(pool)await pool.end().catch(()=>{});
 if(failed)process.exitCode=1;
}
