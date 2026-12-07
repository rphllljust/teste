import {test,expect} from 'playwright/test';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const base='https://cisne-erp-hml-homologation.up.railway.app';
const expectedSha=process.env.CISNE_HML_APP_SHA||'';
const dir=process.env.CISNE_HML_EVIDENCE_DIR||'./evidence';
const evidence=[];
test.use({trace:'off',video:'off',screenshot:'off'});
test.afterAll(async()=>{await mkdir(dir,{recursive:true});
 await writeFile(join(dir,'evidence.json'),JSON.stringify(evidence,null,2));});
async function login(ctx,owner){
 const r=await ctx.request.get(base+'/api/health/ready');expect(r.status()).toBe(200);
 expect((await r.json()).deploymentSha).toBe(expectedSha);
 const mr=await ctx.request.get(base+'/api/auth/staging-login');expect(mr.status()).toBe(200);
 const mode=(await mr.json()).authMode;
 const pass=process.env['CISNE_HML_OWNER_'+owner+'_PASSPHRASE']||process.env.CISNE_HML_LOGIN_PASSPHRASE||'';
 expect(pass.length).toBeGreaterThanOrEqual(mode==='individual'?32:24);
 const payload=['individual','named_shared'].includes(mode)?{
  login:process.env['CISNE_HML_OWNER_'+owner+'_LOGIN']||(owner==='B'?'rafael':'abrahim'),passphrase:pass
 }:{passphrase:pass};
 const response=await ctx.request.post(base+'/api/auth/staging-login',{
  headers:{Origin:base},data:payload});
 expect(response.status()).toBe(200);
}
const fixtures=[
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
const route=f=>base+'/api/clients/'+f.clientId+'/nextcrm/runs?erpEventId='+
 encodeURIComponent(f.erpEventId)+'&runId='+encodeURIComponent(f.runId);
test('S30 ASYNC-05 REL-09 | HML real terminal engine status and cross-owner denial',async({browser})=>{
 test.setTimeout(12*60*1000);
 const owner=await browser.newContext(),foreign=await browser.newContext();
 try{
  await login(owner,'B');await login(foreign,'A');
  const id=randomUUID();
  const created=await owner.request.post(base+'/api/clients',{headers:{Origin:base},
   data:{id,data:{legalName:'CISNE S30 TERMINAL '+id.slice(0,8),
    tradeName:null,document:null,email:null,phone:null}}});
  expect(created.status()).toBe(201);
  let recent=null;
  await expect.poll(async()=>{
   const response=await owner.request.get(base+'/api/clients/'+id+'/nextcrm',{timeout:20000});
   if(response.status()!==200)return false;
   recent=await response.json();
   return recent.mapped===true&&recent.sync?.status==='completed'&&recent.accountCount===1;
  },{timeout:7*60*1000,intervals:[5000,12000,18000]}).toBe(true);
  evidence.push({id:'S30-HML-NEW-TRANSACTION',status:'PASS',
   clientId:id,outboxEventId:recent.sync.eventId,accountId:recent.mapping.accountId,
   observation:'New ERP HML transaction, outbox and CRM account persisted'});
  let confirmed=null;const observed=[];
  for(const fixture of fixtures){
   const res=await owner.request.get(route(fixture),{timeout:25000});
   observed.push({runId:fixture.runId,httpStatus:res.status()});
   if(res.status()===404)continue;
   if(res.status()!==200){
    const sanitized=await res.json().catch(()=>({}));
    console.log('S30 HML engine evidence refusal:',res.status(),
     typeof sanitized?.code==='string'&&/^INNGEST_HML_[A-Z_]+$/.test(sanitized.code)?sanitized.code:'UNSPECIFIED');
   }
   expect(res.status(),'A HML engine must attest status; a log does not count').toBe(200);
   const body=await res.json();
   expect(body.result).toMatchObject({erpEventId:fixture.erpEventId,
    runId:fixture.runId,status:'COMPLETED',terminalSuccess:true,
    eventVerified:true,source:'inngest-homologation-engine'});
   expect(Date.parse(body.result.endedAt)).toBeGreaterThan(0);
   expect(body.result.functionId.length).toBeGreaterThan(7);
   confirmed={...fixture,functionId:body.result.functionId,
    endedAt:body.result.endedAt,engineEventId:body.result.engineEventId};
   const denied=await foreign.request.get(route(fixture));
   expect(denied.status()).toBe(404);
   const forged=await owner.request.get(route({...fixture,erpEventId:randomUUID()}));
   expect(forged.status()).toBe(404);
   break;
  }
  expect(confirmed,'No corroborated terminal HML run: '+JSON.stringify(observed)).not.toBeNull();
  evidence.push({id:'ASYNC-05-REL-09-ENGINE-TERMINAL',status:'PASS',
   applicationSha:expectedSha,environment:'homologation',run:confirmed,
   foreignOwnerHttp:404,forgedOutboxHttp:404,terminal:'COMPLETED'});
 }finally{await foreign.close();await owner.close();}
});
