import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyBlackBox,anonymousPaths,HML_ORIGIN} from '../scripts/verify-hml-blackbox-integration.mjs';
const response=(path,options={})=>{
 const method=options.method??'GET';
 const root=path.slice(HML_ORIGIN.length);
 const isPublic=['/','/staging-login','/api/health/ready','/api/auth/staging-login'].includes(root);
 const failedOrigin=method!=='GET';
 const status=failedOrigin?403:isPublic?200:403;
 const body=root==='/api/health/ready'?{ready:true}:
  root==='/api/auth/staging-login'?{authMode:'individual',configured:true,authenticated:false}:
  {code:'STAGING_PRIVATE_ACCESS_REQUIRED'};
 return {status,headers:{get:(key)=>key.toLowerCase()==='cache-control'?'no-store':null},
  json:async()=>body,text:async()=>'<title>CISNE</title>Verificando disponibilidade da autenticação individual'};
};
test('black-box integration enumerates every critical ERP domain and protected tenant worklist',()=>{
 assert.ok(anonymousPaths.length>=35);
 for(const term of ['crm','contracts','orders','procurement','finance','bank','accounting','fiscal','service-needs','inventory','assets']){
  assert.ok(anonymousPaths.some(path=>path.includes(term)),term+' boundary absent');
 }
});
test('anonymous cross-domain access, impersonation, forged cookie, login CSRF and mutations are denied',async()=>{
 const result=await verifyBlackBox(response);
 assert.equal(result.status,'PASS');
 assert.equal(result.anonymousRoutes,anonymousPaths.length);
 assert.equal(result.checks.length,anonymousPaths.length+4+3+2+1);
});
test('any private module returning 200 is a release blocker',async()=>{
 await assert.rejects(()=>verifyBlackBox(async(url,opts)=>{
  const result=response(url,opts);
  if(url.endsWith('/api/crm'))result.status=200;
  return result;
 }),/must be denied/);
});
test('unknown source is prohibited, and invalid auth readiness fails closed',async()=>{
 await assert.rejects(()=>verifyBlackBox(response,'https://example.invalid'),/canonical staging/);
 await assert.rejects(()=>verifyBlackBox(async(url,opts)=>{
  const result=response(url,opts);
  if(url.endsWith('/api/auth/staging-login'))result.json=async()=>({authMode:'shared',configured:false,authenticated:false});
  return result;
 }),/never certify shared identity/);
});
