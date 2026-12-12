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
 // Fresh HML receipt correlations observed on 09/12/2026 after reviewed
 // deployment d69c316f. A receipt is a candidate, never a terminal PASS;
 // only the real signed ERP endpoint and Inngest engine can confirm COMPLETED.
 {clientId:'2bcc0427-db23-4818-84a6-8e30d18706d0',
  erpEventId:'6b6a87a9-3c7c-4c90-b830-3f7ee4a04ca7',
  runId:'01M9E946RC1DHQHT7M31VCWSMY'},
 {clientId:'2bcc0427-db23-4818-84a6-8e30d18706d0',
  erpEventId:'a821c922-7457-48f5-9eec-2dcfa48acb9b',
  runId:'01M9E9E9TGA2TNPP0VST00NDYR'},
 {clientId:'20d788a4-a112-4c1f-a081-402e957be642',
  erpEventId:'1ef54957-c413-4881-b080-2aad279d88df',
  runId:'01M9E9QCCNRGNRTZD9EAFKPRCQ'},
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
    expect(body.result.functionId).toMatch(/^(?:15a9e3d9-9d43-537c-ac2e-e8f73f86c371|(?:[A-Za-z0-9_-]+-)?cisne-account-sync-receipt)$/);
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


test('REL-10 HML: revoked/publicly guessed synthetic owner credentials cannot open a session',async({browser})=>{
 const ctx=await browser.newContext();
 try{
  const ready=await ctx.request.get(base+'/api/health/ready',{timeout:20000});
  expect(ready.status()).toBe(200);
  expect((await ready.json()).deploymentSha).toBe(expectedSha);
  const status=await ctx.request.get(base+'/api/auth/staging-login',{timeout:20000});
  expect(status.status()).toBe(200);
  expect((await status.json()).syntheticOwnerLoginEnabled).toBe(true);
  // These are synthetic HML tenant locators, not authentication material.
  const tenantIds=[
   'ffd830fe-1019-419d-9293-a1987f3fa4dd',
   '3745e920-672b-4a28-b0a2-a77bd0a682a2',
  ];
  for(const tenantId of tenantIds){
   const badProof=randomUUID()+randomUUID();
   const denied=await ctx.request.post(base+'/api/auth/staging-login',{
    headers:{Origin:base},
    data:{login:'s30-synthetic-owner',tenantId,proof:badProof},
    timeout:20000,
   });
   expect(denied.status(),'Unexpected synthetic login success for a guessed credential').toBe(401);
   const session=await ctx.request.get(base+'/api/auth/staging-login');
   expect(session.status()).toBe(200);
   expect((await session.json()).authenticated).toBe(false);
  }
  evidence.push({id:'REL-10-HML-SYNTHETIC-AUTH-NEGATIVE',result:'PASS',
   applicationSha:expectedSha,environment:'homologation',
   testedTenantCount:tenantIds.length,invalidCredentialsDenied:true,
   sessionIssued:false,credentialsRecorded:false});
 }finally{await ctx.close();}
});
