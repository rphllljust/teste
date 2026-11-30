#!/usr/bin/env node
/**
 * Protected, read-only HML acceptance. Requires three INDEPENDENT authenticated
 * users (two controllers, one assigned field employee) and a persisted business
 * fixture. Deliberately refuses a shared staging login or absent credentials.
 *
 * Never sends synthetic mutations to Railway staging, prints identities,
 * secrets, tokens, customer data, request bodies or dossier document contents.
 */
import assert from 'node:assert/strict';

const base='https://cisne-web-staging-staging.up.railway.app';
const env=process.env;
if(env.CI!=='true'||env.CISNE_HML_INDIVIDUAL_UAT_REQUIRED!=='1')
 throw Error('NO_GO: this strict UAT probe may only run in an explicit protected CI job');
const ids=[
 {role:'ownerA',login:env.CISNE_HML_OWNER_A_LOGIN,pass:env.CISNE_HML_OWNER_A_PASSPHRASE},
 {role:'ownerB',login:env.CISNE_HML_OWNER_B_LOGIN,pass:env.CISNE_HML_OWNER_B_PASSPHRASE},
 {role:'employee',login:env.CISNE_HML_EMPLOYEE_LOGIN,pass:env.CISNE_HML_EMPLOYEE_PASSPHRASE},
];
if(ids.some(x=>typeof x.login!=='string'||x.login.length<3||
 typeof x.pass!=='string'||x.pass.length<32)||
 new Set(ids.map(x=>x.login)).size!==3)
 throw Error('NO_GO: three distinct fully provisioned user credentials are mandatory');
const tenantId=env.CISNE_HML_UAT_TENANT_ID||'';
const needId=env.CISNE_HML_UAT_NEED_ID||'';
const foreignTenantId=env.CISNE_HML_UAT_FOREIGN_TENANT_ID||'';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
if(!uuid.test(tenantId)||!uuid.test(needId)||!uuid.test(foreignTenantId)||foreignTenantId===tenantId)
 throw Error('NO_GO: an approved tenant, distinct foreign tenant and persisted service-need fixture must be supplied');
const publicLogin=await fetch(base+'/api/auth/staging-login',{cache:'no-store'});
assert.equal(publicLogin.status,200,'staging session availability');
const config=await publicLogin.json();
assert.equal(config.authMode,'individual',
 'NO_GO: shared staging identity cannot prove segregation of owners and employee');
const sessions=[];
const get=async(cookie,path)=>fetch(base+path,{
 headers:{Cookie:cookie,Accept:'application/json'},cache:'no-store',
 signal:AbortSignal.timeout(20000),
});
for(const x of ids){
 const response=await fetch(base+'/api/auth/staging-login',{
  method:'POST',headers:{Origin:base,'Content-Type':'application/json',Accept:'application/json'},
  body:JSON.stringify({login:x.login,passphrase:x.pass}),
  cache:'no-store',signal:AbortSignal.timeout(20000),
 });
 assert.equal(response.status,200,'NO_GO: distinct '+x.role+' login failed');
 const cookie=response.headers.get('set-cookie')||'';
 const token=cookie.match(/(?:^|\s)(__Host-cisne_staging=[^;]+)/)?.[1];
 assert.ok(token,'NO_GO: personal HttpOnly staging cookie absent');
 assert.match(cookie,/HttpOnly/i,'personal cookie must be HttpOnly');
 assert.match(cookie,/Secure/i,'personal cookie must be Secure');
 const verified=await get(token,'/api/auth/staging-login');
 assert.equal(verified.status,200);
 const verification=await verified.json();
 assert.equal(verification.authenticated,true,'HML identity must be HMAC verified');
 assert.match(verification.personaProof||'',/^[a-f0-9]{64}$/,
  'NO_GO: personal identity server proof absent');
 const tenant=await get(token,'/api/enterprise/tenants');
 assert.equal(tenant.status,200,'enterprise membership must resolve');
 const membership=await tenant.json();
 assert.ok(Array.isArray(membership.items),'tenant list unavailable');
 const target=membership.items.find(y=>y.id===tenantId);
 assert.ok(target,'NO_GO: user is not an active member of the target enterprise');
 assert.equal(target.role,x.role==='employee'?'operator':'owner',
  'NO_GO: role is not independently assigned as required');
 sessions.push({role:x.role,cookie:token,personaProof:verification.personaProof});
 console.log('HML_SIGNED_PERSONA '+x.role+' authenticated=PASS membership=PASS');
}
assert.equal(new Set(sessions.map(x=>x.cookie)).size,3,'NO_GO: sessions are not independent');
assert.equal(new Set(sessions.map(x=>x.personaProof)).size,3,
 'NO_GO: three distinct login handles do not prove three distinct actors');
// Tenant isolation is a runtime security requirement, not a promise made by CI.
for(const x of sessions){
 const foreign=await get(x.cookie,'/api/enterprise/tenants/'+foreignTenantId+'/service-needs/readiness');
 assert.ok(foreign.status===403||foreign.status===404,
  'NO_GO: foreign enterprise data must not be readable by '+x.role);
}
console.log('HML_SIGNED_TENANT_ISOLATION three_personas=PASS foreign_tenant_denied=PASS');
const ownerPaths='/api/enterprise/tenants/'+tenantId;
for(const x of sessions.filter(s=>s.role!=='employee')){
 const readiness=await get(x.cookie,ownerPaths+'/service-needs/readiness');
 assert.equal(readiness.status,200,'owner readiness must be accessible');
 const proof=await readiness.json();
 assert.equal(proof.status,'READY_FOR_PERSONAL_UAT',
  'NO_GO: individual owners, employee links or posting rules still incomplete');
 const journey=await get(x.cookie,ownerPaths+'/service-needs/'+needId+'/enterprise-journey');
 assert.equal(journey.status,200,'real persisted journey must be readable by both owners');
 const flow=await journey.json();
 assert.equal(flow.steps?.length,26,'NO_GO: 26 stage integrated factual journey unavailable');
 assert.equal(flow.goDecision,'PENDING_HUMAN_ACCEPTANCE',
  'automated inspection cannot grant human business acceptance');
 assert.equal(flow.readOnly,true,'review must not mutate enterprise source documents');
 assert.ok(Number.isInteger(flow.summary?.required)&&flow.summary.required>0);
 console.log('HML_SIGNED_OWNER_AUDIT '+x.role+' 26_stage=PASS readiness=PASS human_signoff=PENDING');
}
const employee=sessions.find(x=>x.role==='employee');
const ownerOnly=await get(employee.cookie,ownerPaths+'/service-needs/readiness');
assert.equal(ownerOnly.status,403,'field employee must not read owner GO/financial controls');
const employeeJourney=await get(employee.cookie,ownerPaths+'/service-needs/'+needId+'/enterprise-journey');
assert.equal(employeeJourney.status,403,'employee must not read commercial/cash global worklist');
const inbox=await get(employee.cookie,ownerPaths+'/employee-inbox');
assert.equal(inbox.status,200,'assigned field employee must have operational inbox');
const body=await inbox.json();
assert.ok(Array.isArray(body.items),'employee inbox not persisted');
assert.ok(body.items.some(x=>x.needId===needId||x.id===needId),
 'NO_GO: the authenticated employee is not assigned to the same service need');
console.log('HML_SIGNED_EMPLOYEE employee_inbox=PASS owner_finance_denied=PASS');
console.log('HML_SIGNED_UAT_VERDICT THREE_PERSONA_READ_ONLY_PROOF_COMPLETE; HUMAN_16_STEP_ACCEPTANCE_STILL_REQUIRED');
