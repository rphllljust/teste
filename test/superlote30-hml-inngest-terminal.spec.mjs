import {test,expect} from 'playwright/test';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const base='https://cisne-erp-hml-homologation.up.railway.app';
const expectedSha=process.env.CISNE_HML_APP_SHA||'';
const dir=process.env.CISNE_HML_EVIDENCE_DIR||'./evidence';
const evidence=[];
test.use({trace:'off',video:'off',screenshot:'off'});
test.afterAll(async()=>{
 await mkdir(dir,{recursive:true});
 await writeFile(join(dir,'evidence.json'),JSON.stringify(evidence,null,2));
});
async function login(ctx,owner){
 const ready=await ctx.request.get(base+'/api/health/ready',{timeout:20000});
 expect(ready.status()).toBe(200);
 const release=await ready.json();
 expect(release.ready).toBe(true);
 expect(release.deploymentSha).toBe(expectedSha);
 const preflight=await ctx.request.get(base+'/api/auth/staging-login');
 expect(preflight.status()).toBe(200);
 const readiness=await preflight.json();
 const mode=readiness.authMode;
 let payload;
 if(['individual','named_shared'].includes(mode)){
  const pass=process.env['CISNE_HML_OWNER_'+owner+'_PASSPHRASE']||
   process.env.CISNE_HML_LOGIN_PASSPHRASE||'';
  expect(pass.length).toBeGreaterThanOrEqual(mode==='individual'?32:24);
  payload={
   login:process.env['CISNE_HML_OWNER_'+owner+'_LOGIN']||
    (owner==='B'?'rafael':'abrahim'),passphrase:pass};
 }else if(readiness.syntheticOwnerLoginEnabled===true){
  const tenants=(process.env.CISNE_HML_NEXTCRM_ISOLATED_TENANT_IDS||'')
   .split(',').map(x=>x.trim()).filter(Boolean);
  expect(tenants).toHaveLength(2);
  const proof=process.env.CISNE_HML_S30_SYNTHETIC_SESSION_CONFIRM||'';
  expect(proof.length).toBeGreaterThanOrEqual(32);
  payload={login:'s30-synthetic-owner',tenantId:tenants[owner==='A'?0:1],proof};
 }else{
  const pass=process.env.CISNE_HML_LOGIN_PASSPHRASE||'';
  expect(pass.length).toBeGreaterThanOrEqual(24);
  payload={passphrase:pass};
 }
 const response=await ctx.request.post(base+'/api/auth/staging-login',{
  headers:{Origin:base},data:payload,timeout:20000});
 expect(response.status()).toBe(200);
 expect((await response.json()).authenticated).toBe(true);
}
// Authoritative synthetic business IDs previously observed in Railway HML's
// private, HMAC-validated CRM run receipts. These are not CI-created ephemeral runs.
// The test never assumes the owner; it checks both authorized identities and
// demands that the original ERP outbox and CRM mapping are still active.
const minEndedAt=Date.parse(process.env.CISNE_HML_MIN_ENGINE_ENDED_AT||'');
if(!Number.isFinite(minEndedAt)||minEndedAt<Date.parse('2026-12-08T21:44:51Z'))
 throw Error('S30_CURRENT_RELEASE_INNGEST_CUTOFF_REQUIRED');
const knownRuns=[
 // Actual post-deployment 0de967c2 Inngest run IDs extracted from Railway's
 // runtime logs; never substitute an old SUCCESS run to certify this release.
 {clientId:'f8d59fdd-41e6-4dc0-ba13-ec82a8beeebc',
  erpEventId:'c4371e49-7e63-4d7e-8586-9a16900b018e',
  runId:'01M9BT96CXWBZ8025PKQP43398'},
 {clientId:'1c41ae1c-b64c-46c9-9d42-5a69beb4589f',
  erpEventId:'1de228c5-6eaa-4bc3-885a-42aecbbae6ea',
  runId:'01M9BT6T385XVXJBWTWDQ9H7H3'},
 {clientId:'d43bcf6c-8433-4bcb-8b83-ebea26312a6f',
  erpEventId:'f931db25-4e6f-46b7-bff1-d9b10cb65e4c',
  runId:'01M98SRRTZ3VP8EFHT2ZWZKPFA'},
 {clientId:'d43bcf6c-8433-4bcb-8b83-ebea26312a6f',
  erpEventId:'a273c65e-0fda-43c6-a0f4-8df0908eb1a6',
  runId:'01M98T29B5FREEQG2M6RBYAKAT'},
 {clientId:'7949a35c-133c-4f95-b83d-bd89a3bb7769',
  erpEventId:'10ff3091-e922-4a1d-87c6-79b90051e63b',
  runId:'01M98QEYAQXRPZCGPTD4P5FXD2'},
 {clientId:'b4ad1570-a3df-49df-9c9f-b4499bb157bc',
  erpEventId:'71199020-e40b-455c-b696-202a11fe5e15',
  runId:'01M98ES0838Z2N5ASW5CPYRG0C'},
 {clientId:'5c57ac50-c20e-4115-a56d-63124300a197',
  erpEventId:'d463081c-6075-4a97-8be7-42cc836423c2',
  runId:'01M98ERZA1XQE76SCA7GMTYQVG'},
 {clientId:'3c970b34-17de-42da-8b30-1ea2fc8006f3',
  erpEventId:'af49afb4-fa00-45cd-8d92-423b61f43414',
  runId:'01M98ERZ612EM8ABTRWE3Q9FDA'},
];
const runUrl=f=>base+'/api/clients/'+f.clientId+'/nextcrm/runs?erpEventId='+
 encodeURIComponent(f.erpEventId)+'&runId='+encodeURIComponent(f.runId);
function safeCode(body){
 return typeof body?.code==='string'&&
  /^(?:INNGEST_[A-Z_]{3,80}|NOT_FOUND|DEPENDENCY_UNAVAILABLE)$/.test(body.code)
  ?body.code:'UNSPECIFIED';
}
test('S30 ASYNC-05 REL-09 | read persisted real HML run and deny foreign owner',async({browser})=>{
 test.setTimeout(3*60*1000);
 const sessions={A:await browser.newContext(),B:await browser.newContext()};
 const observed=[];
 try{
  await login(sessions.A,'A');
  await login(sessions.B,'B');
  let verified=null;
  for(const f of knownRuns){
   for(const owner of ['A','B']){
    const ctx=sessions[owner];
    const mappingResp=await ctx.request.get(base+'/api/clients/'+f.clientId+'/nextcrm',{timeout:18000});
    const mapping=mappingResp.status()===200?await mappingResp.json():null;
    const resp=await ctx.request.get(runUrl(f),{timeout:18000});
    const body=await resp.json().catch(()=>({}));
    const summary={owner,clientId:f.clientId,runId:f.runId,http:resp.status(),
     code:resp.status()===200?'VERIFIED':safeCode(body),
     mapped:mapping?.mapped===true,
     outboxStatus:mapping?.sync?.status||'unavailable'};
    observed.push(summary);
    console.log('S30 HML terminal read-only evidence',JSON.stringify(summary));
    if(resp.status()===404)continue;
    if(resp.status()!==200)continue;
    expect(body.result).toMatchObject({erpEventId:f.erpEventId,
     runId:f.runId,status:'COMPLETED',terminalSuccess:true,
     eventVerified:true,source:'inngest-homologation-engine'});
    expect(mapping?.mapped).toBe(true);
    expect(Date.parse(body.result.endedAt)).toBeGreaterThanOrEqual(minEndedAt);
    expect(typeof body.result.functionId).toBe('string');
    const repeat=await ctx.request.get(runUrl(f),{timeout:18000});
    expect(repeat.status()).toBe(200);
    const again=await repeat.json();
    expect(again.result).toMatchObject({runId:f.runId,status:'COMPLETED',
     endedAt:body.result.endedAt,terminalSuccess:true,eventVerified:true});
    const other=owner==='A'?'B':'A';
    const denied=await sessions[other].request.get(runUrl(f),{timeout:18000});
    expect(denied.status()).toBe(404);
    const forged=await ctx.request.get(runUrl({...f,erpEventId:randomUUID()}),{timeout:18000});
    expect(forged.status()).toBe(404);
    verified={...f,owner,requirePostDeployCompletion:true,
     minEndedAt:new Date(minEndedAt).toISOString(),functionId:body.result.functionId,
     endedAt:body.result.endedAt,engineEventId:body.result.engineEventId,
     foreignOwnerDenied:404,forgedEventDenied:404,repeatTerminal:true};
    break;
   }
   if(verified)break;
  }
  evidence.push({id:'ASYNC-05-REL-09',result:verified?'PASS':'NOT_PROVEN',
   applicationSha:expectedSha,environment:'homologation',observed,verified});
  expect(verified,
   'No independently proven Inngest terminal run in Railway HML; refusing PASS: '+JSON.stringify(observed)
  ).not.toBeNull();
 }finally{
  await sessions.A.close();
  await sessions.B.close();
 }
});
