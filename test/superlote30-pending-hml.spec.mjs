import {test,expect} from 'playwright/test';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const base='https://cisne-erp-hml-homologation.up.railway.app',sha=process.env.CISNE_HML_APP_SHA||'';
const dir=process.env.CISNE_HML_EVIDENCE_DIR||'./evidence',proof=[];
const mark=(id,detail)=>proof.push({id,status:'PASS',detail,sha,environment:'homologation',date:new Date().toISOString()});
const post=(c,path,data)=>c.request.post(base+path,{headers:{Origin:base},data,timeout:30000});
test.use({trace:'off',video:'off',screenshot:'off'});
test.afterAll(async()=>{await mkdir(dir,{recursive:true});await writeFile(join(dir,'evidence.json'),JSON.stringify(proof,null,2));});
async function login(c){
 const r=await c.request.get(base+'/api/health/ready',{timeout:20000});expect(r.status()).toBe(200);
 const h=await r.json();expect(h.ready).toBe(true);expect(h.deploymentSha).toBe(sha);
 const a=await c.request.get(base+'/api/auth/staging-login');expect(a.status()).toBe(200);
 const mode=(await a.json()).authMode;
 const pass=process.env.CISNE_HML_OWNER_B_PASSPHRASE||process.env.CISNE_HML_LOGIN_PASSPHRASE||'';
 expect(pass.length).toBeGreaterThanOrEqual(mode==='individual'?32:24);
 const body=['individual','named_shared'].includes(mode)?{login:process.env.CISNE_HML_OWNER_B_LOGIN||'rafael',passphrase:pass}:{passphrase:pass};
 const signed=await post(c,'/api/auth/staging-login',body);expect(signed.status()).toBe(200);
 expect((await signed.json()).authenticated).toBe(true);
}
test('UI-06 pending | genuine client-proposal-contract-order transactional chain',async({browser})=>{
 test.setTimeout(5*60*1000);const c=await browser.newContext();
 try{
  await login(c);
  const clientId=randomUUID(),proposalId=randomUUID(),contractId=randomUUID(),orderId=randomUUID(),tag=randomUUID().slice(0,8);
  const x=await post(c,'/api/clients',{id:clientId,data:{legalName:'CISNE E2E COMERCIAL '+tag,tradeName:null,document:null,email:null,phone:null}});
  expect(x.status()).toBe(201);
  const validUntil=new Date(Date.now()+80*86400000).toISOString().slice(0,10);
  const p=await post(c,'/api/proposals',{id:proposalId,clientId,clientVersion:1,data:{
   title:'PROPOSTA SINTETICA '+tag,scope:'Servico sintético de homologação',validUntil,
   lines:[{description:'Execução sintética',unit:'un',quantity:'1',unitPrice:'125.00'}]}});
  expect(p.status()).toBe(201);
  const issued=await post(c,'/api/proposals/'+proposalId+'/commands',{key:randomUUID(),version:1,command:'issue'});
  expect(issued.status()).toBe(200);expect((await issued.json()).state).toBe('issued');
  const accepted=await post(c,'/api/proposals/'+proposalId+'/commands',{key:randomUUID(),version:2,command:'accept',reference:'ACEITE SINTETICO '+tag});
  expect(accepted.status()).toBe(200);expect((await accepted.json()).state).toBe('accepted');
  const start=new Date(Date.now()-86400000).toISOString().slice(0,10);
  const contract=await post(c,'/api/contracts',{id:contractId,proposalId,proposalVersion:3,purchaseOrderId:null,reference:'CONTRATO SINTETICO '+tag,terms:{scope:'Serviço em homologação',startsOn:start,endsOn:null}});
  expect(contract.status()).toBe(201);
  const activate=await post(c,'/api/contracts/'+contractId+'/commands',{key:randomUUID(),version:1,command:'activate',signedReference:'ACEITE FORMAL SINTETICO '+tag});
  expect(activate.status()).toBe(200);expect((await activate.json()).state).toBe('active');
  const orderData={id:orderId,title:'OS SINTETICA '+tag,category:'Serviços',description:'OS fictícia vinculada ao contrato',dueDate:null,clientId,clientVersion:1,contractId,contractVersion:2};
  const order=await post(c,'/api/orders',orderData);expect(order.status()).toBe(201);
  const detail=await c.request.get(base+'/api/orders/'+orderId);expect(detail.status()).toBe(200);
  const relations=(await detail.json()).order.relations;
  expect(relations.clientId).toBe(clientId);expect(relations.contractId).toBe(contractId);
  const contractDetail=await c.request.get(base+'/api/contracts/'+contractId);expect(contractDetail.status()).toBe(200);
  expect((await contractDetail.json()).projection.proposalId).toBe(proposalId);
  const replay=await post(c,'/api/orders',orderData);expect(replay.status()).toBe(201);
  const staleId=randomUUID(),stale=await post(c,'/api/orders',{...orderData,id:staleId,contractVersion:1});
  expect(stale.status()).toBe(409);expect((await c.request.get(base+'/api/orders/'+staleId)).status()).toBe(404);
  mark('UI-06-API',{clientId,proposalId,contractId,orderId,states:['draft','issued','accepted','active'],idempotent:201,stale:409,note:'No execution/measurement/billing asserted'});
 }finally{await c.close();}
});
test('UI-03 UI-05 pending | owner-scoped modules and ERP-only CRM navigation',async({browser})=>{
 test.setTimeout(2*60*1000);const c=await browser.newContext();
 try{
  await login(c);
  const domains=['/api/clients','/api/proposals','/api/contracts','/api/purchase-orders','/api/orders','/api/finance/workspace','/api/finance/aging','/api/fiscal/documents'];
  for(const path of domains){const r=await c.request.get(base+path,{timeout:20000});expect(r.status(),path).toBe(200);}
  const r=await c.request.get(base+'/api/integrations/nextcrm/navigation');expect(r.status()).toBe(200);
  const nav=await r.json();expect(nav.accessMode).toBe('erp_only');expect(nav.sso).toBe(false);
  if(nav.enabled){expect(nav.href).toMatch(/^\/(?!\/)/);expect(nav.href).not.toContain('http');}
  mark('UI-03-SAMPLED',{apiRoutes:domains,allHttp200:true,note:'Not a proof of all browser transactions'});
  mark('UI-05-SAMPLED',{accessMode:nav.accessMode,sso:nav.sso,href:nav.enabled?nav.href:null,note:'Local/CRM boundary, not full CRM CRUD'});
 }finally{await c.close();}
});
test('UI-13 UI-14 pending | browser exceptions and negative form validation',async({browser})=>{
 test.setTimeout(2*60*1000);const c=await browser.newContext();
 try{
  await login(c);
  const page=await c.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.name));
  await page.goto(base+'/#'+encodeURIComponent('Clientes e propostas'),{waitUntil:'domcontentloaded'});
  const button=page.locator('.cisne-ref-inner-worklist').getByRole('button',{name:'Cadastrar cliente'});
  await expect(button).toBeVisible({timeout:15000});await button.click();
  await expect(page.getByRole('dialog',{name:'Cadastrar cliente'})).toBeVisible();
  expect((await post(c,'/api/proposals',{id:randomUUID(),clientId:randomUUID(),clientVersion:1,data:{title:'',scope:'',validUntil:'invalid',lines:[]}})).status()).toBe(400);
  expect((await c.request.get(base+'/api/fiscal/documents?status=INVALID')).status()).toBe(400);
  expect((await c.request.get(base+'/api/finance/workspace?asOf=2026-99-99')).status()).toBe(400);
  await page.reload({waitUntil:'domcontentloaded'});expect(errors).toEqual([]);
  mark('UI-13-SAMPLED',{pageErrors:0,afterReload:true,note:'Only tested forms and navigation'});
  mark('UI-14-SAMPLED',{proposalInvalid:400,fiscalInvalid:400,financeDateInvalid:400,note:'Full UI loading/error/empty/success/conflict matrix not tested'});
 }finally{await c.close();}
});
test('DOC pending and SYNC-08 | malformed files/profile requests denied on HML',async({browser})=>{
 test.setTimeout(3*60*1000);const c=await browser.newContext();
 try{
  await login(c);
  const clientId=randomUUID(),orderId=randomUUID(),tag=randomUUID().slice(0,8);
  const client=await post(c,'/api/clients',{id:clientId,data:{legalName:'CISNE DOC NEGATIVA '+tag,tradeName:null,document:null,email:null,phone:null}});
  expect(client.status()).toBe(201);
  const order=await post(c,'/api/orders',{id:orderId,title:'OS DOC NEGATIVA '+tag,category:'Serviços',description:'Verificação de rejeição documental',dueDate:null,clientId,clientVersion:1});
  expect(order.status()).toBe(201);
  expect((await c.request.get(base+'/api/orders/'+orderId+'/documents/'+randomUUID()+'/file')).status()).toBe(404);
  const invalidDoc=await post(c,'/api/orders/'+orderId+'/documents',{key:randomUUID(),nextcrmDocumentId:'bad/id',documentKind:'attachment',version:1,sha256:'0'.repeat(64)});
  expect(invalidDoc.status()).toBe(400);
  const invalidHash=await post(c,'/api/orders/'+orderId+'/documents',{key:randomUUID(),nextcrmDocumentId:'doc-valid-id',documentKind:'attachment',version:1,sha256:'incorrect'});
  expect(invalidHash.status()).toBe(400);
  const illegal=await c.request.patch(base+'/api/clients/'+clientId+'/nextcrm/profile',{headers:{Origin:base},data:{key:randomUUID(),changes:{forbidden:'bad'}}});
  expect(illegal.status()).toBe(400);
  const empty=await c.request.patch(base+'/api/clients/'+clientId+'/nextcrm/profile',{headers:{Origin:base},data:{key:randomUUID(),changes:{}}});
  expect(empty.status()).toBe(400);
  mark('DOC-NEGATIVE-SAMPLED',{clientId,orderId,missingFile:404,badDocumentId:400,badHash:400,note:'MinIO upload, signed ticket expiry and real file download NOT TESTED'});
  mark('SYNC-08-NEGATIVE-SAMPLED',{clientId,forbiddenField:400,emptyChanges:400,note:'Actual revocation and reapproval NOT TESTED'});
 }finally{await c.close();}
});
