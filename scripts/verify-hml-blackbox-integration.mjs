#!/usr/bin/env node
// CISNE HML black-box, non-privileged, no test credentials and no business writes.
// Fixed HTTPS hostname: never follow redirects to other environments.
import assert from 'node:assert/strict';

export const HML_ORIGIN='https://cisne-web-staging-staging.up.railway.app';
export const anonymousPaths=[
 '/api/crm','/api/clients','/api/proposals','/api/contracts',
 '/api/orders','/api/operation?kind=measurements',
 '/api/enterprise/tenants','/api/enterprise/operations',
 '/api/enterprise/exceptions','/api/enterprise/transaction-integrity',
 '/api/enterprise/procure-to-pay/portfolio',
 '/api/inventory','/api/procurement','/api/purchase-orders',
 '/api/finance/workspace','/api/finance/billing','/api/finance/aging',
 '/api/finance/payment-runs','/api/finance/collections','/api/workflow/approvals',
 '/api/bank/statements','/api/accounting/journals',
 '/api/accounting/ledger','/api/accounting/reconciliation',
 '/api/fiscal/documents','/api/resources/allocations',
 '/api/controlling/project-costs','/api/controlling/income-statement',
 '/api/professionals','/api/assets','/api/treasury','/api/mrp',
 '/api/enterprise/tenants/11111111-1111-4111-8111-111111111111/service-needs',
 '/api/enterprise/tenants/11111111-1111-4111-8111-111111111111/service-needs/control-tower',
 '/api/enterprise/tenants/11111111-1111-4111-8111-111111111111/service-needs/readiness',
 '/api/enterprise/tenants/11111111-1111-4111-8111-111111111111/members',
];
const safeFetch=(fetcher,url,opts={})=>fetcher(url,{
 redirect:'error',cache:'no-store',signal:AbortSignal.timeout(18000),
 ...opts,
});
function noCache(response,label){
 assert.match(response.headers.get('cache-control')??'',/no-store/i,
  label+' must never be cached');
}
export async function verifyBlackBox(fetcher=fetch,origin=HML_ORIGIN){
 const target=new URL(origin);
 assert.equal(target.origin,HML_ORIGIN,'black-box target must be canonical staging');
 assert.equal(target.pathname,'/','no custom target path');
 assert.equal(target.search,'','no custom target parameters');
 const observations=[];
 const basic=[
  {path:'/',kind:'shell'},
  {path:'/staging-login',kind:'login'},
  {path:'/api/health/ready',kind:'health'},
  {path:'/api/auth/staging-login',kind:'auth'},
 ];
 for(const item of basic){
  const response=await safeFetch(fetcher,origin+item.path,{method:'GET'});
  assert.equal(response.status,200,item.path+' must be reachable');
  // Public HTML shells have no private data and may use normal CDN caching.
  // All sensitive JSON endpoints must remain explicitly non-cacheable.
  if(item.kind==='health'||item.kind==='auth')noCache(response,item.path);
  if(item.kind==='health'){
   const data=await response.json();
   assert.equal(data.ready,true,'schema readiness must be real');
  }else if(item.kind==='auth'){
   const data=await response.json();
   assert.equal(data.authMode,'individual','never certify shared identity');
   assert.equal(data.configured,true,'individual credentials must be provisioned');
   assert.equal(data.authenticated,false,'anonymous HML client must not receive a session');
   assert.equal(response.headers.get('set-cookie'),null,'public auth status cannot create sessions');
  }else{
   const html=await response.text();
   assert.match(html,/(?:Cisne|CISNE)/i,'CISNE shell branding');
   if(item.kind==='login')assert.match(html,/Verificando disponibilidade da autenticação individual/,
    'SSR must never claim individual mode disabled before auth readiness');
  }
  observations.push({method:'GET',path:item.path,status:response.status});
 }
 // Bounded concurrency: do not load-test or create any resource in staging.
 for(let start=0;start<anonymousPaths.length;start+=5){
  const chunk=anonymousPaths.slice(start,start+5);
  const checks=await Promise.all(chunk.map(async path=>{
   const response=await safeFetch(fetcher,origin+path,{method:'GET',
    headers:{accept:'application/json'}});
   assert.equal(response.status,403,path+' must be denied without a signed cookie');
   noCache(response,path);
   const body=await response.json();
   assert.equal(body.code,'STAGING_PRIVATE_ACCESS_REQUIRED',
    path+' must fail at the authenticated boundary, not deep in its handler');
   return {method:'GET',path,status:response.status};
  }));
  observations.push(...checks);
 }
 const spoofChecks=[
  {kind:'identity-header',path:'/api/crm',
   headers:{'oai-authenticated-user-id':'synthetic-privileged-owner','x-cisne-actor-id':'synthetic-privileged-owner'}},
  {kind:'forged-cookie',path:'/api/finance/workspace',
   headers:{cookie:'__Host-cisne_staging=eyJ2IjoyfQ.bogus'}},
  {kind:'bearer-header',path:'/api/accounting/ledger',
   headers:{authorization:'Bearer synthetic-invalid-token'}},
 ];
 for(const probe of spoofChecks){
  const response=await safeFetch(fetcher,origin+probe.path,{method:'GET',headers:probe.headers});
  assert.equal(response.status,403,probe.kind+' must not authenticate');
  noCache(response,probe.kind);
  observations.push({method:'GET',path:probe.path,attack:probe.kind,status:response.status});
 }
 // The following calls are rejected before any credentials or business mutations
 // are processed: no user accounts are tested, locked, or provisioned.
 for(const method of ['POST','DELETE']){
  const response=await safeFetch(fetcher,origin+'/api/auth/staging-login',{
   method,headers:{Origin:'https://unauthorized.example','Content-Type':'application/json'},
   ...(method==='POST'?{body:'{}'}:{}),
  });
  assert.equal(response.status,403,method+' foreign-origin login action must be forbidden');
  noCache(response,method+' invalid-origin login');
  observations.push({method,path:'/api/auth/staging-login',attack:'foreign-origin',status:response.status});
 }
 const mutation=await safeFetch(fetcher,origin+'/api/crm',{
  method:'POST',headers:{Origin:origin,'Content-Type':'application/json',
   'oai-authenticated-user-id':'synthetic-spoof'},
  body:'{}',
 });
 assert.equal(mutation.status,403,'anonymous mutation cannot reach even payload validation');
 noCache(mutation,'anonymous mutation');
 observations.push({method:'POST',path:'/api/crm',attack:'anonymous-invalid-payload',status:mutation.status});
 return {status:'PASS',checks:observations,anonymousRoutes:anonymousPaths.length};
}
if(process.argv[1]&&import.meta.url===new URL('file://'+process.argv[1]).href){
 verifyBlackBox().then(report=>{
  for(const row of report.checks)console.log('HML_BLACKBOX_PASS '+row.method+' '+row.path+' '+row.status+(row.attack?' '+row.attack:''));
  console.log('HML_BLACKBOX_SUMMARY PASS routes='+report.anonymousRoutes+' checks='+report.checks.length);
 }).catch(error=>{
  console.error('HML_BLACKBOX_NO_GO',error instanceof Error?error.message:'unknown failure');
  process.exitCode=1;
 });
}
