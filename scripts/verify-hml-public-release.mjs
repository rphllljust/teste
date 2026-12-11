#!/usr/bin/env node
/**
 * STRICTLY read-only public gate. Requires no credentials and cannot create
 * or modify business documents. Only the canonical HML HTTPS host is allowed.
 */
export const HML_ORIGIN='https://cisne-web-staging-staging.up.railway.app';
const checks=[
 {path:'/',status:200,kind:'html'},
 {path:'/api/health/ready',status:200,kind:'ready'},
 {path:'/api/auth/staging-login',status:200,kind:'auth'},
 {path:'/api/crm',status:403,kind:'denied'},
 {path:'/api/orders',status:403,kind:'denied'},
 {path:'/api/enterprise/tenants',status:403,kind:'denied'},
 {path:'/api/finance/workspace',status:403,kind:'denied'},
 {path:'/api/accounting/journals',status:403,kind:'denied'},
];
export async function checkPublicHml(fetcher=fetch,origin=HML_ORIGIN,expectedSha=process.env.CISNE_HML_EXPECT_SHA||null){
 if(expectedSha!==null&&!/^[0-9a-f]{40}$/i.test(expectedSha))throw Error('HML_PROBE_INVALID_EXPECTED_SHA');
 const target=new URL(origin);
 if(target.origin!==HML_ORIGIN||target.pathname!=='/'||target.search||target.hash||
    target.username||target.password)throw Error('HML_PROBE_INVALID_TARGET');
 const results=[];
 for(const item of checks){
  const response=await fetcher(HML_ORIGIN+item.path,{
   method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000),
   headers:{accept:'application/json,text/html'},
  });
  if(response.status!==item.status)throw Error(
   `HML_PROBE_FAILED ${item.path} expected=${item.status} observed=${response.status}`);
  if(item.kind==='ready'){
   const body=await response.json();
   if(body?.ready!==true)throw Error('HML_PROBE_SCHEMA_NOT_READY');
   if(expectedSha!==null&&body?.deploymentSha!==expectedSha.toLowerCase())
    throw Error('HML_PROBE_SHA_MISMATCH');
  }
  if(item.kind==='auth'){
   const body=await response.json();
   if(body?.configured!==true||body?.authMode!=='individual')
    throw Error('HML_PROBE_INDIVIDUAL_AUTH_NOT_READY');
  }
  results.push({path:item.path,status:item.status});
 }
 return {ok:true,checks:results,shaVerified:expectedSha!==null};
}
if(process.argv[1]&&import.meta.url===new URL('file://'+process.argv[1]).href){
 checkPublicHml().then(data=>{
  console.log('HML_READ_ONLY_GATE_PASS',JSON.stringify(data));
 }).catch(error=>{
  console.error('HML_READ_ONLY_GATE_NO_GO',error instanceof Error?error.message:'unknown');
  process.exitCode=1;
 });
}
