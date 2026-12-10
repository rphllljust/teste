#!/usr/bin/env node
/** CISNE Tier1 signed staging inventory-to-OS evidence.
 * Strictly synthetic data; signed APIs for mutations, independent PostgreSQL SELECT only.
 * No external bank/fiscal call; fails closed unless one-off Railway write gates are authorized.
 */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {assertDeployedRelease} from './hml-assert-deployed-sha.mjs';
const env=process.env,origin='https://cisne-web-staging-staging.up.railway.app';
const id=()=>randomUUID(),runId='CISNE-HML-RESERVE-'+new Date().toISOString().slice(0,10).replaceAll('-','')+'-'+id().slice(0,8);
const ids={client:id(),order:id(),item:id(),stock:id(),draftReserve:id(),reserve:id(),consumeA:id(),consumeB:id(),lastConsume:id()};
let db,pool,failed=false;
const sessions={};
let checks=0;
function step(name,details){checks++;console.log('CISNE_HML_RESERVE_STEP '+JSON.stringify({runId,name,status:'APROVADO',details}));}
async function sql(q,values=[]){return (await db.query(q,values)).rows;}
async function api(role,method,path,body,expected){
 const r=await fetch(origin+path,{method,redirect:'manual',signal:AbortSignal.timeout(30000),
  headers:{Origin:origin,Accept:'application/json',Cookie:sessions[role]||'',...(body===undefined?{}:{'Content-Type':'application/json'})},
  ...(body===undefined?{}:{body:JSON.stringify(body)})});
 const value=await r.json().catch(()=>({}));
 if(!([expected].flat().includes(r.status)))throw Error('HTTP_'+r.status+'_EXPECTED_'+expected+'_PATH_'+path.replaceAll(/[0-9a-f]{8}-[0-9a-f-]{27,}/ig,':id')+'_CODE_'+String(value.code||value.error||'').slice(0,70));
 return {status:r.status,body:value,headers:r.headers};
}
async function signin(role){
 const key=role==='ownerA'?'OWNER_A':role==='ownerB'?'OWNER_B':'EMPLOYEE';
 const login=env['CISNE_HML_'+key+'_LOGIN'],pass=env['CISNE_HML_'+key+'_PASSPHRASE'];
 assert.ok(login&&pass,'missing HML identity '+role);
 const r=await api(null,'POST','/api/auth/staging-login',{login,passphrase:pass},200);
 const cookie=(r.headers.get('set-cookie')||'').split(';')[0];assert.match(cookie,/^__Host-cisne_staging=[A-Za-z0-9_.-]+$/);
 sessions[role]=cookie;
 assert.equal((await api(role,'GET','/api/auth/staging-login',undefined,200)).body.authenticated,true);
}
try{
 if(env.RAILWAY_ENVIRONMENT_NAME!=='staging'||env.RAILWAY_ENVIRONMENT_ID!=='c241a855-68b7-4d75-a722-b6a42c8581e9'||
   env.CISNE_STAGING_AUTH_MODE!=='individual'||env.CISNE_HML_JOB_CONFIRM!=='STAGING_ONLY_SIGNED_UAT'||
   env.CISNE_HML_JOB_WRITE!=='EXECUTE'||env.CISNE_HML_INVENTORY_WRITE!=='APPROVED'||
   env.CISNE_HML_EXTERNAL_EFFECTS_CONFIRMED!=='INTERNAL_ONLY'||
   !/^[0-9a-f]{40}$/i.test(env.CISNE_HML_EXPECT_SHA||''))
  throw Error('NO_GO:SIGNED_STAGING_INVENTORY_WRITE_GUARD');
 await assertDeployedRelease(env.CISNE_HML_EXPECT_SHA);
 pool=new Pool({connectionString:env.DATABASE_URL,max:1,connectionTimeoutMillis:10000});db=await pool.connect();
 await db.query('SET default_transaction_read_only = on');
 assert.equal((await sql('SELECT current_setting($1) AS mode',['default_transaction_read_only']))[0].mode,'on');
 step('POSTGRES_READ_ONLY','staging SQL read-only, business writes exclusively signed API');
 for(const role of ['ownerA','ownerB','employee'])await signin(role);
 assert.equal(new Set([env.CISNE_HML_OWNER_A_ACTOR_ID,env.CISNE_HML_OWNER_B_ACTOR_ID,env.CISNE_HML_EMPLOYEE_ACTOR_ID]).size,3);
 step('PERSONAS','two owners and independent employee, signed cookies');
 const actor=env.CISNE_HML_OWNER_A_ACTOR_ID;
 await api('ownerA','POST','/api/clients',{id:ids.client,data:{legalName:'Cliente Ficticio Material '+runId,tradeName:null,document:null,email:null,phone:null}},201);
 const cl=await sql('SELECT status,row_version FROM clients WHERE id=$1 AND owner_id=$2',[ids.client,actor]);
 assert.equal(cl.length,1);assert.equal(cl[0].status,'active');
 const orderInput={id:ids.order,title:'OS SINTETICA MATERIAIS '+runId,category:'Serviços',description:'Reserva, consumo e concorrencia sem impacto externo',dueDate:null,clientId:ids.client,clientVersion:Number(cl[0].row_version)};
 await api('ownerA','POST','/api/orders',orderInput,201);
 const os=await sql('SELECT status,version,owner_id,client_id FROM service_orders WHERE id=$1',[ids.order]);
 assert.equal(os.length,1);assert.equal(os[0].status,'draft');assert.equal(os[0].owner_id,actor);assert.equal(os[0].client_id,ids.client);
 step('CLIENT_AND_ORDER','client and own OS draft persisted through two authorized APIs');
 await api('ownerA','POST','/api/inventory',{type:'create',id:ids.item,sku:'HMLRES-'+ids.item.slice(0,8),name:'Insumo HML '+runId,unit:'un',minimum:'0'},201);
 const stock={type:'move',id:ids.stock,itemId:ids.item,direction:'in',quantity:'5',reference:'REPOSICAO SINTETICA '+runId,orderId:null};
 await api('ownerA','POST','/api/inventory',stock,201);
 await api('ownerA','POST','/api/inventory',stock,200);
 const initial=await sql('SELECT SUM(delta)::bigint AS balance,COUNT(*)::int AS n FROM inventory_movements WHERE item_id=$1',[ids.item]);
 assert.equal(Number(initial[0].balance),5000);assert.equal(initial[0].n,1);
 step('STOCK_REPLAY','5 units physically persisted; identical request idempotent');
 await api('ownerA','POST','/api/commands',{id:ids.order,version:1,key:id(),command:'start'},409);
 const reserveInput={type:'reserve',id:ids.draftReserve,itemId:ids.item,sourceDocumentType:'service-order',sourceDocumentId:ids.order,quantity:'1',reference:'RESERVA INVALIDA '+runId};
 await api('ownerA','POST','/api/inventory',reserveInput,409);
 assert.equal((await sql('SELECT COUNT(*)::int AS n FROM inventory_reservations WHERE id=$1',[ids.draftReserve]))[0].n,0);
 step('DRAFT_OS_DENIAL','start and reservation before OS authorization rejected; no reservation persisted');
 await api('ownerA','POST','/api/commands',{id:ids.order,version:1,key:id(),command:'authorize'},201);
 const res={type:'reserve',id:ids.reserve,itemId:ids.item,sourceDocumentType:'service-order',sourceDocumentId:ids.order,quantity:'4',reference:'RESERVA HML '+runId};
 await api('ownerA','POST','/api/inventory',res,201);
 await api('ownerA','POST','/api/inventory',res,200);
 const prior=await sql('SELECT status,quantity,consumed_quantity FROM inventory_reservations WHERE id=$1',[ids.reserve]);
 assert.equal(prior.length,1);assert.equal(prior[0].status,'reserved');assert.equal(Number(prior[0].quantity),4000);
 step('AUTHORIZED_RESERVE','4/5 units reserved by authorized OS and duplicate command idempotent');
 const snapshot=(await api('ownerA','POST','/api/inventory/commitment-preflight',{itemId:ids.item,orderId:ids.order,requested:'2'},200)).body;
 assert.equal(snapshot.canReserve,false);assert.equal(snapshot.availableMilli,'1000');assert.equal(snapshot.committedMilli,'4000');
 await api('ownerB','POST','/api/inventory/commitment-preflight',{itemId:ids.item,requested:'1'},404);
 await api('employee','GET','/api/inventory?item='+ids.item,undefined,404);
 step('ATP_AND_OWNER_DENIAL','committed stock is excluded and foreign actor cannot read or preflight owner inventory');
 await api('ownerA','POST','/api/commands',{id:ids.order,version:2,key:id(),command:'start'},201);
 const attemptA={type:'consume',id:ids.consumeA,itemId:ids.item,orderId:ids.order,reservationId:ids.reserve,quantity:'3',reference:'CONSUMO CONCORRENTE 1 '+runId};
 const attemptB={type:'consume',id:ids.consumeB,itemId:ids.item,orderId:ids.order,reservationId:ids.reserve,quantity:'3',reference:'CONSUMO CONCORRENTE 2 '+runId};
 const parallel=await Promise.all([
  api('ownerA','POST','/api/inventory',attemptA,[201,409]),
  api('ownerA','POST','/api/inventory',attemptB,[201,409]),
 ]);
 assert.deepEqual(parallel.map(x=>x.status).sort((a,b)=>a-b),[201,409]);
 const accepted=parallel[0].status===201?attemptA:attemptB;
 const rejected=parallel[0].status===409?attemptA:attemptB;
 await api('ownerA','POST','/api/inventory',accepted,200);
 assert.equal((await sql('SELECT COUNT(*)::int AS n FROM inventory_movements WHERE id=$1',[rejected.id]))[0].n,0);
 const middle=await sql('SELECT consumed_quantity,quantity,status FROM inventory_reservations WHERE id=$1',[ids.reserve]);
 assert.equal(Number(middle[0].consumed_quantity),3000);
 step('CONCURRENT_CONSUME','two simultaneous consume 3/4: 201 plus 409, zero rejected movements, replay 200');
 const final={type:'consume',id:ids.lastConsume,itemId:ids.item,orderId:ids.order,reservationId:ids.reserve,quantity:'1',reference:'SALDO FINAL '+runId};
 await api('ownerA','POST','/api/inventory',final,201);
 const rows=await sql('SELECT quantity,consumed_quantity,status FROM inventory_reservations WHERE id=$1',[ids.reserve]);
 assert.equal(rows.length,1);assert.equal(rows[0].status,'consumed');assert.equal(Number(rows[0].consumed_quantity),4000);
 const material=await api('ownerA','GET','/api/inventory?item='+ids.item,undefined,200);
 assert.equal(Number(material.body.item?.balance),1000);
 assert.equal(Number(material.body.item?.reserved),0);
 assert.equal(Number(material.body.item?.available),1000);
 const consumption=await sql('SELECT SUM(quantity)::bigint AS consumed,COUNT(*)::int AS n FROM inventory_consumption_events WHERE reservation_id=$1',[ids.reserve]);
 assert.equal(Number(consumption[0].consumed),4000);assert.equal(consumption[0].n,2);
 step('CONSUMPTION_LINEAGE','4 units consumed in 2 events; 1 on hand, 0 reserved, native linkage to OS');
 await api('ownerA','POST','/api/inventory',{...final,id:id(),quantity:'1'},409);
 const before=await sql('SELECT COUNT(*)::int AS n FROM inventory_movements WHERE item_id=$1',[ids.item]);
 await api('ownerA','POST','/api/inventory',{type:'move',id:id(),itemId:ids.item,direction:'out',quantity:'2',reference:'SAIDA MAIOR QUE SALDO '+runId,orderId:null},409);
 const after=await sql('SELECT COUNT(*)::int AS n FROM inventory_movements WHERE item_id=$1',[ids.item]);
 assert.equal(before[0].n,after[0].n);
 step('STOCK_OVERSPEND_DENIAL','further consume and 2-unit stock out rejected; no partial movements');
 await api('ownerA','POST','/api/commands',{id:ids.order,version:3,key:id(),command:'complete'},201);
 const closed=await sql("SELECT status,version FROM service_orders WHERE id=$1",[ids.order]);
 assert.equal(closed[0].status,'completed');assert.equal(Number(closed[0].version),4);
 await api('ownerA','POST','/api/inventory',{...res,id:id(),quantity:'1'},409);
 const hist=await sql("SELECT command,version FROM order_events WHERE order_id=$1 ORDER BY created_at",[ids.order]);
 assert.ok(hist.some(x=>x.command==='authorize'));assert.ok(hist.some(x=>x.command==='start'));assert.ok(hist.some(x=>x.command==='complete'));
 step('OS_COMPLETED_AUDIT','OS completed version4, post-completion reserve blocked, native transitions in audit');
 const integrity=(await api('ownerA','GET','/api/enterprise/transaction-integrity',undefined,200)).body;
 assert.equal(integrity.summary?.criticalRecords,0);
 step('ERP_INTEGRITY','16 runtime SQL integrity checks; zero critical records after OS consumption');
 console.log('CISNE_HML_RESERVE_VERDICT '+JSON.stringify({runId,sha:env.CISNE_HML_EXPECT_SHA,result:'APROVADO',checks,orderId:ids.order,reservationId:ids.reserve,itemId:ids.item}));
}catch(error){
 failed=true;
 console.error('CISNE_HML_RESERVE_FAILURE '+JSON.stringify({runId,error:String(error?.message||error).slice(0,250)}));
 console.log('CISNE_HML_RESERVE_VERDICT '+JSON.stringify({runId,sha:env.CISNE_HML_EXPECT_SHA||'',result:'REPROVADO',checks,ids}));
}finally{
 if(db){await db.query('RESET default_transaction_read_only').catch(()=>{});db.release();}
 if(pool)await pool.end().catch(()=>{});
 if(failed)process.exitCode=1;
}
