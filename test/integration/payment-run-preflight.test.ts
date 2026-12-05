import test,{after,before} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {closeDatabase} from '../../db/raw';
import {POST as prepare} from '../../app/api/finance/payment-runs/route';
import {POST as commandPaymentRun} from '../../app/api/finance/payment-runs/[id]/commands/route';
import {GET as preflight} from '../../app/api/finance/payment-runs/[id]/preflight/route';
const conn=process.env.DATABASE_URL;
if(process.env.NODE_ENV!=='test'||!conn)throw Error('Disposable PostgreSQL required');
const uri=new URL(conn);
if(!['localhost','127.0.0.1'].includes(uri.hostname)||!['/cisne_ci','/cisne_test'].includes(uri.pathname))
 throw Error('NO-GO: financial tests must not mutate shared PostgreSQL');
const pool=new Pool({connectionString:conn,max:2});
const owner=randomUUID(),other=randomUUID(),payable=randomUUID(),run=randomUUID(),now=new Date().toISOString();
const on=(actor:string,url:string,body?:unknown)=>setTestIdentity(new Request('http://localhost'+url,{
 method:body?'POST':'GET',headers:{'content-type':'application/json'},body:body?JSON.stringify(body):undefined}),actor);
const route=(actor:string)=>preflight(on(actor,'/api/finance/payment-runs/'+run+'/preflight'),{params:Promise.resolve({id:run})});
type Result={canExecute:boolean;advisoryOnly:boolean;blockers:Array<{code:string}>;
 rowVersion:number;scope:string;summary:{totalScaled:string;itemCount:number;staleCount:number;accountingPosting:string}};
before(async()=>{
 await pool.query('INSERT INTO payables(id,supplier,source_reference,description,amount,due_date,created_at,actor_id,request_hash,correlation_id) '+
  'VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[payable,'CI AP PREFLIGHT','CI-PREVIEW',
    'Disposable obligation',150000,'2029-02-20',now,owner,'ci','preview']);
});
after(async()=>{await closeDatabase();await pool.end();});
test('two simultaneous identical cancellation commands commit one terminal event and one durable receipt',async()=>{
 // Uses only the disposable CI database; no staging or external bank effects.
 const id=randomUUID();
 const prepared=await prepare(on(owner,'/api/finance/payment-runs',{
  id,reference:'CI parallel cancellation',
  effectiveDate:'2029-03-10',items:[{payableId:payable,amount:'1.0000'}],
 }));
 assert.equal(prepared.status,201,JSON.stringify(await prepared.clone().json()));
 const cancel={key:randomUUID(),action:'cancel',expectedVersion:1};
 const post=()=>commandPaymentRun(on(owner,'/api/finance/payment-runs/'+id+'/commands',cancel),{
  params:Promise.resolve({id}),
 });
 const simultaneous=await Promise.all([post(),post()]);
 assert.deepEqual(simultaneous.map(x=>x.status).sort(),[200,201]);
 const bodies=await Promise.all(simultaneous.map(x=>x.json() as Promise<{replayed:boolean}>));
 assert.deepEqual(bodies.map(x=>x.replayed).sort(),[false,true]);
 const check=await pool.query(
  "SELECT r.status,r.row_version,(SELECT COUNT(*)::int FROM finance_payment_run_events e WHERE e.run_id=r.id AND e.action='cancelled') AS cancelled_events,"+
  " (SELECT COUNT(*)::int FROM finance_payment_run_events e WHERE e.run_id=r.id) AS total_events,"+
  " (SELECT COUNT(*)::int FROM payable_payments p WHERE p.id IN(SELECT i.payment_key FROM finance_payment_run_items i WHERE i.run_id=r.id)) AS run_payments"+
  " FROM finance_payment_runs r WHERE r.id=$1",[id]);
 assert.deepEqual(check.rows[0],{status:'cancelled',row_version:2,cancelled_events:1,total_events:2,run_payments:0});
});

test('preflight is owner scoped, read only and flags actual state transitions',async()=>{
 const prepared=await prepare(on(owner,'/api/finance/payment-runs',{id:run,reference:'CI readiness batch',
  effectiveDate:'2029-02-20',items:[{payableId:payable,amount:'12.0000'}]}));
 assert.equal(prepared.status,201);
 const otherUser=await route(other);
 assert.equal(otherUser.status,404);
 let response=await route(owner);
 assert.equal(response.status,200);
 let result=await response.json() as Result;
 assert.equal(result.canExecute,true);
 assert.equal(result.advisoryOnly,true);
 assert.equal(result.scope,'authenticated_owner');
 assert.equal(result.summary.totalScaled,'120000');
 assert.equal(result.summary.itemCount,1);
 assert.equal(result.summary.accountingPosting,'not_enabled');
 const beforeEvents=await pool.query('SELECT COUNT(*)::int AS n FROM finance_payment_run_events WHERE run_id=$1',[run]);
 assert.equal(Number(beforeEvents.rows[0].n),1);
 const item=await pool.query('SELECT payment_key FROM finance_payment_run_items WHERE run_id=$1',[run]);
 await pool.query("INSERT INTO payable_payments(id,payable_id,kind,amount,effective_date,reference,created_at,actor_id,request_hash,correlation_id) "+
  "VALUES($1,$2,'payment',$3,$4,$5,$6,$7,$8,$9)",[item.rows[0].payment_key,payable,10000,'2029-02-19','CI stale collision',
   now,owner,'ci','preflight']);
 response=await route(owner);
 result=await response.json() as Result;
 assert.equal(result.canExecute,false);
 assert.ok(result.blockers.some(x=>x.code==='PAYMENT_RUN_STALE'));
 assert.ok(result.blockers.some(x=>x.code==='PAYMENT_RUN_COLLISION'));
 assert.equal(result.summary.staleCount,1);
 const closed=randomUUID();
 await pool.query("INSERT INTO finance_period_closes(id,period_start,period_end,status,actor_id,request_hash,correlation_id,closed_at) "+
  "VALUES($1,'2029-02-01','2029-02-28','closed',$2,'ci','ci',$3)",
  [closed,owner,now]);
 response=await route(owner);result=await response.json() as Result;
 assert.ok(result.blockers.some(x=>x.code==='FINANCE_PERIOD_CLOSED'));

 // The exact preparation was committed before closing. It must replay with
 // no new events, even after the period is closed. A different payload using
 // the same key must still fail deterministically, before any new writes.
 const saved={id:run,reference:'CI readiness batch',
  effectiveDate:'2029-02-20',items:[{payableId:payable,amount:'12.0000'}]};
 const safeReplay=await prepare(on(owner,'/api/finance/payment-runs',saved));
 assert.equal(safeReplay.status,200,JSON.stringify(await safeReplay.clone().json()));
 assert.equal((await safeReplay.json() as {replayed:boolean;status:string}).replayed,true);
 const reused=await prepare(on(owner,'/api/finance/payment-runs',{
  ...saved,reference:'Different payload / same key',
 }));
 assert.equal(reused.status,409);
 assert.equal((await reused.json() as {code:string}).code,'IDEMPOTENCY_CONFLICT');
 const crossActor=await prepare(on(other,'/api/finance/payment-runs',saved));
 assert.equal(crossActor.status,409,'another owner cannot replay or discover the original document');
 assert.equal((await crossActor.json() as {code:string}).code,'IDEMPOTENCY_CONFLICT');
 const newKey=randomUUID();
 const blockedNew=await prepare(on(owner,'/api/finance/payment-runs',{...saved,id:newKey}));
 assert.equal(blockedNew.status,409);
 assert.equal((await blockedNew.json() as {code:string}).code,'FINANCE_PERIOD_CLOSED');
 const afterBlocked=await pool.query('SELECT COUNT(*)::int AS n FROM finance_payment_runs WHERE id=$1',[newKey]);
 assert.equal(Number(afterBlocked.rows[0].n),0);
 assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM finance_payment_run_items WHERE run_id=$1',[newKey])).rows[0].n,0);
 assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM finance_payment_run_events WHERE run_id=$1',[newKey])).rows[0].n,0);
 const afterEvents=await pool.query('SELECT COUNT(*)::int AS n FROM finance_payment_run_events WHERE run_id=$1',[run]);
 assert.equal(Number(afterEvents.rows[0].n),1,'read-only preflight cannot emit financial events');
 // Cancelled financial batches are terminal but a byte-identical command
 // must still replay its original accepted cancellation, including after close.
 const cancellation={key:randomUUID(),action:'cancel',expectedVersion:1};
 const cancelRequest=(actor:string,body:unknown)=>commandPaymentRun(
  on(actor,'/api/finance/payment-runs/'+run+'/commands',body),
  {params:Promise.resolve({id:run})});
 const cancelled=await cancelRequest(owner,cancellation);
 assert.equal(cancelled.status,201,JSON.stringify(await cancelled.clone().json()));
 const storedRun=await pool.query('SELECT status,row_version FROM finance_payment_runs WHERE id=$1',[run]);
 assert.deepEqual(storedRun.rows[0],{status:'cancelled',row_version:2});
 const firstCancellationEvent=await pool.query(
  "SELECT COUNT(*)::int AS n FROM finance_payment_run_events WHERE run_id=$1 AND action='cancelled'",[run]);
 assert.equal(firstCancellationEvent.rows[0].n,1);
 const replayCancellation=await cancelRequest(owner,cancellation);
 assert.equal(replayCancellation.status,200,JSON.stringify(await replayCancellation.clone().json()));
 assert.equal((await replayCancellation.json() as {replayed:boolean}).replayed,true);
 const newCancellation=await cancelRequest(owner,{...cancellation,key:randomUUID()});
 assert.equal(newCancellation.status,409);
 assert.equal((await newCancellation.json() as {code:string}).code,'RUN_TERMINAL');
 const changedVersion=await cancelRequest(owner,{...cancellation,expectedVersion:2});
 assert.equal(changedVersion.status,409);
 const unauthorized=await cancelRequest(other,cancellation);
 assert.equal(unauthorized.status,404);
 const check=await pool.query(
  "SELECT (SELECT COUNT(*)::int FROM finance_payment_run_events WHERE run_id=$1 AND action='cancelled') AS cancels,"+
  " (SELECT COUNT(*)::int FROM payable_payments WHERE payable_id=$2) AS payments,"+
  " (SELECT COUNT(*)::int FROM finance_payment_run_events WHERE run_id=$1) AS events",
  [run,payable]);
 assert.deepEqual(check.rows[0],{cancels:1,payments:1,events:2},
  'closed-period cancellation replay does not issue extra payments, events or mutate history');

});


test('posted payment-run replay certifies immutable payment IDs and refuses divergent or foreign commands',async()=>{
 const actor=randomUUID(),foreign=randomUUID(),payableId=randomUUID(),runId=randomUUID();
 const paymentDate='2098-07-07',closedId=randomUUID(),now=new Date().toISOString();
 const send=(who:string,data:object)=>commandPaymentRun(
  on(who,'/api/finance/payment-runs/'+runId+'/commands',data),
  {params:Promise.resolve({id:runId})});
 try{
  await pool.query('INSERT INTO payables(id,supplier,source_reference,description,amount,due_date,created_at,actor_id,request_hash,correlation_id) '+
   'VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
   [payableId,'CI PAYMENT RUN','CI-SIGNED-RECEIPT','CI durable receipt',150000,'2098-08-07',now,actor,'ci','receipt']);
  const prepared=await prepare(on(actor,'/api/finance/payment-runs',{
   id:runId,reference:'CI confirmed execution',effectiveDate:paymentDate,
   items:[{payableId,amount:'15.0000'}],
  }));
  assert.equal(prepared.status,201,JSON.stringify(await prepared.clone().json()));
  const command={key:randomUUID(),action:'execute',expectedVersion:1};
  const accepted=await send(actor,command);
  assert.equal(accepted.status,201,JSON.stringify(await accepted.clone().json()));
  const acceptedResult=await accepted.json() as {
   status:string;replayed:boolean;payments:Array<{id:string}>;
  };
  assert.equal(acceptedResult.replayed,false);
  assert.equal(acceptedResult.payments.length,1);
  const originalId=acceptedResult.payments[0].id;
  const receipt=await pool.query(
   "SELECT metadata FROM finance_payment_run_events WHERE run_id=$1 AND action='posted'",[runId]);
  assert.equal(receipt.rowCount,1);
  assert.deepEqual(receipt.rows[0].metadata.paymentIds,[originalId]);
  assert.equal(receipt.rows[0].metadata.paymentCount,1);
  // Close the effective period in disposable CI PostgreSQL: a retry is an
  // immutable receipt and must not attempt a second business posting.
  await pool.query("INSERT INTO finance_period_closes(id,period_start,period_end,status,actor_id,request_hash,correlation_id,closed_at) "+
   "VALUES($1,'2098-07-01','2098-07-31','closed',$2,'ci','ci',$3)",[closedId,actor,now]);
  const retry=await send(actor,command);
  assert.equal(retry.status,200,JSON.stringify(await retry.clone().json()));
  const replay=await retry.json() as {
   status:string;replayed:boolean;paymentCount:number;paymentIds:string[];
  };
  assert.deepEqual({status:replay.status,replayed:replay.replayed,
   paymentCount:replay.paymentCount,paymentIds:replay.paymentIds},
   {status:'posted',replayed:true,paymentCount:1,paymentIds:[originalId]});
  const conflict=await send(actor,{...command,key:randomUUID()});
  assert.equal(conflict.status,409);
  const divergent=await send(actor,{...command,expectedVersion:2});
  assert.equal(divergent.status,409);
  assert.equal((await send(foreign,command)).status,404);
  const unchanged=await pool.query(
   "SELECT r.status,r.row_version,"+
   "(SELECT COUNT(*)::int FROM finance_payment_run_events e WHERE e.run_id=r.id AND e.action='posted') AS posts,"+
   "(SELECT COUNT(*)::int FROM payable_payments p JOIN finance_payment_run_items i ON i.payment_key=p.id WHERE i.run_id=r.id) AS payments "+
   'FROM finance_payment_runs r WHERE r.id=$1',[runId]);
  assert.deepEqual(unchanged.rows[0],{status:'posted',row_version:2,posts:1,payments:1});
 }finally{
  await pool.query('DELETE FROM finance_period_closes WHERE id=$1',[closedId]);
  await pool.query('DELETE FROM finance_payment_run_events WHERE run_id=$1',[runId]);
  await pool.query('DELETE FROM payable_payments WHERE payable_id=$1',[payableId]);
  await pool.query('DELETE FROM finance_payment_run_items WHERE run_id=$1',[runId]);
  await pool.query('DELETE FROM finance_payment_runs WHERE id=$1',[runId]);
  await pool.query('DELETE FROM finance_audit_events WHERE actor_id=$1',[actor]);
  await pool.query('DELETE FROM payables WHERE id=$1',[payableId]);
 }
});
