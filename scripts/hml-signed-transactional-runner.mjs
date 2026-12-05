#!/usr/bin/env node
/**
 * CISNE staging-only signed UAT executor.
 * No secrets, cookies, requests, personal identifiers, or customer data in logs.
 * SQL used here is READ ONLY; business facts may only be created through signed HTTP APIs.
 * The separate Railway cron job runs this from an ephemeral deployment, not app startup.
 */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {assertDeployedRelease} from './hml-assert-deployed-sha.mjs';

const base='https://cisne-web-staging-staging.up.railway.app';
const env=process.env;
const runId='CISNE-HML-'+new Date().toISOString().slice(0,10).replaceAll('-','')+'-'+randomUUID().slice(0,8);
const verdicts=[];
const evidence=[];
const sqlEvidence=[];
let pg=null;
let pool=null;
const stop=(code)=>{throw Error('NO_GO:'+code);};
const step=(name,status,detail='')=>{
  verdicts.push({step:name,status,detail});
  console.log('CISNE_HML_STEP '+JSON.stringify({runId,step:name,status,detail}));
};
async function sql(query,params=[]){
  const r=await pg.query(query,params);
  sqlEvidence.push({readOnly:true,rows:r.rowCount,queryTag:query.split(/\s+/).slice(0,4).join(' ').slice(0,90)});
  return r.rows;
}
async function call(role,method,path,body,expect){
  assert.ok(path.startsWith('/api/'),'No arbitrary remote requests');
  const headers={Accept:'application/json',Origin:base};
  if(role) headers.Cookie=sessions[role]?.cookie||stop('PERSONA_SESSION_MISSING');
  if(body!==undefined) headers['Content-Type']='application/json';
  const response=await fetch(base+path,{method,headers,redirect:'manual',
    ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(30000)});
  const json=await response.json().catch(()=>({}));
  if(expect!==undefined&&!([expect].flat().includes(response.status)))
    throw Error('HTTP_'+response.status+'_AT_'+path.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/ig,':id')+
      '_EXPECTED_'+expect+'_CODE_'+String(json.code||json.error||'unspecified').slice(0,65));
  return {status:response.status,body:json,headers:response.headers};
}
const sessions={};
const actors=[
 {key:'ownerA',expectedRole:'owner',login:'CISNE_HML_OWNER_A_LOGIN',pass:'CISNE_HML_OWNER_A_PASSPHRASE',actor:'CISNE_HML_OWNER_A_ACTOR_ID'},
 {key:'ownerB',expectedRole:'owner',login:'CISNE_HML_OWNER_B_LOGIN',pass:'CISNE_HML_OWNER_B_PASSPHRASE',actor:'CISNE_HML_OWNER_B_ACTOR_ID'},
 {key:'employee',expectedRole:'operator',login:'CISNE_HML_EMPLOYEE_LOGIN',pass:'CISNE_HML_EMPLOYEE_PASSPHRASE',actor:'CISNE_HML_EMPLOYEE_ACTOR_ID'},
];
try {
  if(env.RAILWAY_ENVIRONMENT_NAME!=='staging'||env.RAILWAY_ENVIRONMENT_ID!=='c241a855-68b7-4d75-a722-b6a42c8581e9'||env.CISNE_STAGING_AUTH_MODE!=='individual')
    stop('UNSAFE_ENVIRONMENT');
  if(env.CISNE_HML_JOB_CONFIRM!=='STAGING_ONLY_SIGNED_UAT')
    stop('EXPLICIT_JOB_CONFIRMATION_REQUIRED');
  if(!env.DATABASE_URL)stop('DATABASE_URL_UNAVAILABLE');
  if(!actors.every(a=>String(env[a.login]||'').length>=3
    && String(env[a.pass]||'').length>=32
    && String(env[a.actor]||'').length>=8))
    stop('THREE_PROTECTED_PERSONAS_UNAVAILABLE');
  if(new Set(actors.map(a=>env[a.actor])).size!==3)stop('PERSONAS_NOT_INDEPENDENT');
  await assertDeployedRelease(env.CISNE_HML_EXPECT_SHA);
 pool=new Pool({connectionString:env.DATABASE_URL,max:1,connectionTimeoutMillis:10000});
  pg=await pool.connect();
  await pg.query('SET default_transaction_read_only = on');
  const db=await sql('SELECT current_database() AS db_name, current_setting($1) AS read_only',
    ['default_transaction_read_only']);
  assert.equal(db[0].read_only,'on');
  step('STAGING_READ_ONLY_SQL','APROVADO','readonly postgres connection');
  const policy=await call(null,'GET','/api/auth/staging-login',undefined,200);
  if(policy.body.authMode!=='individual'||policy.body.configured!==true)stop('PERSONAL_LOGIN_MODE_NOT_READY');
  step('PERSONAL_AUTH_MODE','APROVADO','individual configured=true');
  for(const a of actors){
    const account=await sql('SELECT actor_id,enabled FROM cisne_login_accounts WHERE login_handle=$1',[env[a.login]]);
    if(account.length!==1||account[0].actor_id!==env[a.actor]||account[0].enabled!==true)
      stop(a.key+'_ACCOUNT_NOT_PROVISIONED');
    const login=await call(null,'POST','/api/auth/staging-login',
      {login:env[a.login],passphrase:env[a.pass]},200);
    const cookie=(login.headers.get('set-cookie')||'').split(';')[0];
    if(!/^__Host-cisne_staging=[A-Za-z0-9_.-]+$/.test(cookie))
      stop(a.key+'_COOKIE_INVALID');
    sessions[a.key]={cookie,actor:env[a.actor]};
    const who=await call(a.key,'GET','/api/auth/staging-login',undefined,200);
    if(who.body.authenticated!==true)stop(a.key+'_SESSION_REJECTED');
    step('AUTH_'+a.key,'APROVADO','independent signed cookie and SQL identity');
  }
  const candidates=await sql(
    'SELECT t.id,t.slug FROM enterprise_tenants t '+
    'JOIN enterprise_tenant_memberships a ON a.tenant_id=t.id AND a.actor_id=$1 AND a.role=$4 AND a.status=$6 '+
    'JOIN enterprise_tenant_memberships b ON b.tenant_id=t.id AND b.actor_id=$2 AND b.role=$4 AND b.status=$6 '+
    'JOIN enterprise_tenant_memberships x ON x.tenant_id=t.id AND x.actor_id=$3 AND x.role=$5 AND x.status=$6 '+
    'WHERE t.status=$6 ORDER BY t.id',
    [env.CISNE_HML_OWNER_A_ACTOR_ID,env.CISNE_HML_OWNER_B_ACTOR_ID,
      env.CISNE_HML_EMPLOYEE_ACTOR_ID,'owner','operator','active']);
  const configuredTenant=env.CISNE_HML_UAT_TENANT_ID||'';
  const selected=configuredTenant?candidates.filter(x=>x.id===configuredTenant):candidates;
  if(selected.length!==1)stop('TENANT_AMBIGUOUS_OR_MISSING');
  const tenant=selected[0].id;
  for(const a of actors){
    const ms=await call(a.key,'GET','/api/enterprise/tenants',undefined,200);
    if(!ms.body.items?.some(x=>x.id===tenant&&x.role===a.expectedRole))
      stop(a.key+'_ACTIVE_TENANT_MEMBERSHIP_MISSING');
  }
  step('TENANT_THREE_PERSONA','APROVADO','three distinct actor memberships verified independently by SQL and HTTP');
  const decl=await sql(
    "SELECT count(*)::int AS n FROM cisne_erp_owner_declarations WHERE identity_state='verified' "+
    "AND ((owner_key='abrahim' AND identity_actor_id=$1) OR (owner_key='rafael' AND identity_actor_id=$2))",
    [env.CISNE_HML_OWNER_A_ACTOR_ID,env.CISNE_HML_OWNER_B_ACTOR_ID]);
  if(Number(decl[0]?.n)!==2)stop('TWO_VERIFIED_CONTROLLERS_NOT_READY');
  const assigned=await sql('SELECT count(*)::int AS n FROM svc_employee_links WHERE tenant_id=$1 AND employee_actor_id=$2',
    [tenant,env.CISNE_HML_EMPLOYEE_ACTOR_ID]);
  step('EMPLOYEE_LINK',Number(assigned[0]?.n)>0?'APROVADO':'BLOQUEADO',
    Number(assigned[0]?.n)>0?'existing professional link verified':'no authorized field professional link');
  const denied=await call('employee','GET','/api/enterprise/tenants/'+tenant+'/service-needs/readiness',undefined,403);
  if(denied.status!==403)stop('TENANT_PERMISSION_LEAK');
  step('EMPLOYEE_OWNER_READINESS_DENY','APROVADO','HTTP 403 from independent signed employee');
  if(env.CISNE_HML_JOB_WRITE!=='EXECUTE'){
    step('TRANSACTIONAL_STAGE','BLOQUEADO','safe preflight mode; explicit staging write gate not enabled');
  } else {
    const {runSignedTransactions}=await import('./hml-signed-transactional-write.mjs');
    const result=await runSignedTransactions({call,sql,step,env,runId,tenant});
    const complete=Object.values(result).slice(0,6).every(v=>v===true) &&
      verdicts.some(x=>x.step==='ACCOUNTING_RECONCILED'&&x.status==='APROVADO') &&
      verdicts.some(x=>x.step==='CROSS_TENANT_DENIAL'&&x.status==='APROVADO') &&
      !verdicts.some(x=>x.status==='REPROVADO');
    step('TRANSACTIONAL_STAGE',complete?'APROVADO':'REPROVADO',
      complete?'signed enterprise chain, GL and tenant boundary all verified':'one or more mandatory checks did not pass');
    if(!complete) process.exitCode=1;
  }
  console.log('CISNE_HML_VERDICT '+JSON.stringify({runId,status:verdicts.find(x=>x.step==='TRANSACTIONAL_STAGE')?.status??'NÃO VERIFICADO',
    checked:verdicts.length,sqlReadChecks:sqlEvidence.length,shaVerified:env.CISNE_HML_EXPECT_SHA}));
}catch(error){
  step('FAIL_CLOSED','BLOQUEADO',String(error?.message||error).replaceAll(/https?:\/\/[^ ]+/g,'[endpoint]').slice(0,240));
  console.error('CISNE_HML_VERDICT '+JSON.stringify({runId,status:'BLOQUEADO',checked:verdicts.length,sqlReadChecks:sqlEvidence.length}));
  process.exitCode=1;
}finally{
  if(pg){await pg.query('RESET default_transaction_read_only').catch(()=>{});pg.release();}
  if(pool)await pool.end().catch(()=>{});
}
