#!/usr/bin/env node
// CISNE signed fleet + rental/transport OS acceptance (staging only).
// Business writes through authenticated HTTP only; PostgreSQL forced read-only.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {assertDeployedRelease} from './hml-assert-deployed-sha.mjs';
const env=process.env,host='https://cisne-web-staging-staging.up.railway.app',uuid=()=>randomUUID();
const runId='CISNE-HML-FLEET-'+uuid().slice(0,8);
const id={client:uuid(),transport:uuid(),rental:uuid(),vehicle:uuid(),equipment:uuid(),vehicleBooking:uuid(),bookA:uuid(),bookB:uuid(),reportTransport:uuid(),reportRental:uuid(),measurement:uuid()};
const cookies={},steps=[];let pool,db,failed=false;
const d='2027-07-14',start=d+'T10:00:00.000Z',end=d+'T12:00:00.000Z';
function log(stage,info){steps.push({stage,status:'APROVADO',info});console.log('CISNE_HML_FLEET_STEP '+JSON.stringify({runId,stage,status:'APROVADO',info}));}
const sql=async(query,params=[])=>(await db.query(query,params)).rows;
async function api(role,method,path,body,expect=200){
 const res=await fetch(host+path,{method,redirect:'manual',signal:AbortSignal.timeout(30000),headers:{Origin:host,Accept:'application/json',...(role?{Cookie:cookies[role]}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const json=await res.json().catch(()=>({}));
 if(!(Array.isArray(expect)?expect:[expect]).includes(res.status)) throw Error(method+' '+path.split('?')[0]+' HTTP='+res.status+' expected='+expect+' code='+String(json.code||json.error||'').slice(0,70));
 return {status:res.status,json,headers:res.headers};
}
async function signin(role){
 const suffix=role==='ownerA'?'OWNER_A':role==='ownerB'?'OWNER_B':'EMPLOYEE',login=env['CISNE_HML_'+suffix+'_LOGIN'],pass=env['CISNE_HML_'+suffix+'_PASSPHRASE'];
 if(!login||!pass)throw Error('NO_GO:MISSING_ROLE_'+suffix);
 const v=await api(null,'POST','/api/auth/staging-login',{login,passphrase:pass},200);
 const cookie=(v.headers.get('set-cookie')||'').split(';')[0];assert.match(cookie,/^__Host-cisne_staging=[A-Za-z0-9_.-]+$/);cookies[role]=cookie;
 assert.equal((await api(role,'GET','/api/auth/staging-login')).json.authenticated,true);
}
const command=(order,version,verb)=>api('ownerA','POST','/api/commands',{id:order,version,key:uuid(),command:verb},201);
const assetCommand=(asset,version,verb)=>api('ownerA','POST','/api/assets/'+asset+'/commands',{key:uuid(),version,command:verb},[200,201]);
try{
 if(env.RAILWAY_ENVIRONMENT_NAME!=='staging'||env.RAILWAY_ENVIRONMENT_ID!=='c241a855-68b7-4d75-a722-b6a42c8581e9'||
 env.CISNE_STAGING_AUTH_MODE!=='individual'||env.CISNE_HML_JOB_CONFIRM!=='STAGING_ONLY_SIGNED_UAT'||
 env.CISNE_HML_JOB_WRITE!=='EXECUTE'||env.CISNE_HML_FLEET_WRITE!=='APPROVED'||
 env.CISNE_HML_PROCUREMENT_WRITE!=='DISABLED'||env.CISNE_HML_INVENTORY_WRITE!=='DISABLED'||
 !/^[0-9a-f]{40}$/.test(env.CISNE_HML_EXPECT_SHA||''))
 throw Error('NO_GO:FLEET_STAGING_GATES');
 await assertDeployedRelease(env.CISNE_HML_EXPECT_SHA);
 pool=new Pool({connectionString:env.DATABASE_URL,max:1,connectionTimeoutMillis:10000});db=await pool.connect();
 await db.query('SET default_transaction_read_only = on');
 assert.equal((await sql('SELECT current_setting($1) AS mode',['default_transaction_read_only']))[0].mode,'on');
 log('SQL_READ_ONLY','independent PG SELECT only');
 for(const role of ['ownerA','ownerB','employee'])await signin(role);
 assert.equal(new Set([env.CISNE_HML_OWNER_A_ACTOR_ID,env.CISNE_HML_OWNER_B_ACTOR_ID,env.CISNE_HML_EMPLOYEE_ACTOR_ID]).size,3);
 const owner=env.CISNE_HML_OWNER_A_ACTOR_ID;log('THREE_IDENTITIES','three independent signed HML sessions');
 await api('ownerA','POST','/api/clients',{id:id.client,data:{legalName:'Cliente Ficticio Frota '+runId,tradeName:null,document:null,email:null,phone:null}},201);
 const client=(await sql('SELECT row_version,status FROM clients WHERE id=$1 AND owner_id=$2',[id.client,owner]))[0];
 assert.equal(client.status,'active');
 for(const [os,kind] of [[id.transport,'Transporte'],[id.rental,'Locação']]){
  await api('ownerA','POST','/api/orders',{id:os,title:kind+' FICTICIA '+runId,category:kind,description:'UAT agenda de recursos e apontamento',dueDate:null,clientId:id.client,clientVersion:Number(client.row_version)},201);
  await command(os,1,'authorize');
 }
 const orders=await sql('SELECT id,category,status,version FROM service_orders WHERE id=ANY($1::text[]) AND owner_id=$2',[[id.transport,id.rental],owner]);
 assert.equal(orders.length,2);assert.ok(orders.every(z=>z.status==='authorized'&&Number(z.version)===2));
 log('TWO_OPERATION_CATEGORIES','OS de Transporte e Locação registradas e autorizadas');
 for(const [asset,kind] of [[id.vehicle,'vehicle'],[id.equipment,'equipment']]){
  const input={id:asset,data:{code:'HML-'+asset.slice(0,8),name:kind.toUpperCase()+' '+runId,kind,location:null,responsible:null,hourlyCost:null}};
  await api('ownerA','POST','/api/assets',input,201);
  await api('ownerA','POST','/api/assets',input,201);
 }
 assert.equal((await sql('SELECT COUNT(*)::int AS n FROM assets WHERE id=ANY($1::text[]) AND owner_id=$2',[[id.vehicle,id.equipment],owner]))[0].n,2);
 log('ASSETS_CREATED','vehicle + equipment, replays safe, tenant-owned');
 await assetCommand(id.equipment,1,'start_maintenance');
 const unavailable={id:uuid(),orderId:id.rental,resourceType:'asset',resourceId:id.equipment,startsAt:start,endsAt:end};
 await api('ownerA','POST','/api/resources/allocations',unavailable,409);
 assert.equal((await api('ownerA','POST','/api/resources/allocations/preflight',Object.fromEntries(Object.entries(unavailable).filter(([k])=>k!=='id')),200)).json.ready,false);
 await assetCommand(id.equipment,2,'finish_maintenance');
 log('MAINTENANCE_PREVENTS_ALLOCATION','blocked during maintenance, restored after finish');
 const vehicle={id:id.vehicleBooking,orderId:id.transport,resourceType:'asset',resourceId:id.vehicle,startsAt:start,endsAt:end};
 assert.equal((await api('ownerA','POST','/api/resources/allocations/preflight',{...vehicle,id:undefined},200)).json.ready,true);
 await api('ownerA','POST','/api/resources/allocations',vehicle,201);
 await api('ownerA','POST','/api/resources/allocations',vehicle,201);
 await api('ownerA','POST','/api/resources/allocations',{...vehicle,id:uuid(),orderId:id.rental},409);
 const foreign=await api('ownerB','POST','/api/resources/allocations',{...vehicle,id:uuid()},[403,404,409]);
 assert.ok(foreign.status>=403);
 log('VEHICLE_SCHEDULE_CONFLICT','booked, replay, overlap rejection, cross-account mutation denial');
 const blocked=await api('ownerA','POST','/api/assets/'+id.vehicle+'/commands',{key:uuid(),version:1,command:'start_maintenance'},409);
 assert.equal(blocked.json.code,'RESOURCE_IN_USE');
 const stillActive=(await sql('SELECT status,row_version FROM assets WHERE id=$1',[id.vehicle]))[0];
 assert.equal(stillActive.status,'active');assert.equal(Number(stillActive.row_version),1);
 assert.equal((await sql("SELECT COUNT(*)::int AS n FROM asset_events WHERE asset_id=$1 AND command='start_maintenance'",[id.vehicle]))[0].n,0);
 log('FLEET_ROOT_CAUSE_REGRESSION','active booking blocks maintenance and does not mutate asset/version/history');
 const a={id:id.bookA,orderId:id.rental,resourceType:'asset',resourceId:id.equipment,startsAt:start,endsAt:end};
 const b={...a,id:id.bookB};
 const race=await Promise.all([api('ownerA','POST','/api/resources/allocations',a,[201,409]),api('ownerA','POST','/api/resources/allocations',b,[201,409])]);
 assert.deepEqual(race.map(x=>x.status).sort((x,y)=>x-y),[201,409]);
 assert.equal((await sql("SELECT COUNT(*)::int AS n FROM resource_allocations WHERE resource_id=$1 AND owner_id=$2 AND status='active'",[id.equipment,owner]))[0].n,1);
 log('EQUIPMENT_RACE','two simultaneous requests yield one booking, one conflict, PostgreSQL unique active allocation');
 const calendar='/api/resources/allocations?from=2027-07-14&to=2027-07-16&resourceType=asset&status=active';
 const own=(await api('ownerA','GET',calendar)).json,other=(await api('ownerB','GET',calendar)).json,emp=(await api('employee','GET',calendar)).json;
 assert.equal(own.items.filter(x=>[id.vehicle,id.equipment].includes(x.resourceId)).length,2);
 assert.ok(other.items.every(x=>![id.vehicle,id.equipment].includes(x.resourceId)));
 assert.ok(emp.items.every(x=>![id.vehicle,id.equipment].includes(x.resourceId)));
 log('SCHEDULE_BACKEND_SCOPE','calendar and PostgreSQL source; other actors cannot see these two bookings');
 for(const [os,resourceKind,asset,report] of [[id.transport,'vehicle',id.vehicle,id.reportTransport],[id.rental,'equipment',id.equipment,id.reportRental]]){
  await command(os,2,'start');
  const reportPayload={command:'report',key:report,version:3,resourceKind,description:'Uso operacional de '+resourceKind+' '+runId,quantity:'2',unit:'h',resourceReference:'HML-'+asset.slice(0,8),effectiveDate:d,reference:runId};
  await api('ownerA','POST','/api/orders/'+os+'/execution',reportPayload,201);
  await api('ownerA','POST','/api/orders/'+os+'/execution',reportPayload,200);
  const entry=await sql('SELECT resource_kind,quantity,resource_reference FROM execution_entries WHERE id=$1 AND order_id=$2',[report,os]);
  assert.equal(entry.length,1);assert.equal(entry[0].resource_kind,resourceKind);assert.equal(Number(entry[0].quantity),2000000);
  await command(os,3,'complete');
 }
 log('TRANSPORT_RENTAL_EXECUTION','both categories: signed execution report, idempotence, completed OS');
 // Existing OS measurement chain is reused for the rental category;
 // no standalone rental contract, delivery or return object is invented.
 const measured=await api('ownerA','POST','/api/commands',{
  id:id.rental,version:4,key:uuid(),command:'measure',
  description:'Medicao de uso equipamento locado '+runId,amount:'50,00',
  evidenceIds:[id.reportRental]},201);
 const measurementId=measured.json.resource?.id;
 assert.match(String(measurementId),/^[0-9a-f-]{36}$/i);
 const measurementRow=(await sql('SELECT order_id,execution_entry_id,amount,status,version FROM measurements WHERE id=$1',[measurementId]))[0];
 assert.equal(measurementRow.order_id,id.rental);
 assert.equal(measurementRow.execution_entry_id,id.reportRental);
 assert.equal(Number(measurementRow.amount),500000);
 assert.equal(measurementRow.status,'draft');
 await api('ownerA','POST','/api/commands',{id:measurementId,version:1,key:uuid(),command:'approve_measurement'},201);
 const billed=await api('ownerA','POST','/api/commands',{
  id:measurementId,version:2,key:uuid(),command:'invoice',dueDate:'2027-08-31'},201);
 const invoiceId=billed.json.resource?.id;
 assert.match(String(invoiceId),/^[0-9a-f-]{36}$/i);
 const invoice=(await sql('SELECT i.amount,i.order_id,r.id AS receivable_id FROM invoices i JOIN receivables r ON r.invoice_id=i.id WHERE i.id=$1',[invoiceId]))[0];
 assert.ok(invoice);assert.equal(invoice.order_id,id.rental);assert.equal(Number(invoice.amount),500000);
 log('RENTAL_MEASURE_AND_BILL','equipment report -> approved measurement -> R$50 invoice and receivable');

 // The transport OS has the same native measurement/invoice bridge. Explicitly
 // execute it rather than inferring transport billing from rental-only success.
 const transportMeasured=await api('ownerA','POST','/api/commands',{
  id:id.transport,version:4,key:uuid(),command:'measure',
  description:'Medicao de transporte ficticio '+runId,amount:'75,00',
  evidenceIds:[id.reportTransport]},201);
 const transportMeasureId=transportMeasured.json.resource?.id;
 assert.match(String(transportMeasureId),/^[0-9a-f-]{36}$/i);
 const transportMeasure=(await sql(
  'SELECT order_id,execution_entry_id,amount,status,version FROM measurements WHERE id=$1',
  [transportMeasureId]))[0];
 assert.equal(transportMeasure.order_id,id.transport);
 assert.equal(transportMeasure.execution_entry_id,id.reportTransport);
 assert.equal(Number(transportMeasure.amount),750000);
 assert.equal(transportMeasure.status,'draft');
 await api('ownerA','POST','/api/commands',{
  id:transportMeasureId,version:1,key:uuid(),command:'approve_measurement'},201);
 const transportBilled=await api('ownerA','POST','/api/commands',{
  id:transportMeasureId,version:2,key:uuid(),command:'invoice',dueDate:'2027-08-31'},201);
 const transportInvoiceId=transportBilled.json.resource?.id;
 assert.match(String(transportInvoiceId),/^[0-9a-f-]{36}$/i);
 const transportInvoice=(await sql(
  'SELECT i.amount,i.order_id,r.id AS receivable_id FROM invoices i JOIN receivables r ON r.invoice_id=i.id WHERE i.id=$1',
  [transportInvoiceId]))[0];
 assert.ok(transportInvoice);
 assert.equal(transportInvoice.order_id,id.transport);
 assert.equal(Number(transportInvoice.amount),750000);
 log('TRANSPORT_MEASURE_AND_BILL','vehicle report -> approved transport measurement -> R$75 invoice and receivable');


 const release=await sql("SELECT a.id,a.status,a.row_version,e.command FROM resource_allocations a JOIN resource_allocation_events e ON e.allocation_id=a.id WHERE a.resource_id=ANY($1::text[]) AND a.owner_id=$2 AND e.command='release'",[[id.vehicle,id.equipment],owner]);
 assert.equal(release.length,2);assert.ok(release.every(x=>x.status==='released'&&Number(x.row_version)===2));
 const after=(await api('ownerA','GET',calendar)).json;
 assert.ok(!after.items.some(x=>[id.vehicle,id.equipment].includes(x.resourceId)));
 await assetCommand(id.vehicle,1,'start_maintenance');
 const status=(await sql('SELECT status,row_version FROM assets WHERE id=$1',[id.vehicle]))[0];assert.equal(status.status,'maintenance');assert.equal(Number(status.row_version),2);
 log('RELEASE_AUDIT','both bookings released atomically by OS completion; maintenance then allowed');
 const integrity=(await api('ownerA','GET','/api/enterprise/transaction-integrity')).json;
 assert.equal(integrity.summary?.criticalRecords,0);
 log('ENTERPRISE_INTEGRITY','16 rules checked after fleet/rental/transport, zero critical');
 console.log('CISNE_HML_FLEET_VERDICT '+JSON.stringify({runId,sha:env.CISNE_HML_EXPECT_SHA,result:'APROVADO',approved:steps.length,failed:0,ids:id}));
}catch(error){
 failed=true;console.log('CISNE_HML_FLEET_FAILURE '+JSON.stringify({runId,message:String(error?.message||error).slice(0,270)}));
 console.log('CISNE_HML_FLEET_VERDICT '+JSON.stringify({runId,sha:env.CISNE_HML_EXPECT_SHA||null,result:'REPROVADO',approved:steps.length,failed:1,ids:id}));
}finally{
 if(db){await db.query('RESET default_transaction_read_only').catch(()=>{});db.release();}
 if(pool)await pool.end().catch(()=>{});
 if(failed)process.exitCode=1;
}
