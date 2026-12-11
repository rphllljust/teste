import {test,expect} from 'playwright/test';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const base='https://cisne-erp-hml-homologation.up.railway.app',sha=process.env.CISNE_HML_APP_SHA||'';
const dir=process.env.CISNE_HML_EVIDENCE_DIR||'./evidence',records=[];
const uid=()=>randomUUID(),tag=()=>uid().replaceAll('-','').slice(0,12);
const post=(ctx,path,data)=>ctx.request.post(base+path,{headers:{Origin:base},data,timeout:30000});
test.use({trace:'off',video:'off',screenshot:'off'});
test.afterAll(async()=>{await mkdir(dir,{recursive:true});await writeFile(join(dir,'evidence-'+process.pid+'.json'),JSON.stringify({sha,environment:'homologation',records},null,2));});
async function login(ctx,owner){
 const h=await ctx.request.get(base+'/api/health/ready');
 expect(h.status()).toBe(200);
 expect((await h.json()).deploymentSha).toBe(sha);
 const m=await ctx.request.get(base+'/api/auth/staging-login');
 expect(m.status()).toBe(200);
 const mode=(await m.json()).authMode;
 const password=process.env['CISNE_HML_OWNER_'+owner+'_PASSPHRASE']||process.env.CISNE_HML_LOGIN_PASSPHRASE||'';
 expect(password.length).toBeGreaterThanOrEqual(mode==='individual'?32:24);
 const credentials=['individual','named_shared'].includes(mode)?{
  login:process.env['CISNE_HML_OWNER_'+owner+'_LOGIN']||(owner==='B'?'rafael':'abrahim'),passphrase:password
 }:{passphrase:password};
 const r=await post(ctx,'/api/auth/staging-login',credentials);
 expect(r.status()).toBe(200);
 expect((await r.json()).authenticated).toBe(true);
}
const add=(id,data)=>records.push({id,status:'PASS',data,at:new Date().toISOString(),notFullREL06:true});
test('S30 REL-06 directed | equipment register, maintenance lifecycle, CAS, idempotency and owner ACL',async({browser})=>{
 test.setTimeout(120000);
 const b=await browser.newContext(),a=await browser.newContext();
 try{
  await login(b,'B');await login(a,'A');
  const id=uid(),t=tag(),path='/api/assets/'+id;
  const data={code:'S30EQ'+t,name:'S30 HML synthetic equipment '+t,kind:'equipment',location:null,responsible:null,hourlyCost:100000};
  const created=await post(b,'/api/assets',{id,data});
  expect(created.status()).toBe(201);
  const initial=await b.request.get(base+path);
  expect(initial.status()).toBe(200);
  expect((await initial.json()).asset).toMatchObject({id,rowVersion:1,status:'active'});
  const deniedRead=await a.request.get(base+path);
  expect(deniedRead.status()).toBe(404);
  const started={key:uid(),version:1,command:'start_maintenance'};
  const maintenance=await post(b,path+'/commands',started);
  expect(maintenance.status()).toBe(200);
  expect((await maintenance.json()).resource.rowVersion).toBe(2);
  const illegalActivate=await post(b,path+'/commands',{key:uid(),version:2,command:'activate'});
  expect(illegalActivate.status()).toBe(409);
  const ended=await post(b,path+'/commands',{key:uid(),version:2,command:'finish_maintenance'});
  expect(ended.status()).toBe(200);
  const revisedData={...data,name:'S30 HML equipment revised '+t,location:'HML test facility'};
  const revised=await post(b,path+'/commands',{key:uid(),version:3,command:'revise',data:revisedData});
  expect(revised.status()).toBe(200);
  expect((await revised.json()).resource.rowVersion).toBe(4);
  const reread=await b.request.get(base+path);
  expect(reread.status()).toBe(200);
  expect((await reread.json()).asset).toMatchObject({id,rowVersion:4,status:'active',name:revisedData.name,location:revisedData.location});
  const replay=await post(b,path+'/commands',started);
  expect(replay.status()).toBe(200);
  expect((await replay.json()).resource.rowVersion).toBe(2);
  const deniedMutation=await post(a,path+'/commands',{key:uid(),version:4,command:'start_maintenance'});
  expect(deniedMutation.status()).toBe(404);
  add('REL-06-EQUIPMENT-DIRECTED',{assetId:id,create:201,maintenance:200,illegalActivate:409,finish:200,revise:200,
   replay:200,foreignRead:404,foreignMutation:404,version:4});
 }finally{await b.close();await a.close();}
});
test('S30 REL-06 directed | manual fiscal register, audit, cancellation, replay, no external issuance',async({browser})=>{
 test.setTimeout(120000);
 const b=await browser.newContext(),a=await browser.newContext();
 try{
  await login(b,'B');await login(a,'A');
  const id=uid(),t=tag(),day=new Date().toISOString().slice(0,10),path='/api/fiscal/documents/'+id;
  const data={id,direction:'service',documentType:'service_invoice',number:'S30'+t,
   issuedOn:day,period:day.slice(0,7),grossAmount:'100.0000',notes:'S30 manual fiscal validation, no external transmission'};
  const created=await post(b,'/api/fiscal/documents',data);
  expect(created.status()).toBe(201);
  expect((await created.json()).notice).toContain('NÃO TRANSMITIDO');
  const detail=await b.request.get(base+path);
  expect(detail.status()).toBe(200);
  const info=await detail.json();
  expect(info.document).toMatchObject({id,status:'registered',integrationProvider:'manual'});
  expect(info.events).toHaveLength(1);
  const foreignRead=await a.request.get(base+path);
  expect(foreignRead.status()).toBe(404);
  const repeat=await post(b,'/api/fiscal/documents',data);
  expect(repeat.status()).toBe(200);
  expect((await repeat.json()).replayed).toBe(true);
  const cancel={command:'cancel',key:uid(),reason:'Sintetico: cancelamento auditavel sem transmissao externa'};
  const cancelled=await post(b,path,cancel);
  expect(cancelled.status()).toBe(200);
  expect((await cancelled.json()).resource.status).toBe('cancelled');
  const cancelReplay=await post(b,path,cancel);
  expect(cancelReplay.status()).toBe(200);
  const after=await b.request.get(base+path);
  expect(after.status()).toBe(200);
  const final=await after.json();
  expect(final.document.status).toBe('cancelled');
  expect(final.events).toHaveLength(2);
  const illegal=await post(b,path,{command:'cancel',key:uid(),reason:'Invalid repeat cancellation'});
  expect(illegal.status()).toBe(409);
  const foreignMutate=await post(a,path,{command:'cancel',key:uid(),reason:'Cross owner mutation attempt'});
  expect(foreignMutate.status()).toBe(404);
  add('REL-06-MANUAL-FISCAL-DIRECTED',{documentId:id,registered:201,replayed:200,cancelled:200,
   status:'cancelled',auditEvents:2,invalidSecondCancel:409,foreignRead:404,foreignMutation:404,
   integrationProvider:'manual',noTransmissionToTaxAuthorities:true});
 }finally{await b.close();await a.close();}
});