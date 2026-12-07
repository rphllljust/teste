import {test,expect} from 'playwright/test';
import {randomUUID,createHash} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const base='https://cisne-erp-hml-homologation.up.railway.app';
const sha=process.env.CISNE_HML_APP_SHA||'';
const dir=process.env.CISNE_HML_EVIDENCE_DIR||'./evidence',proof=[];
test.use({trace:'off',video:'off',screenshot:'off'});
test.afterAll(async()=>{
 await mkdir(dir,{recursive:true});await writeFile(join(dir,'evidence.json'),JSON.stringify(proof,null,2));
});
const mark=(id,details)=>proof.push({id,status:'PASS',details,sha,environment:'homologation',at:new Date().toISOString()});
async function login(ctx,who){
 const h=await ctx.request.get(base+'/api/health/ready',{timeout:20000});
 expect(h.status()).toBe(200);
 expect((await h.json()).deploymentSha).toBe(sha);
 const r=await ctx.request.get(base+'/api/auth/staging-login');expect(r.status()).toBe(200);
 const mode=(await r.json()).authMode;
 const upper=who==='A'?'A':'B';
 const pass=process.env['CISNE_HML_OWNER_'+upper+'_PASSPHRASE']||
  process.env.CISNE_HML_LOGIN_PASSPHRASE||'';
 expect(pass.length).toBeGreaterThanOrEqual(mode==='individual'?32:24);
 const payload=['individual','named_shared'].includes(mode)?{
  login:process.env['CISNE_HML_OWNER_'+upper+'_LOGIN']||(who==='A'?'abrahim':'rafael'),
  passphrase:pass}:{passphrase:pass};
 const signed=await ctx.request.post(base+'/api/auth/staging-login',{
  headers:{Origin:base},data:payload});
 expect(signed.status()).toBe(200);
}
test('DOC-01..DOC-08 REL-08 | real HML OS PDF upload, NextCRM PostgreSQL, MinIO, download, SHA-256, idempotency and owner scope',async({browser})=>{
 test.setTimeout(10*60*1000);
 const c=await browser.newContext(),outsider=await browser.newContext();
 try{
  await login(c,'B');await login(outsider,'A');
  const clientId=randomUUID(),orderId=randomUUID(),documentId=randomUUID(),tag=randomUUID().slice(0,8);
  const created=await c.request.post(base+'/api/clients',{headers:{Origin:base},
   data:{id:clientId,data:{legalName:'CISNE MINIO HML '+tag,tradeName:null,document:null,email:null,phone:null}}});
  expect(created.status()).toBe(201);
  const order=await c.request.post(base+'/api/orders',{headers:{Origin:base},
   data:{id:orderId,title:'OS S30 MINIO '+tag,category:'Serviços',
    description:'Documento de teste sintético HML',dueDate:null,clientId,clientVersion:1}});
  expect(order.status()).toBe(201);
  let linked=null;
  await expect.poll(async()=>{
   const s=await c.request.get(base+'/api/clients/'+clientId+'/nextcrm',{timeout:22000});
   if(s.status()!==200)return false;
   linked=await s.json();
   return linked.mapped===true&&linked.sync?.status==='completed'&&linked.accountCount===1;
  },{timeout:8*60*1000,intervals:[5000,12000,18000]}).toBe(true);
  const pdf=Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');
  const hash=createHash('sha256').update(pdf).digest('hex');
  const endpoint=base+'/api/orders/'+orderId+'/documents/upload';
  const headers={Origin:base,'Content-Type':'application/pdf',
   'X-Cisne-Document-Id':documentId,'X-Cisne-Filename':'CISNE_'+tag+'.pdf'};
  const upload=await c.request.post(endpoint,{headers,data:pdf,timeout:90000});
  expect(upload.status()).toBe(201);
  const receipt=await upload.json();
  expect(receipt.storageVerified).toBe(true);
  expect(receipt.documentId).toBe(documentId);
  expect(receipt.sha256).toBe(hash);
  expect(receipt.bytes).toBe(pdf.length);
  const linkedList=await c.request.get(base+'/api/orders/'+orderId+'/documents');
  expect(linkedList.status()).toBe(200);
  const items=(await linkedList.json()).items;
  // The browser-safe ERP list deliberately exposes only the public link ID.
  // Matching by the private NextCRM document UUID is an invalid E2E assertion.
  const matches=items.filter(z=>z.id===receipt.resource.id);
  expect(matches).toHaveLength(1);
  expect(matches[0]).toMatchObject({kind:'attachment',version:1,sha256:hash});
  expect(Object.hasOwn(matches[0],'nextcrmDocumentId')).toBe(false);
  expect(Object.hasOwn(matches[0],'nextcrm_document_id')).toBe(false);
  const file=await c.request.get(base+'/api/orders/'+orderId+'/documents/'+receipt.resource.id+'/file',{timeout:25000});
  expect(file.status()).toBe(200);
  const fetched=await file.body();
  expect(createHash('sha256').update(fetched).digest('hex')).toBe(hash);
  expect(Buffer.compare(Buffer.from(fetched),pdf)).toBe(0);
  const replay=await c.request.post(endpoint,{headers,data:pdf,timeout:90000});
  expect(replay.status()).toBe(200);
  expect((await replay.json()).created).toBe(false);
  for(const path of [
   '/api/orders/'+orderId,
   '/api/orders/'+orderId+'/documents',
   '/api/orders/'+orderId+'/documents/'+receipt.resource.id+'/file',
  ]){
   const denied=await outsider.request.get(base+path);
   expect(denied.status()).toBe(404);
  }
  mark('DOC-HML-MINIO-CHAIN',{
   clientId,orderId,documentId,linkId:receipt.resource.id,
   accountId:linked.mapping.accountId,bytes:pdf.length,sha256:hash,
   post:201,get:200,replay:200,linkCount:1,foreignReads:3,
   storage:'actual NextCRM MinIO HML, NextCRM PostgreSQL and ERP PostgreSQL',
   remaining:'ticket expiry negative/other-tenant full ACL and content-type abuse separately required'});
 }finally{await outsider.close();await c.close();}
});
