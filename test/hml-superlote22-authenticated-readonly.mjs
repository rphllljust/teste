#!/usr/bin/env node
/**
 * Superlote 22 — authenticated, HTTP-only, read-only staging acceptance.
 * Uses GitHub Actions secrets; no browser, no SQL and no business mutation.
 * Never outputs credentials, session cookies, actor IDs, tenant IDs or response bodies.
 */
import assert from 'node:assert/strict';
import { anonymousPaths } from '../scripts/verify-hml-blackbox-integration.mjs';
import { assertDeployedRelease } from '../scripts/hml-assert-deployed-sha.mjs';

const BASE='https://cisne-web-staging-staging.up.railway.app';
const EXPECTED_SHA=process.env.CISNE_HML_EXPECT_SHA;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const identities=[
  {key:'ownerA',role:'owner',login:'CISNE_HML_OWNER_A_LOGIN',pass:'CISNE_HML_OWNER_A_PASSPHRASE'},
  {key:'ownerB',role:'owner',login:'CISNE_HML_OWNER_B_LOGIN',pass:'CISNE_HML_OWNER_B_PASSPHRASE'},
  {key:'employee',role:'operator',login:'CISNE_HML_EMPLOYEE_LOGIN',pass:'CISNE_HML_EMPLOYEE_PASSPHRASE'},
];
const verdicts=[];
const issue=(domain,result,status)=>{verdicts.push({domain,result,status});console.log('CISNE_SIGNED_HML '+JSON.stringify({domain,result,status}));};
function requiredEnv(){
  assert.equal(process.env.CI,'true','NO_GO: execute only in CI');
  assert.equal(process.env.CISNE_HML_SIGNED_READONLY_CONFIRM,'SIGNED_READONLY_STAGING_ONLY');
  assert.match(EXPECTED_SHA||'',/^[0-9a-f]{40}$/i,'NO_GO: deployed SHA not configured');
  const logins=identities.map(i=>process.env[i.login]||'');
  assert.ok(identities.every(i=>process.env[i.login]?.length>=3&&process.env[i.pass]?.length>=32),
    'NO_GO: GitHub Actions does not have all three staging persona credentials');
  assert.equal(new Set(logins).size,3,'NO_GO: personal logins must be distinct');
}
const get=async(cookie,path)=>{
  assert.ok(path.startsWith('/api/'),'only local API routes are allowed');
  const response=await fetch(BASE+path,{
    method:'GET',redirect:'manual',signal:AbortSignal.timeout(20000),
    headers:{Accept:'application/json',Cookie:cookie},cache:'no-store',
  });
  const contentType=response.headers.get('content-type')||'';
  const json=contentType.includes('json')?await response.json().catch(()=>null):null;
  return {status:response.status,json};
};
async function login(who){
  const response=await fetch(BASE+'/api/auth/staging-login',{
    method:'POST',redirect:'manual',signal:AbortSignal.timeout(20000),
    headers:{Origin:BASE,'Content-Type':'application/json',Accept:'application/json'},
    body:JSON.stringify({login:process.env[who.login],passphrase:process.env[who.pass]}),
  });
  assert.equal(response.status,200,'NO_GO: personal login for '+who.key+' returned HTTP '+response.status);
  const cookie=(response.headers.get('set-cookie')||'').split(';')[0];
  assert.match(cookie,/^__Host-cisne_staging=[A-Za-z0-9_.-]+$/,
    'NO_GO: signed secure session missing for '+who.key);
  const state=await get(cookie,'/api/auth/staging-login');
  assert.equal(state.status,200);
  assert.equal(state.json?.authenticated,true,'NO_GO: signed session not accepted');
  issue(who.key+'/signed-session','APROVADO',200);
  return cookie;
}
async function run(){
  requiredEnv();
  // Bind every authenticated acceptance result to the immutable deployed SHA.
  await assertDeployedRelease(EXPECTED_SHA);
  issue('deployed-release-sha','APROVADO',200);
  const policy=await get('','/api/auth/staging-login');
  assert.equal(policy.status,200);
  assert.equal(policy.json?.configured,true);
  assert.equal(policy.json?.authMode,'individual');
  const sessions={};
  for(const who of identities)sessions[who.key]=await login(who);
  assert.equal(new Set(Object.values(sessions)).size,3,'NO_GO: signed sessions not independent');
  issue('three-independent-personas','APROVADO',200);
  const memberships={};
  for(const who of identities){
    const result=await get(sessions[who.key],'/api/enterprise/tenants');
    assert.equal(result.status,200);
    assert.ok(Array.isArray(result.json?.items),'No tenant membership list');
    memberships[who.key]=result.json.items.filter(x=>x.role===who.role);
    issue(who.key+'/tenant-memberships',memberships[who.key].length?'APROVADO':'BLOQUEADO',200);
  }
  const ownerAIds=new Set(memberships.ownerA.map(x=>x.id));
  const ownerBIds=new Set(memberships.ownerB.map(x=>x.id));
  const employeeIds=new Set(memberships.employee.map(x=>x.id));
  const common=[...ownerAIds].filter(id=>ownerBIds.has(id)&&employeeIds.has(id)&&UUID.test(id));
  const configured=process.env.CISNE_HML_UAT_TENANT_ID||process.env.CISNE_HML_TENANT_ID||'';
  const tenantId=configured?common.find(x=>x===configured):common.length===1?common[0]:null;
  if(!tenantId)issue('common-authorized-tenant','BLOQUEADO',0);
  else issue('common-authorized-tenant','APROVADO',200);
  const core=anonymousPaths.filter(p=>!p.includes('/enterprise/tenants/11111111'));
  const tenantPaths=tenantId?[
    '/api/enterprise/tenants/'+tenantId+'/service-needs',
    '/api/enterprise/tenants/'+tenantId+'/service-needs/control-tower',
    '/api/enterprise/tenants/'+tenantId+'/service-needs/readiness',
    '/api/enterprise/tenants/'+tenantId+'/members',
  ]:[];
  // Two owners execute independent, bounded read-only scans. No record contents are logged.
  for(const who of identities.filter(x=>x.role==='owner')){
    const paths=[...core,...tenantPaths];
    for(let offset=0;offset<paths.length;offset+=4){
      await Promise.all(paths.slice(offset,offset+4).map(async path=>{
        const domain=who.key+'/'+path.replaceAll(tenantId||'NO_TENANT_ID',':tenant');
        try{
          const res=await get(sessions[who.key],path);
          issue(domain,res.status===200&&res.json!==null?'APROVADO':'REPROVADO',res.status);
        }catch(e){
          issue(domain,'REPROVADO',0);
        }
      }));
    }
  }
  if(tenantId){
    for(const [label,path,expected] of [
      ['employee-inbox','/api/enterprise/tenants/'+tenantId+'/employee-inbox',200],
      ['employee-readiness-denied','/api/enterprise/tenants/'+tenantId+'/service-needs/readiness',403],
      ['employee-control-tower-denied','/api/enterprise/tenants/'+tenantId+'/service-needs/control-tower',403],
    ]){
      const res=await get(sessions.employee,path);
      issue(label,res.status===expected?'APROVADO':'REPROVADO',res.status);
    }
  }
  const approved=verdicts.filter(x=>x.result==='APROVADO').length;
  const failures=verdicts.filter(x=>x.result==='REPROVADO').length;
  const blocked=verdicts.filter(x=>x.result==='BLOQUEADO').length;
  console.log('CISNE_SIGNED_HML_VERDICT '+JSON.stringify({
    deployedShaRequired:EXPECTED_SHA,checks:verdicts.length,approved,failures,blocked,
    mode:'SIGNED_HTTP_READ_ONLY',businessMutations:0,
    result:failures?'REPROVADO':blocked?'BLOQUEADO':'APROVADO',
  }));
  if(failures||blocked)process.exitCode=1;
}
run().catch(error=>{
  // Deliberately only log local, fixed error descriptions: never log request payloads or responses.
  console.error('CISNE_SIGNED_HML_NO_GO',String(error?.message||'unknown').slice(0,160));
  process.exitCode=1;
});
