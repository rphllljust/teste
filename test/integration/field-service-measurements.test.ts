import test,{after,before} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {POST as createOrder} from '../../app/api/orders/route';
import {POST as orderCommand} from '../../app/api/commands/route';
import {GET as listExecution,POST as reportExecution} from '../../app/api/orders/[id]/execution/route';
import {GET as listMeasurements,POST as createMeasurement} from '../../app/api/orders/[id]/measurements/route';
import {POST as submitMeasurement} from '../../app/api/orders/[id]/measurements/[measurementId]/commands/route';

const databaseUrl=process.env.DATABASE_URL;
if(process.env.NODE_ENV!=='test'||!databaseUrl)throw new Error('Field Service measurement integration test requires NODE_ENV=test and PostgreSQL.');
// This test creates and removes operational records. Refuse Railway, shared,
// remote, and otherwise non-disposable databases even when DATABASE_URL exists.
const parsedDatabase=new URL(databaseUrl);
if(!['localhost','127.0.0.1'].includes(parsedDatabase.hostname)||
   !['/cisne_test','/cisne_ci'].includes(parsedDatabase.pathname)||
   !['cisne_test','cisne_ci'].includes(parsedDatabase.username))
 throw new Error('NO-GO: Field Service integration test refuses non-disposable, non-loopback PostgreSQL databases.');
const pool=new Pool({connectionString:databaseUrl,max:4});
const actor=randomUUID(),orderId=randomUUID(),clientId=randomUUID(),reversedOrderId=randomUUID();
const req=(path:string,body:unknown)=>setTestIdentity(new Request(`http://localhost${path}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),actor);
const orderParams={params:Promise.resolve({id:orderId})};
const json=async(response:Response)=>response.clone().json() as Promise<Record<string,unknown>>;
before(async()=>{const r=await pool.query('SELECT current_schema() AS schema');assert.equal(r.rows[0].schema,'public');});
after(async()=>{await pool.query('DELETE FROM field_measurement_events WHERE order_id=ANY($1::text[])',[[orderId,reversedOrderId]]);await pool.query('DELETE FROM measurements WHERE order_id=ANY($1::text[])',[[orderId,reversedOrderId]]);await pool.query('DELETE FROM execution_entries WHERE order_id=ANY($1::text[])',[[orderId,reversedOrderId]]);await pool.query('DELETE FROM order_events WHERE order_id=ANY($1::text[])',[[orderId,reversedOrderId]]);await pool.query('DELETE FROM service_orders WHERE id=ANY($1::text[])',[[orderId,reversedOrderId]]);await pool.query('DELETE FROM clients WHERE id=$1',[clientId]);await closeDatabase();await pool.end();});

test('execution is auditable and measurement creation/submission is execution-linked, idempotent and persistent',async()=>{
 const now=new Date().toISOString();await pool.query('INSERT INTO clients(id,owner_id,legal_name,created_at,updated_at) VALUES($1,$2,$3,$4,$4)',[clientId,actor,'CI measurement client',now]);
 assert.equal((await createOrder(req('/api/orders',{id:orderId,title:'CI measured service order',category:'Serviços',description:'Field Service measurement invariant',dueDate:null,clientId,clientVersion:1}))).status,201);
 assert.equal((await orderCommand(req('/api/commands',{id:orderId,version:1,key:randomUUID(),command:'authorize'}))).status,201);
 assert.equal((await orderCommand(req('/api/commands',{id:orderId,version:2,key:randomUUID(),command:'start'}))).status,201);
 const listReports=(search:string)=>listExecution(setTestIdentity(new Request(`http://localhost/api/orders/${orderId}/execution?${search}`),actor),orderParams);
 const initialList=await listReports('q=&page=1&pageSize=25');
 assert.equal(initialList.status,200);
 assert.deepEqual((await json(initialList)).availableCommands,[{id:'report',label:'Registrar execução',expectedVersion:3}]);
 const executionKey=randomUUID();const execution=await reportExecution(req(`/api/orders/${orderId}/execution`,{command:'report',key:executionKey,version:3,resourceKind:'labor',description:'Execução concluída em campo',quantity:'2,5',unit:'hora',resourceReference:'PROF-CI-01',effectiveDate:'2026-11-20',reference:'APONT-CI-001'}),orderParams);
 assert.equal(execution.status,201,JSON.stringify(await json(execution.clone())));const executionBody=await json(execution) as unknown as {resource:{id:string}};assert.ok(executionBody.resource.id);
 const replayAfterClose=await reportExecution(req(`/api/orders/${orderId}/execution`,{command:'report',key:executionKey,version:3,resourceKind:'labor',description:'Execução concluída em campo',quantity:'2,5',unit:'hora',resourceReference:'PROF-CI-01',effectiveDate:'2026-11-20',reference:'APONT-CI-001'}),orderParams);
 assert.equal(replayAfterClose.status,200,'exact execution retry replays after the OS state changes');
 assert.equal((await json(replayAfterClose) as {replayed:boolean}).replayed,true);
 assert.equal((await pool.query('SELECT COUNT(*)::int AS count FROM execution_entries WHERE id=$1',[executionKey])).rows[0].count,1,'retry must not append another execution entry');
 const matching=await listReports('q=prof-ci-01&resourceKind=labor&pageSize=25');
 assert.equal(matching.status,200);
 assert.deepEqual(((await json(matching)).items as {id:string}[]).map(item=>item.id),[executionBody.resource.id]);
 const excluded=await listReports('q=apont-ci-001&resourceKind=fuel&pageSize=25');
 assert.equal(excluded.status,200);
 assert.deepEqual((await json(excluded)).pageInfo,{page:1,limit:25,offset:0,total:0,sourceTotal:1,hasMore:false});
 assert.equal((await orderCommand(req('/api/commands',{id:orderId,version:3,key:randomUUID(),command:'complete'}))).status,201);
 // The generic command route used to allow an unlinked draft with NULL execution_entry_id.
 // Reject both omitted and empty evidence before touching measurements or audit history.
 const beforeLegacy=await pool.query('SELECT COUNT(*)::int AS n FROM measurements WHERE order_id=$1',[orderId]);
 for(const evidenceIds of [undefined,[]] as Array<string[]|undefined>){
  const key=randomUUID();
  const rejected=await orderCommand(req('/api/commands',{id:orderId,version:4,key,command:'measure',description:'Medição sem evidência',amount:'25,00',...(evidenceIds===undefined?{}:{evidenceIds})}));
  assert.equal(rejected.status,400,JSON.stringify(await json(rejected.clone())));
  assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM measurements WHERE order_id=$1',[orderId])).rows[0].n,beforeLegacy.rows[0].n);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM order_events WHERE id=$1',[key])).rows[0].n,0,'rejection must not append an audit event');
 }
 const measurementKey=randomUUID();const payload={key:measurementKey,executionId:executionBody.resource.id,description:'Medição da execução CI',amount:'250,00'};
 const created=await createMeasurement(req(`/api/orders/${orderId}/measurements`,payload),orderParams);assert.equal(created.status,201,JSON.stringify(await json(created.clone())));const createdBody=await json(created) as unknown as {resource:{id:string;executionId:string;rowVersion:number}};assert.equal(createdBody.resource.executionId,executionBody.resource.id);
 const replay=await createMeasurement(req(`/api/orders/${orderId}/measurements`,payload),orderParams);assert.equal(replay.status,200);assert.equal((await json(replay)).replayed,true);
 const duplicateExecution=await createMeasurement(req(`/api/orders/${orderId}/measurements`,{...payload,key:randomUUID(),description:'Medição duplicada'}),orderParams);assert.equal(duplicateExecution.status,409);
 const submitted=await submitMeasurement(req(`/api/orders/${orderId}/measurements/${createdBody.resource.id}/commands`,{key:randomUUID(),version:1,command:'submit'}),{params:Promise.resolve({id:orderId,measurementId:createdBody.resource.id})});assert.equal(submitted.status,200,JSON.stringify(await json(submitted.clone())));
 const listed=await listMeasurements(setTestIdentity(new Request(`http://localhost/api/orders/${orderId}/measurements`),actor),orderParams);assert.equal(listed.status,200);const item=((await json(listed)) as unknown as {items:Array<{status:string;executionId:string;version:number;availableCommands:unknown[]}>}).items[0];assert.deepEqual({status:item.status,executionId:item.executionId,version:item.version},{status:'submitted',executionId:executionBody.resource.id,version:2});assert.equal(item.availableCommands.length,0);
 // A measured execution must remain visible in the operational audit list
 // even though it can never be voided or measured a second time.
 const defaultSelector=await listReports('state=active&page=1&pageSize=25');
 assert.equal(defaultSelector.status,200);
 assert.ok(!((await json(defaultSelector) as {items:Array<{id:string}>}).items)
  .some(x=>x.id===executionBody.resource.id),'default selection excludes measured evidence');
 const evidenceHistory=await listReports('state=active&includeMeasured=true&page=1&pageSize=25');
 assert.equal(evidenceHistory.status,200);
 const evidenceBody=await json(evidenceHistory) as {
  items:Array<{id:string;measured:boolean;measurementEligible:boolean;availableCommands:unknown[]}>;
  pageInfo:{total:number;sourceTotal:number};
 };
 const consumedEvidence=evidenceBody.items.find(x=>x.id===executionBody.resource.id);
 assert.ok(consumedEvidence,'measured execution omitted from audit history');
 assert.equal(consumedEvidence.measured,true);
 assert.equal(consumedEvidence.measurementEligible,false);
 assert.deepEqual(consumedEvidence.availableCommands,[]);
 assert.equal(evidenceBody.pageInfo.sourceTotal,1);
 const foreignExecution=await listExecution(
  setTestIdentity(new Request('http://localhost/api/orders/'+orderId+'/execution?state=active'),randomUUID()),
  orderParams);
 assert.equal(foreignExecution.status,404,'foreign owner cannot discover measured audit evidence');
 const persisted=await pool.query(`SELECT m.status,m.version,m.execution_entry_id,COUNT(e.id)::int AS audit_events FROM measurements m JOIN field_measurement_events e ON e.measurement_id=m.id WHERE m.id=$1 GROUP BY m.id`,[createdBody.resource.id]);assert.deepEqual(persisted.rows[0],{status:'submitted',version:2,execution_entry_id:executionBody.resource.id,audit_events:2});

 // Defense in depth: the source picker omits consumed entries, but the API
 // must also refuse an attempted reversal when a measurement already exists.
 // Use a temporary inconsistent status fixture so this reaches the invariant
 // guard while the route's normal "execution only" status gate remains intact.
 await pool.query("UPDATE service_orders SET status='executing' WHERE id=$1",[orderId]);
 const beforeReverse=await pool.query('SELECT COUNT(*)::int AS reversals FROM execution_entries WHERE order_id=$1 AND reverses_id=$2',[orderId,executionBody.resource.id]);
 const reverseUsed=await reportExecution(req(`/api/orders/${orderId}/execution`,{command:'void',key:randomUUID(),version:4,reversesId:executionBody.resource.id,reason:'Tentativa de anular origem já medida'}),orderParams);
 assert.equal(reverseUsed.status,409,JSON.stringify(await json(reverseUsed.clone())));
 const afterReverse=await pool.query('SELECT COUNT(*)::int AS reversals FROM execution_entries WHERE order_id=$1 AND reverses_id=$2',[orderId,executionBody.resource.id]);
 const reverseEvents=await pool.query("SELECT COUNT(*)::int AS events FROM order_events WHERE order_id=$1 AND command='void'",[orderId]);
 assert.deepEqual(afterReverse.rows[0],beforeReverse.rows[0],'rejected reversal must not insert a reversal row');
 assert.equal(reverseEvents.rows[0].events,0,'rejected reversal must not append an audit event');
});

test('measurement cannot consume an execution report after that report was reversed',async()=>{
 const executionKey=randomUUID(),reverseKey=randomUUID(),measurementKey=randomUUID();
 const now=new Date().toISOString();
 await pool.query('INSERT INTO service_orders(id,owner_id,title,client,category,description,status,version,created_at) VALUES($1,$2,$3,$4,$5,$6,\'executing\',3,$7)',[reversedOrderId,actor,'CI reversed execution','Cliente de teste','Serviços','Rejeita medição sobre execução anulada',now]);
 const params={params:Promise.resolve({id:reversedOrderId})};
 const execution=await reportExecution(req(`/api/orders/${reversedOrderId}/execution`,{command:'report',key:executionKey,version:3,resourceKind:'labor',description:'Execução posteriormente anulada',quantity:'1',unit:'hora',resourceReference:null,effectiveDate:'2026-11-20',reference:'APONT-ANULADO-CI'}),params);
 assert.equal(execution.status,201,JSON.stringify(await json(execution.clone())));
 const executionId=(await json(execution) as unknown as {resource:{id:string}}).resource.id;
 const reversed=await reportExecution(req(`/api/orders/${reversedOrderId}/execution`,{command:'void',key:reverseKey,version:3,reversesId:executionId,reason:'Correção de apontamento'}),params);
 assert.equal(reversed.status,201,JSON.stringify(await json(reversed.clone())));
 await pool.query("UPDATE service_orders SET status='completed' WHERE id=$1",[reversedOrderId]);
 const before=await pool.query('SELECT (SELECT COUNT(*)::int FROM measurements WHERE order_id=$1) AS measurements,(SELECT COUNT(*)::int FROM field_measurement_events WHERE order_id=$1) AS events',[reversedOrderId]);
 const rejected=await createMeasurement(req(`/api/orders/${reversedOrderId}/measurements`,{key:measurementKey,executionId,description:'Tentativa sobre apontamento anulado',amount:'10,00'}),{params:Promise.resolve({id:reversedOrderId})});
 assert.equal(rejected.status,409,JSON.stringify(await json(rejected.clone())));
 const after=await pool.query('SELECT (SELECT COUNT(*)::int FROM measurements WHERE order_id=$1) AS measurements,(SELECT COUNT(*)::int FROM field_measurement_events WHERE order_id=$1) AS events',[reversedOrderId]);
 assert.deepEqual(after.rows[0],before.rows[0],'rejected measurement must not insert a measurement or audit event');
});
