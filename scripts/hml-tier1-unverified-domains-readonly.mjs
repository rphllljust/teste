#!/usr/bin/env node
/** Signed HML read-only six-front evidence: tenant RBAC, period preflight, bounded HTTP performance + PG index plans.
 * No mutations except signed login. No hardcoded secrets. No load testing against shared staging.
 */
import assert from 'node:assert/strict';
import {Pool} from 'pg';
import {performance} from 'node:perf_hooks';
import {randomUUID} from 'node:crypto';
import {assertDeployedRelease} from './hml-assert-deployed-sha.mjs';
import {certifySignedPayableIsolation} from './hml-rbac-positive-controls.mjs';
const env=process.env,origin='https://cisne-web-staging-staging.up.railway.app',runId='CISNE-HML-RBAC-PERF-'+randomUUID().slice(0,8);
const roleConfig=(n)=>{const k=n==='ownerA'?'OWNER_A':n==='ownerB'?'OWNER_B':'EMPLOYEE';return {login:env['CISNE_HML_'+k+'_LOGIN'],pass:env['CISNE_HML_'+k+'_PASSPHRASE'],id:env['CISNE_HML_'+k+'_ACTOR_ID']};};
const cookie={},checks={A:[],B:[],C:[],D:[],E:[],F:[]},samples=[];
let pool,db,failed=false;
function pass(front,label,value){checks[front].push({label,status:'APROVADO'});console.log('CISNE_HML_RBAC_PERF_STEP '+JSON.stringify({runId,front,label,status:'APROVADO',value}));}
const sql=async(q,params=[])=>(await db.query(q,params)).rows;
async function api(role,path,expected=200,spoof=false){
 const headers={Origin:origin,Accept:'application/json',Cookie:cookie[role]||''};
 if(spoof)headers['oai-authenticated-user-id']=roleConfig('ownerA').id;
 const started=performance.now();
 const response=await fetch(origin+path,{method:'GET',headers,redirect:'manual',signal:AbortSignal.timeout(20000)});
 const elapsed=performance.now()-started;
 const value=await response.json().catch(()=>({}));
 if(!(Array.isArray(expected)?expected:[expected]).includes(response.status))throw Error('GET '+path.split('?')[0]+' returned HTTP '+response.status+' code='+String(value.code||''));
 return {value,status:response.status,elapsed};
}
async function signin(role){
 const {login,pass}=roleConfig(role);if(!login||!pass)throw Error('NO_GO:MISSING_SIGNED_ROLE_'+role);
 const result=await fetch(origin+'/api/auth/staging-login',{method:'POST',redirect:'manual',
 headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({login,passphrase:pass}),signal:AbortSignal.timeout(20000)});
 assert.equal(result.status,200);
 const c=(result.headers.get('set-cookie')||'').split(';')[0];
 assert.match(c,/^__Host-cisne_staging=[A-Za-z0-9_.-]+$/);cookie[role]=c;
 assert.equal((await api(role,'/api/auth/staging-login')).value.authenticated,true);
}
async function frontA(){
 const items=(await api('ownerA','/api/assets?kind=vehicle&page=1&pageSize=50')).value;
 const count=(await sql("SELECT COUNT(*)::int AS n FROM assets WHERE owner_id=$1 AND kind='vehicle'",[roleConfig('ownerA').id]))[0].n;
 assert.equal(items.pageInfo?.sourceTotal,count);
 pass('A','FLEET_LIST_API_EQUALS_SQL',{vehicleCount:count,source:'owner scoped'});
}
async function frontB(){
 const items=(await api('ownerA','/api/assets?kind=equipment&page=1&pageSize=50')).value;
 const count=(await sql("SELECT COUNT(*)::int AS n FROM assets WHERE owner_id=$1 AND kind='equipment'",[roleConfig('ownerA').id]))[0].n;
 assert.equal(items.pageInfo?.sourceTotal,count);
 const q=(await sql("SELECT category,COUNT(*)::int AS n FROM service_orders WHERE owner_id=$1 AND category IN ('Locação','Transporte') GROUP BY category",[roleConfig('ownerA').id]));
 pass('B','EQUIPMENT_AND_CATEGORIZED_ORDERS',{equipmentCount:count,osCategories:q});
}
async function frontC(){
 const ownerA=roleConfig('ownerA').id;
 const financial=await sql("SELECT p.id AS payable,COUNT(*) FILTER (WHERE x.kind='payment')::int AS payments,COUNT(*) FILTER (WHERE x.kind='reversal')::int AS reversals "+
  "FROM payables p LEFT JOIN payable_payments x ON x.payable_id=p.id WHERE p.actor_id=$1 AND p.source_reference LIKE 'HML-%' GROUP BY p.id ORDER BY p.id LIMIT 20",[ownerA]);
 const unmatched=await sql("SELECT COUNT(*)::int AS n FROM payable_payments x JOIN payables p ON p.id=x.payable_id "+
 "WHERE p.actor_id=$1 AND x.kind='reversal' AND (x.reverses_id IS NULL OR NOT EXISTS(SELECT 1 FROM payable_payments original WHERE original.id=x.reverses_id AND original.kind='payment' AND original.payable_id=x.payable_id))",[ownerA]);
 assert.equal(unmatched[0].n,0);
 pass('C','EXISTING_REVERSAL_REFERENTIAL_INTEGRITY',{syntheticPayables:financial.length,orphanPayableReversals:0});
}
async function frontD(){
 const day='2096-08-17';
 const res=await api('ownerA','/api/finance/periods/preflight?periodStart='+day+'&periodEnd='+day);
 assert.equal(res.value.advisoryOnly,true);
 assert.ok(res.value.tier1Readiness);
 const closes=(await api('ownerA','/api/finance/periods/close?page=1')).value.items;
 const sqlClosed=(await sql("SELECT COUNT(*)::int AS n FROM finance_period_closes WHERE actor_id=$1 AND status='closed'",[roleConfig('ownerA').id]))[0].n;
 assert.ok(sqlClosed>=closes.length);
 pass('D','SIGNED_CLOSE_PREFLIGHT_AND_PERSISTED_PERIODS',{day,canClose:res.value.canClose,blockers:res.value.tier1Readiness?.blockers,closedCount:sqlClosed});
}
async function frontE(){
 const tenants=(await api('ownerA','/api/enterprise/tenants')).value;
 assert.ok(Array.isArray(tenants.items));
 const tenantIds=tenants.items.map(x=>x.id);
 const memberships=tenantIds.length?await sql(
  "SELECT tenant_id,role,COUNT(*)::int AS count FROM enterprise_tenant_memberships WHERE tenant_id=ANY($1::text[]) AND status='active' GROUP BY tenant_id,role ORDER BY tenant_id,role",[tenantIds]):[];
 const countByRole={};for(const row of memberships)countByRole[row.role]=(countByRole[row.role]||0)+row.count;
 if(tenantIds.length){
  const members=await api('ownerA','/api/enterprise/tenants/'+tenantIds[0]+'/members',[200,403,404]);
  assert.ok([200,403,404].includes(members.status));
 }
 // A foreign 404 is NOT evidence of isolation unless the authenticated
 // owner first proves this is a real payable in PostgreSQL and via HTTP 200.
 // Never use a customer invoice ID as an AP payable test fixture.
 const ownerId=roleConfig('ownerA').id;
 const source=(await sql('SELECT id FROM payables WHERE actor_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1',[ownerId]))[0];
 if(!source)throw Error('NO_GO:RBAC_AUTHORITATIVE_SOURCE_MISSING');
 const knownPayable=String(source.id),path='/api/payables/'+knownPayable;
 const owned=await api('ownerA',path,200);
 const foreign=await api('ownerB',path,404,true);
 const employee=await api('employee',path,404,true);
 const attestation=certifySignedPayableIsolation({
  sourceId:knownPayable,owner:owned,otherOwner:foreign,employee,
 });
 pass('E','ROLE_INVENTORY_AND_BACKEND_SPOOF_DENIAL',{
  tenantCount:tenantIds.length,activeRoleCounts:countByRole,...attestation,
 });
}
function quantile(sorted,p){return Number(sorted[Math.min(sorted.length-1,Math.floor(sorted.length*p))].toFixed(2));}
async function frontF(){
 const paths=['/api/assets?kind=vehicle&page=1&pageSize=25','/api/enterprise/transaction-integrity','/api/procurement?page=1','/api/payables?page=1&pageSize=10'];
 // Strictly 3 sequential probes per endpoint; no shared-environment stress.
 for(const path of paths){const times=[];for(let i=0;i<3;i++){const x=await api('ownerA',path);times.push(x.elapsed);}
  times.sort((a,b)=>a-b);samples.push({endpoint:path.split('?')[0],n:3,minMs:quantile(times,0),medianMs:quantile(times,.5),maxMs:quantile(times,1)});}
 const indexes=await sql("SELECT tablename,indexname FROM pg_indexes WHERE schemaname='public' AND tablename=ANY($1::text[]) ORDER BY tablename,indexname",[['assets','resource_allocations','payables','payable_payments','finance_period_closes','journal_entries']]);
 const explain=await sql("EXPLAIN (FORMAT JSON) SELECT id FROM resource_allocations WHERE owner_id=$1 AND status='active' ORDER BY starts_at,id LIMIT 25",[roleConfig('ownerA').id]);
 assert.ok(indexes.length>0);assert.ok(explain.length===1);
 pass('F','BOUNDED_HTTP_LATENCY_AND_PG_PLANS',{samples,indexCount:indexes.length,planRoot:explain[0]['QUERY PLAN']?.[0]?.Plan?.['Node Type'],note:'reference only: no approved SLO, no load test'});
}
try{
 if(env.RAILWAY_ENVIRONMENT_NAME!=='staging'||env.RAILWAY_ENVIRONMENT_ID!=='c241a855-68b7-4d75-a722-b6a42c8581e9'||
  env.CISNE_STAGING_AUTH_MODE!=='individual'||env.CISNE_HML_JOB_CONFIRM!=='STAGING_ONLY_SIGNED_UAT'||
  env.CISNE_HML_JOB_WRITE!=='VERIFY_ONLY'||env.CISNE_HML_PROCUREMENT_WRITE!=='DISABLED'||
  env.CISNE_HML_FLEET_WRITE!=='DISABLED'||env.CISNE_HML_INVENTORY_WRITE!=='DISABLED'||
  env.CISNE_HML_FINANCE_WRITE!=='DISABLED')throw Error('NO_GO:READER_IS_NOT_FAIL_CLOSED');
 // The SHA in a release verdict must be attested by the deployed application,
 // not merely copied from a runner variable. Reject redirects/mismatch closed.
 const verifiedSha=await assertDeployedRelease(env.CISNE_HML_EXPECT_SHA);
 pool=new Pool({connectionString:env.DATABASE_URL,max:1,connectionTimeoutMillis:10000});db=await pool.connect();
 await db.query('SET default_transaction_read_only=on');assert.equal((await sql('SELECT current_setting($1) AS v',['default_transaction_read_only']))[0].v,'on');
 for(const role of ['ownerA','ownerB','employee'])await signin(role);
 // Six independent requests have disjoint read-only queries; execute concurrently.
 const jobs=[frontA,frontB,frontC,frontD,frontE,frontF];
 const results=await Promise.allSettled(jobs.map(job=>job()));
 for(let i=0;i<results.length;i++)if(results[i].status==='rejected'){
  failed=true;console.log('CISNE_HML_RBAC_PERF_FAIL '+JSON.stringify({runId,front:'ABCDEF'[i],error:String(results[i].reason).slice(0,240)}));
 }
 console.log('CISNE_HML_RBAC_PERF_VERDICT '+JSON.stringify({runId,verifiedSha,mode:'SIGNED_API_AND_PG_READ_ONLY_PARALLEL',
  fronts:Object.fromEntries(Object.entries(checks).map(([f,c])=>[f,{approved:c.length,failed:results['ABCDEF'.indexOf(f)].status==='rejected'?1:0}])),
  result:failed?'PARCIAL':'APROVADO',samples}));
}catch(e){failed=true;console.log('CISNE_HML_RBAC_PERF_FAIL '+JSON.stringify({runId,error:String(e).slice(0,250)}));}
finally{if(db){await db.query('RESET default_transaction_read_only').catch(()=>{});db.release();}if(pool)await pool.end().catch(()=>{});if(failed)process.exitCode=1;}
