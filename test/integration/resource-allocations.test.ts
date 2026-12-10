import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {POST as allocate} from '../../app/api/resources/allocations/route';
import {GET as listAllocations} from '../../app/api/resources/allocations/route';
import {POST as preflight} from '../../app/api/resources/allocations/preflight/route';
import {POST as releaseAllocation} from '../../app/api/resources/allocations/[id]/commands/route';
import {POST as orderCommand} from '../../app/api/commands/route';
import {POST as commandAsset} from '../../app/api/assets/[id]/commands/route';

import {setTestIdentity} from '../../lib/api/test-identity.mjs';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw new Error('RESOURCE_ALLOCATION_INTEGRATION_NO_GO: NODE_ENV=test and DATABASE_URL are required; test was not executed.');
const databaseUrl=new URL(process.env.DATABASE_URL);
if(!['127.0.0.1','localhost','::1'].includes(databaseUrl.hostname)&&process.env.CISNE_ALLOW_NON_LOOPBACK_INTEGRATION!=='true')
 throw new Error('RESOURCE_ALLOCATION_INTEGRATION_NO_GO: DATABASE_URL must target loopback PostgreSQL unless CISNE_ALLOW_NON_LOOPBACK_INTEGRATION=true.');
const pool=new Pool({connectionString:databaseUrl.toString()});
const actor=randomUUID(),other=randomUUID(),order=randomUUID(),cancelledOrder=randomUUID(),professional=randomUUID(),professional2=randomUUID(),asset=randomUUID(),asset2=randomUUID();
const req=(body:unknown,owner:string)=>setTestIdentity(new Request('http://localhost/api/resources/allocations',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),owner);
test('resource allocation is tenant-scoped, idempotent, conflict-safe and blocks maintenance assets',async()=>{
 if(!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required for PostgreSQL resource allocation integration.');
 const now='2026-11-20T10:00:00.000Z',later='2026-11-20T11:00:00.000Z';
 await pool.query("INSERT INTO service_orders(id,owner_id,title,client,category,description,status,created_at) VALUES($1,$2,'UAT OS','UAT','Serviços','UAT','authorized',$3)",[order,actor,now]);
 await pool.query("INSERT INTO professionals(id,owner_id,name,registration,specialty,department,status,created_at,updated_at) VALUES($1,$2,'UAT','UAT-ALLOC','Field','Ops','active',$3,$3)",[professional,actor,now]);
 await pool.query("INSERT INTO professionals(id,owner_id,name,registration,specialty,department,status,created_at,updated_at) VALUES($1,$2,'UAT 2','UAT-ALLOC-2','Field','Ops','active',$3,$3)",[professional2,actor,now]);
 await pool.query("INSERT INTO assets(id,owner_id,code,name,kind,status,created_at,updated_at) VALUES($1,$2,'UAT-ASSET','UAT asset','equipment','maintenance',$3,$3)",[asset,actor,now]);
 await pool.query("INSERT INTO assets(id,owner_id,code,name,kind,status,created_at,updated_at) VALUES($1,$2,'UAT-ASSET-2','UAT asset 2','equipment','active',$3,$3)",[asset2,actor,now]);
 const payload={id:randomUUID(),orderId:order,resourceType:'professional',resourceId:professional,startsAt:now,endsAt:later};
 const {id:_previewId,...plan}=payload;
 const free=await preflight(req(plan,actor));
 assert.equal(free.status,200);
 assert.equal((await free.json() as {ready:boolean}).ready,true);
 assert.equal((await preflight(req(plan,other))).status,404,'no cross-owner schedule visibility');
 assert.equal((await allocate(req(payload,actor))).status,201);
 const overlap=await preflight(req(plan,actor));
 assert.equal(overlap.status,200);
 const occupied=await overlap.json() as {ready:boolean;findings:Array<{code:string;ok:boolean}>;conflicts:unknown[]};
 assert.equal(occupied.ready,false);
 assert.ok(occupied.findings.some(x=>x.code==='NO_OVERLAPPING_ASSIGNMENT'&&!x.ok));
 assert.equal(occupied.conflicts.length,1);
 const maintenance=await preflight(req({...plan,resourceType:'asset',resourceId:asset},actor));
 assert.equal(maintenance.status,200);
 assert.equal((await maintenance.json() as {ready:boolean}).ready,false);
 assert.equal((await allocate(req(payload,other))).status,409);
 assert.equal((await allocate(req(payload,actor))).status,201);
 assert.equal((await allocate(req({...payload,id:randomUUID()} as typeof payload,actor))).status,409);
 assert.equal((await allocate(req({id:randomUUID(),orderId:order,resourceType:'asset',resourceId:asset,startsAt:now,endsAt:later},actor))).status,409);
 const professionalRace=await Promise.all([professional2,professional2].map(resourceId=>allocate(req({id:randomUUID(),orderId:order,resourceType:'professional',resourceId,startsAt:now,endsAt:later},actor))));
 assert.deepEqual(professionalRace.map(response=>response.status).sort((a,b)=>a-b),[201,409]);
 const assetRace=await Promise.all([asset2,asset2].map(resourceId=>allocate(req({id:randomUUID(),orderId:order,resourceType:'asset',resourceId,startsAt:now,endsAt:later},actor))));
 assert.deepEqual(assetRace.map(response=>response.status).sort((a,b)=>a-b),[201,409]);
 // An allocated vehicle/equipment must not become unavailable while booked.
 const maintenanceKey=randomUUID();
 const maintenanceAttempt=await commandAsset(
  setTestIdentity(new Request('http://localhost/api/assets/'+asset2+'/commands',{
   method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({key:maintenanceKey,version:1,command:'start_maintenance'}),
  }),actor),{params:Promise.resolve({id:asset2})});
 assert.equal(maintenanceAttempt.status,409,'scheduled asset cannot enter maintenance while allocation is active');
 const blockedMaintenance=await maintenanceAttempt.json() as {code?:string};
 assert.equal(blockedMaintenance.code,'RESOURCE_IN_USE');
 const stateAfterBlock=await pool.query('SELECT status,row_version FROM assets WHERE id=$1',[asset2]);
 assert.equal(stateAfterBlock.rows[0].status,'active');
 assert.equal(Number(stateAfterBlock.rows[0].row_version),1);
 assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM asset_events WHERE asset_id=$1 AND command='start_maintenance'",[asset2])).rows[0].n,0);


 // Reclassifying a booked asset must not corrupt existing allocation semantics.
 const reclassifyKey=randomUUID();
 const bookedKindChange=await commandAsset(
  setTestIdentity(new Request('http://localhost/api/assets/'+asset2+'/commands',{
   method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({key:reclassifyKey,version:1,command:'revise',
    data:{code:'UAT-ASSET-2',name:'UAT asset 2',kind:'vehicle',location:null,responsible:null,hourlyCost:null}}),
  }),actor),{params:Promise.resolve({id:asset2})});
 assert.equal(bookedKindChange.status,409,'booked asset cannot change kind before release');
 assert.equal((await bookedKindChange.json() as {code:string}).code,'RESOURCE_IN_USE');
 const kindAfterBlocked=await pool.query('SELECT kind,row_version FROM assets WHERE id=$1',[asset2]);
 assert.equal(kindAfterBlocked.rows[0].kind,'equipment');
 assert.equal(Number(kindAfterBlocked.rows[0].row_version),1);
 assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM asset_events WHERE id=$1',[reclassifyKey])).rows[0].n,0);
 // Free assets can still be revised using the same audited command and version.
 const freeKindChange=await commandAsset(
  setTestIdentity(new Request('http://localhost/api/assets/'+asset+'/commands',{
   method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({key:randomUUID(),version:1,command:'revise',
    data:{code:'UAT-ASSET',name:'UAT asset',kind:'vehicle',location:null,responsible:null,hourlyCost:null}}),
  }),actor),{params:Promise.resolve({id:asset})});
 assert.equal(freeKindChange.status,200,'unbooked asset reclassification remains authorized');
 const kindAfterFree=await pool.query('SELECT kind,row_version FROM assets WHERE id=$1',[asset]);
 assert.equal(kindAfterFree.rows[0].kind,'vehicle');
 assert.equal(Number(kindAfterFree.rows[0].row_version),2);

 const calendar=(who:string,query:string)=>
  setTestIdentity(new Request('http://localhost/api/resources/allocations?'+query),who);
 const week='from=2026-11-20&to=2026-11-27&resourceType=all&status=active';
 const ownerView=await listAllocations(calendar(actor,week));
 assert.equal(ownerView.status,200);
 const bookingRows=await ownerView.json() as {
  items:Array<{id:string;orderId:string;resourceId:string;rowVersion:number}>;
  limited:boolean;source:string;
 };
 assert.equal(bookingRows.source,'postgres_owner_scoped_allocations');
 assert.equal(bookingRows.limited,false);
 assert.equal(bookingRows.items.length,3);
 assert.ok(bookingRows.items.some(item=>item.id===payload.id&&item.orderId===order));
 const outside=await listAllocations(calendar(other,week));
 assert.equal(outside.status,200);
 assert.deepEqual((await outside.json() as {items:unknown[]}).items,[]);
 const outsideBook=await releaseAllocation(
  setTestIdentity(new Request('http://localhost/api/resources/allocations/'+payload.id+'/commands',{
   method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({key:randomUUID(),version:1,command:'release'}),
  }),other),{params:Promise.resolve({id:payload.id})});
 assert.equal(outsideBook.status,404);
 await pool.query("UPDATE service_orders SET status='executing' WHERE id=$1 AND owner_id=$2",[order,actor]);
 const completeCommand={id:order,version:1,key:randomUUID(),command:'complete'};
 const completed=await orderCommand(setTestIdentity(new Request('http://localhost/api/commands',{
  method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify(completeCommand),
 }),actor));
 assert.equal(completed.status,201,JSON.stringify(await completed.clone().json()));
 const replay=await orderCommand(setTestIdentity(new Request('http://localhost/api/commands',{
  method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(completeCommand),
 }),actor));
 assert.equal(replay.status,200,'replaying order completion does not fail or create duplicate releases');
 const saved=await pool.query("SELECT a.status,a.row_version,e.command,e.version,e.result->'source' AS source FROM resource_allocations a JOIN resource_allocation_events e ON e.allocation_id=a.id WHERE a.order_id=$1 AND e.command='release' ORDER BY a.id",[order]);
 assert.equal(saved.rows.length,3);
 for(const row of saved.rows){
  assert.equal(row.status,'released','closing the OS frees each active resource without a second command');
  assert.equal(Number(row.row_version),2);
  assert.equal(row.command,'release');
  assert.equal(Number(row.version),2);
  assert.deepEqual(row.source,{type:'serviceOrder',id:order,command:'complete'});
 }
 const released=await listAllocations(calendar(actor,week));
 assert.equal((await released.json() as {items:unknown[]}).items.length,0);
 // Once the OS has released its reservation, maintenance becomes lawful.
 const afterReleaseMaintenance=await commandAsset(
  setTestIdentity(new Request('http://localhost/api/assets/'+asset2+'/commands',{
   method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({key:randomUUID(),version:1,command:'start_maintenance'}),
  }),actor),{params:Promise.resolve({id:asset2})});
 assert.equal(afterReleaseMaintenance.status,200,'asset may enter maintenance after audited booking release');
 const afterReleaseAsset=await pool.query('SELECT status,row_version FROM assets WHERE id=$1',[asset2]);
 assert.equal(afterReleaseAsset.rows[0].status,'maintenance');
 assert.equal(Number(afterReleaseAsset.rows[0].row_version),2);
 // Direct API callers cannot skip the explicit maintenance completion event.
 const bypass=await commandAsset(
  setTestIdentity(new Request('http://localhost/api/assets/'+asset2+'/commands',{
   method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({key:randomUUID(),version:2,command:'activate'}),
  }),actor),{params:Promise.resolve({id:asset2})});
 assert.equal(bypass.status,409,'activate cannot bypass finish_maintenance');
 assert.equal((await bypass.json() as {code:string}).code,'INVALID_STATE');
 assert.equal((await pool.query('SELECT status FROM assets WHERE id=$1',[asset2])).rows[0].status,'maintenance');
 const finish=await commandAsset(
  setTestIdentity(new Request('http://localhost/api/assets/'+asset2+'/commands',{
   method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({key:randomUUID(),version:2,command:'finish_maintenance'}),
  }),actor),{params:Promise.resolve({id:asset2})});
 assert.equal(finish.status,200,'the proper maintenance completion restores availability');
 assert.equal((await pool.query('SELECT status,row_version FROM assets WHERE id=$1',[asset2])).rows[0].row_version,3);
 const fromActive=await commandAsset(
  setTestIdentity(new Request('http://localhost/api/assets/'+asset2+'/commands',{
   method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({key:randomUUID(),version:3,command:'activate'}),
  }),actor),{params:Promise.resolve({id:asset2})});
 assert.equal(fromActive.status,409,'active asset cannot be activated twice');


 await pool.query("INSERT INTO service_orders(id,owner_id,title,client,category,description,status,created_at) VALUES($1,$2,'UAT cancel OS','UAT','Serviços','UAT','authorized',$3)",[cancelledOrder,actor,now]);
 const cancelPayload={id:randomUUID(),orderId:cancelledOrder,resourceType:'professional' as const,resourceId:professional,startsAt:now,endsAt:later};
 assert.equal((await allocate(req(cancelPayload,actor))).status,201,'completed order freed the professional slot');
 const cancelled=await orderCommand(setTestIdentity(new Request('http://localhost/api/commands',{
  method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({id:cancelledOrder,version:1,key:randomUUID(),command:'cancel'}),
 }),actor));
 assert.equal(cancelled.status,201,JSON.stringify(await cancelled.clone().json()));
 const cancelledBooking=await pool.query("SELECT a.status,a.row_version,e.result->'source' AS source FROM resource_allocations a JOIN resource_allocation_events e ON e.allocation_id=a.id WHERE a.id=$1 AND e.command='release'",[cancelPayload.id]);
 assert.equal(cancelledBooking.rows[0].status,'released');
 assert.equal(Number(cancelledBooking.rows[0].row_version),2);
 assert.deepEqual(cancelledBooking.rows[0].source,{type:'serviceOrder',id:cancelledOrder,command:'cancel'});
 assert.equal((await listAllocations(calendar(actor,'from=2026-11-20&to=2027-02-01'))).status,400);
 const count=await pool.query('SELECT count(*)::int AS n FROM resource_allocations WHERE owner_id=$1',[actor]);
 assert.equal(count.rows[0].n,4);
});
test('resource calendar pages beyond 500 bookings without leaking another owner, truncation or duplicate rows',async()=>{
 // CI disposable PostgreSQL fixture only: release-state historical rows are
 // prepared directly to test an otherwise impractical 501-item read window.
 // This is NOT an HML business transaction or evidence of staging writes.
 const ids=Array.from({length:501},()=>randomUUID());
 const startsAt='2026-11-21T10:00:00.000Z';
 const endsAt='2026-11-21T10:15:00.000Z';
 await pool.query(
  "INSERT INTO resource_allocations(id,owner_id,order_id,resource_type,resource_id,starts_at,ends_at,status,actor_id,request_hash,correlation_id,created_at) "+
  "SELECT id,$2,$3,'professional',$4,$5,$6,'released',$2,('ci-disposable-page-' || id),'ci-disposable-page',$7 FROM unnest($1::text[]) AS fixture(id)",
  [ids,actor,order,professional,startsAt,endsAt,startsAt]);
 const range='from=2026-11-21&to=2026-11-22&resourceType=professional&status=released';
 const view=(who:string,query:string)=>
  listAllocations(setTestIdentity(new Request('http://localhost/api/resources/allocations?'+query),who));
 const first=await view(actor,range+'&page=1');
 assert.equal(first.status,200,JSON.stringify(await first.clone().json()));
 const a=await first.json() as {items:Array<{id:string}>;limited:boolean;pageInfo:{page:number;pageSize:number;total:number;sourceTotal:number;hasMore:boolean}};
 assert.equal(a.items.length,500);
 assert.equal(a.limited,true);
 assert.deepEqual(a.pageInfo,{page:1,pageSize:500,total:501,sourceTotal:501,hasMore:true});
 const second=await view(actor,range+'&page=2');
 assert.equal(second.status,200);
 const b=await second.json() as typeof a;
 assert.equal(b.items.length,1);
 assert.deepEqual(b.pageInfo,{page:2,pageSize:500,total:501,sourceTotal:501,hasMore:false});
 assert.equal(b.limited,false);
 assert.equal(new Set([...a.items,...b.items].map(x=>x.id)).size,501);
 const third=await view(actor,range+'&page=3');
 const c=await third.json() as {items:unknown[];pageInfo:{sourceTotal:number;hasMore:boolean}};
 assert.equal(c.items.length,0);
 assert.equal(c.pageInfo.sourceTotal,501,'global count remains constant on empty subsequent page');
 assert.equal(c.pageInfo.hasMore,false);
 const foreign=await view(other,range+'&page=1');
 assert.equal(foreign.status,200);
 assert.equal((await foreign.json() as {items:unknown[]}).items.length,0);
 for(const param of ['0','-1','1.2','NaN','Infinity','10001','0x2','']){
  const denied=await view(actor,range+'&page='+param);
  assert.equal(denied.status,400,'invalid page '+JSON.stringify(param));
  assert.equal((await denied.json() as {code:string}).code,'VALIDATION_FAILED');
 }
 const duplicate=await view(actor,range+'&page=1&page=2');
 assert.equal(duplicate.status,400);
 const persisted=await pool.query(
  "SELECT COUNT(*)::int AS n FROM resource_allocations WHERE owner_id=$1 AND order_id=$2 AND starts_at=$3",
  [actor,order,startsAt]);
 assert.equal(persisted.rows[0].n,501,'paginated reads must never alter the durable booking ledger');
});
test.after(async()=>{await pool.query('DELETE FROM resource_allocation_events WHERE owner_id=$1',[actor]);await pool.query('DELETE FROM resource_allocations WHERE owner_id=$1',[actor]);await pool.query('DELETE FROM asset_events WHERE asset_id=ANY($1::text[])',[[asset,asset2]]);await pool.query('DELETE FROM assets WHERE id=ANY($1::text[])',[[asset,asset2]]);await pool.query('DELETE FROM professionals WHERE id=ANY($1::text[])',[[professional,professional2]]);await pool.query('DELETE FROM order_events WHERE actor_id=$1',[actor]);await pool.query('DELETE FROM service_orders WHERE id=ANY($1::text[])',[[order,cancelledOrder]]);await pool.end()});
