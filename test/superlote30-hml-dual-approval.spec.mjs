import {test,expect} from 'playwright/test';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const base='https://cisne-erp-hml-homologation.up.railway.app';
const appSha=process.env.CISNE_HML_APP_SHA||'';
const dir=process.env.CISNE_HML_EVIDENCE_DIR||'./evidence';
const proof=[];
const mark=(id,observation)=>proof.push({id,result:'PASS',observation,appSha,environment:'homologation',at:new Date().toISOString()});
test.use({trace:'off',video:'off',screenshot:'off'});
test.afterAll(async()=>{
 await mkdir(dir,{recursive:true});
 await writeFile(join(dir,'evidence.json'),JSON.stringify(proof,null,2));
});
async function login(ctx,owner){
 const health=await ctx.request.get(base+'/api/health/ready',{timeout:20000});
 expect(health.status()).toBe(200);
 const ready=await health.json();
 expect(ready.ready).toBe(true);
 expect(ready.deploymentSha).toBe(appSha);
 const preflight=await ctx.request.get(base+'/api/auth/staging-login');
 expect(preflight.status()).toBe(200);
 const mode=(await preflight.json()).authMode;
 const pass=process.env['CISNE_HML_OWNER_'+owner+'_PASSPHRASE']||
  process.env.CISNE_HML_LOGIN_PASSPHRASE||'';
 expect(pass.length).toBeGreaterThanOrEqual(mode==='individual'?32:24);
 const payload=['named_shared','individual'].includes(mode)?{
  login:process.env['CISNE_HML_OWNER_'+owner+'_LOGIN']||(owner==='A'?'abrahim':'rafael'),
  passphrase:pass,
 }:{passphrase:pass};
 const r=await ctx.request.post(base+'/api/auth/staging-login',{headers:{Origin:base},data:payload});
 expect(r.status()).toBe(200);
 expect((await r.json()).authenticated).toBe(true);
}
const post=(c,path,data)=>c.request.post(base+path,{headers:{Origin:base},data,timeout:45000});
test('S30 SYNC-08/09 | authentic two-owner revoke, deny, countersign, outbox and remote uniqueness',async({browser})=>{
 test.setTimeout(20*60*1000);
 const ownerA=await browser.newContext(),ownerB=await browser.newContext();
 try{
  await login(ownerA,'A');await login(ownerB,'B');
  const clientId=randomUUID(),tag=clientId.slice(0,8);
  const created=await post(ownerB,'/api/clients',{id:clientId,data:{
   legalName:'CISNE S30 DUAL APPROVAL '+tag,tradeName:null,document:null,email:null,phone:null}});
  expect(created.status()).toBe(201);
  let state=null;
  await expect.poll(async()=>{
   const r=await ownerB.request.get(base+'/api/clients/'+clientId+'/nextcrm',{timeout:20000});
   if(r.status()!==200)return false;
   state=await r.json();
   return state.mapped===true && state.sync?.status==='completed' && state.accountCount===1;
  },{timeout:8*60*1000,intervals:[5000,11000,17000]}).toBe(true);
  const accountId=state.mapping.accountId;
  const verifiedAt=new Date(state.mapping.verifiedAt).toISOString();
  const endpoint='/api/clients/'+clientId+'/nextcrm/approvals';
  const revocationKey=randomUUID();
  const revoked=await post(ownerB,endpoint,{
   action:'revoke',key:revocationKey,expectedVerifiedAt:verifiedAt,
   reason:'Revogação sintética para homologação de dupla aprovação'});
  expect(revoked.status()).toBe(200);
  const revokeReceipt=await revoked.json();
  expect(revokeReceipt.state).toBe('revoked');
  expect(revokeReceipt.accountId).toBe(accountId);
  mark('SYNC-08-REVOCATION',{clientId,accountId,revocationKey,http:200});
  const noLink=await ownerB.request.get(base+'/api/clients/'+clientId+'/nextcrm');
  expect(noLink.status()).toBe(200);
  expect((await noLink.json()).mapped).toBe(false);
  const illegal=await ownerB.request.patch(base+'/api/clients/'+clientId+'/nextcrm/profile',{
   headers:{Origin:base},data:{key:randomUUID(),changes:{website:'https://invalid.example'}}});
  expect(illegal.status()).toBe(409);
  mark('SYNC-08-DENY-WHILE-REVOKED',{clientId,profileDeniedHttp:409});
  // An ordinary create request must not resurrect a revoked mapping.
  const recreate=await post(ownerB,'/api/clients/'+clientId+'/nextcrm/profile',{
   key:randomUUID(),changes:{officePhone:'denied'}});
  expect(recreate.status()).toBe(403);
  mark('SYNC-08-DENY-ACCOUNT-CREATE',{clientId,createDeniedHttp:403});
  const approvedKey=randomUUID();
  const approveBody={action:'approve',key:approvedKey,revocationKey,expectedVerifiedAt:verifiedAt,
   approvalReference:'SECOND_OWNER_S30_TEST_'+tag};
  const self=await post(ownerB,endpoint,{...approveBody,key:randomUUID()});
  expect(self.status()).toBe(403);
  mark('SYNC-09-DUAL-CONTROL-DENY',{clientId,sameActorApprovalDeniedHttp:403});
  const approved=await post(ownerA,endpoint,approveBody);
  expect(approved.status()).toBe(200);
  const result=await approved.json();
  expect(result.state).toBe('approved');
  expect(result.accountId).toBe(accountId);
  expect(result.outboxEventId).toMatch(/^[a-f0-9-]{36}$/i);
  expect(result.replayed).toBe(false);
  const replay=await post(ownerA,endpoint,approveBody);
  expect(replay.status()).toBe(200);
  expect((await replay.json()).replayed).toBe(true);
  mark('SYNC-09-SECOND-OWNER-APPROVED',{clientId,accountId,
   outboxEventId:result.outboxEventId,replayIdempotent:true});
  await expect.poll(async()=>{
   const r=await ownerB.request.get(base+'/api/clients/'+clientId+'/nextcrm',{timeout:20000});
   if(r.status()!==200)return false;
   const d=await r.json();
   const event=d.outboxEvents?.find(e=>e.eventId===result.outboxEventId);
   return d.mapped===true&&d.accountCount===1&&d.mapping?.accountId===accountId&&
     event?.eventKind==='account.approved'&&event?.status==='completed';
  },{timeout:8*60*1000,intervals:[5000,10000,17000]}).toBe(true);
  mark('SYNC-09-OUTBOX-COMPLETED',{clientId,accountId,
   kind:'account.approved',eventId:result.outboxEventId,accountCount:1});
 }finally{await ownerB.close();await ownerA.close();}
});
