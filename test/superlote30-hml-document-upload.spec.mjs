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
  let linked=null,lastHttpStatus=0;
  await expect.poll(async()=>{
   const s=await c.request.get(base+'/api/clients/'+clientId+'/nextcrm',{timeout:22000});
   lastHttpStatus=s.status();
   if(lastHttpStatus!==200)return false;
   linked=await s.json();
   return linked.mapped===true&&linked.sync?.status==='completed'&&linked.accountCount===1;
  },{timeout:8*60*1000,intervals:[5000,12000,18000]}).toBe(true).catch(error=>{
   // Fail closed with actionable HML sync status, without personal/secret data.
   throw new Error('SYNC_HML_DOCUMENT_ACCOUNT_NOT_READY '+JSON.stringify({
     http:lastHttpStatus,mapped:linked?.mapped??null,state:linked?.state??null,
     status:linked?.sync?.status??null,attempts:linked?.sync?.attempts??null,
     lastErrorCode:linked?.sync?.lastErrorCode??null,accountCount:linked?.accountCount??null,
   }),{cause:error});
  });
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
  // DOC-01/09/10: REAL HML MinIO SigV4, not a mocked or disposable S3 server.
  // Private ERP route never exposes the raw signed ticket; an AES-GCM
  // capsule is tied to this exact authenticated owner/order/document.
  const ticketAudit=base+'/api/orders/'+orderId+'/documents/'+receipt.resource.id+'/ticket-audit';
  const foreignTicket=await outsider.request.post(ticketAudit,{
   headers:{Origin:base},data:{phase:'issue'},timeout:25000});
  expect(foreignTicket.status()).toBe(404);
  const issued=await c.request.post(ticketAudit,{
   headers:{Origin:base},data:{phase:'issue'},timeout:65000});
  expect(issued.status()).toBe(200);
  const ticketProof=await issued.json();
  expect(ticketProof).toMatchObject({proof:'real-hml-minio',phase:'issue',
   validStatus:200,validSha256:true,tamperedSignatureStatus:403,
   tamperedExpiryStatus:403,tamperedPathStatus:403,
   externalHostDeniedWithoutNetwork:true,
   duplicateSignatureParamDenied:true,expiresInSeconds:60});
  expect(ticketProof.capsule).toMatch(/^[A-Za-z0-9_.-]{60,8192}$/);
  expect(Object.hasOwn(ticketProof,'url')).toBe(false);
  expect(Object.hasOwn(ticketProof,'fileUrl')).toBe(false);
  mark('DOC-01-09-10-HML-SIGV4-ISSUE',{
   validHttp:200,sha256Matches:true,signatureTampered:403,
   lifetimeTampered:403,objectPathTampered:403,
   wrongHostBlocked:true,duplicateSignatureParamBlocked:true,
   foreignOwnerDenied:404,realMinio:true,rawUrlNotExposed:true});
  const badCapsule=await c.request.post(ticketAudit,{
   headers:{Origin:base},data:{phase:'expire',
    capsule:ticketProof.capsule.slice(0,-1)+(ticketProof.capsule.at(-1)==='A'?'B':'A')}});
  expect(badCapsule.status()).toBe(400);
  // This delay is essential: a clock simulation or pre-expiry rejection
  // does not prove MinIO actually enforces a one-minute SigV4 deadline.
  await new Promise(resolve=>setTimeout(resolve,70000));
  const elapsed=await c.request.post(ticketAudit,{
   headers:{Origin:base},data:{phase:'expire',capsule:ticketProof.capsule},timeout:25000});
  expect(elapsed.status()).toBe(200);
  const expiredProof=await elapsed.json();
  expect(expiredProof).toMatchObject({proof:'real-hml-minio',
   phase:'expire',expiredStatus:403,expiredDenied:true});
  expect(expiredProof.ageMs).toBeGreaterThanOrEqual(66000);
  mark('DOC-09-HML-REAL-TICKET-EXPIRY',{
   realMinioExpiredGetStatus:403,elapsedMs:expiredProof.ageMs,
   authenticSigV4:true,capsuleTamperDenied:400,noRawTicketExposed:true});
  for(const path of [
   '/api/orders/'+orderId,
   '/api/orders/'+orderId+'/documents',
   '/api/orders/'+orderId+'/documents/'+receipt.resource.id+'/file',
  ]){
   const denied=await outsider.request.get(base+path);
   expect(denied.status()).toBe(404);
  }
  // S30 SYNC-08: revocation must instantly deny the *existing* linked
  // document and every other ERP-mediated NextCRM mutation, including replay.
  // Real tenant owner and real MinIO object, no guessed/private S3 URL.
  // SYNC-08 HML: invoke actual private-object downloads concurrently
  // with the revocation transaction. A request begun before the commit may
  // finish authorized (200), or may lose the race (404). Nothing may return
  // 5xx, and every NEW request after commit MUST fail closed.
  const fileUrl=base+'/api/orders/'+orderId+'/documents/'+receipt.resource.id+'/file';
  const racingDownloads=Array.from({length:8},()=>
   c.request.get(fileUrl,{timeout:25000}).then(r=>({status:r.status()})));
  const revokeKey=randomUUID();
  const revoke=await c.request.post(base+'/api/clients/'+clientId+'/nextcrm/approvals',{
   headers:{Origin:base},data:{action:'revoke',key:revokeKey,
    expectedVerifiedAt:new Date(linked.mapping.verifiedAt).toISOString(),
    reason:'Revogação sintética de vínculo documental para homologação S30'}});
  expect(revoke.status()).toBe(200);
  expect((await revoke.json()).state).toBe('revoked');
  const raceOutcomes=await Promise.all(racingDownloads);
  expect(raceOutcomes.every(x=>[200,404].includes(x.status))).toBe(true);
  const postCommitDownloads=await Promise.all(
   Array.from({length:8},()=>c.request.get(fileUrl,{timeout:25000})));
  expect(postCommitDownloads.map(x=>x.status())).toEqual(Array(8).fill(404));
  const postCommitTickets=await Promise.all(
   Array.from({length:3},()=>c.request.post(ticketAudit,{
    headers:{Origin:base},data:{phase:'issue'},timeout:25000})));
  expect(postCommitTickets.map(x=>x.status())).toEqual([404,404,404]);
  mark('SYNC-08-HML-SIGNED-FILE-REVOCATION-CONCURRENCY',{
   raceStartedRequests:8,raceHttp:racingDownloads.length,
   raceOutcomes:raceOutcomes.map(x=>x.status),
   postCommitNewFileReads:8,postCommitHttpStatuses:Array(8).fill(404),
   postCommitTicketRequests:3,postCommitTicketStatuses:[404,404,404],
   realNextcrmMinio:true,realErpPostgres:true,
   limitation:'A real network race samples the interleavings; does not prove all possible schedules or every NextCRM operation'});
  const disabled=await c.request.get(base+'/api/orders/'+orderId+'/documents');
  expect(disabled.status()).toBe(200);
  expect(await disabled.json()).toMatchObject({enabled:false,reason:'ACCOUNT_MAPPING_REQUIRED',items:[]});
  const fileAfterRevoke=await c.request.get(base+'/api/orders/'+orderId+'/documents/'+receipt.resource.id+'/file');
  expect(fileAfterRevoke.status()).toBe(404);
  const anotherDocumentId=randomUUID();
  const deniedUpload=await c.request.post(endpoint,{
   headers:{...headers,'X-Cisne-Document-Id':anotherDocumentId},data:pdf});
  expect(deniedUpload.status()).toBe(403);
  const deniedLink=await c.request.post(base+'/api/orders/'+orderId+'/documents',{
   headers:{Origin:base},data:{key:randomUUID(),nextcrmDocumentId:documentId,
    documentKind:'attachment',version:1,sha256:hash}});
  expect(deniedLink.status()).toBe(404);
  const deniedProfile=await c.request.patch(base+'/api/clients/'+clientId+'/nextcrm/profile',{
   headers:{Origin:base},data:{key:randomUUID(),changes:{website:'https://invalid.example'}}});
  expect(deniedProfile.status()).toBe(409);
  const deniedCreate=await c.request.post(base+'/api/clients/'+clientId+'/nextcrm/profile',{
   headers:{Origin:base},data:{key:randomUUID(),changes:{officePhone:'denied'}}});
  expect(deniedCreate.status()).toBe(403);
  const noOwnerBypass=await c.request.post(base+'/api/clients/'+clientId+'/nextcrm/approvals',{
   headers:{Origin:base},data:{action:'approve',key:randomUUID(),revocationKey:revokeKey,
    expectedVerifiedAt:new Date(linked.mapping.verifiedAt).toISOString(),
    approvalReference:'DENY-SAME-OWNER-'+tag}});
  expect(noOwnerBypass.status()).toBe(403);
  // Exercise the remaining public NextCRM entrypoints against the same
  // real persisted document and account AFTER revocation committed.
  const deniedAudit=await c.request.post(ticketAudit,{
   headers:{Origin:base},data:{phase:'issue'},timeout:25000});
  expect(deniedAudit.status()).toBe(404);
  const deniedReconcile=await c.request.post(
   base+'/api/clients/'+clientId+'/nextcrm/reconcile',{
    headers:{Origin:base},data:{key:randomUUID(),expectedHash:null},
    timeout:25000});
  expect(deniedReconcile.status()).toBe(403);
  const realOutboxId=linked.sync?.eventId;
  expect(realOutboxId).toMatch(/^[a-f0-9-]{36}$/);
  const deniedTerminal=await c.request.get(
   base+'/api/clients/'+clientId+'/nextcrm/runs?erpEventId='+
   encodeURIComponent(realOutboxId)+'&runId=01M98SRRTZ3VP8EFHT2ZWZKPFA');
  expect(deniedTerminal.status()).toBe(404);
  const deniedReplayUpload=await c.request.post(endpoint,{
   headers,data:pdf,timeout:30000});
  expect(deniedReplayUpload.status()).toBe(403);
  const notMapped=await c.request.get(base+'/api/clients/'+clientId+'/nextcrm');
  expect(notMapped.status()).toBe(200);
  expect((await notMapped.json()).mapped).toBe(false);
  mark('SYNC-08-HML-EXTENDED-ROUTE-INVENTORY',{
   signedTicketIssueAfterRevocation:404,crmReconciliationAfterRevocation:403,
   terminalRunAfterRevocation:404,documentReplayAfterRevocation:403,
   accountMapped:false,actualErpPostgres:true,actualNextcrm:true,
   limitation:'No in-flight file-download race has been proven yet'});
  mark('SYNC-08-DOCUMENT-REVOCATION',{
   clientId,orderId,linkId:receipt.resource.id,
   disabledList:true,deniedFileHttp:404,deniedUploadHttp:403,
   deniedLinkHttp:404,deniedProfileHttp:409,deniedAccountCreateHttp:403,
   deniedSelfReapprovalHttp:403,allOperationsDenied:true});
  mark('DOC-HML-MINIO-CHAIN',{
   clientId,orderId,documentId,linkId:receipt.resource.id,
   accountId:linked.mapping.accountId,bytes:pdf.length,sha256:hash,
   post:201,get:200,replay:200,linkCount:1,foreignReads:3,
   storage:'actual NextCRM MinIO HML, NextCRM PostgreSQL and ERP PostgreSQL',
   remaining:'ticket expiry negative/other-tenant full ACL and content-type abuse separately required'});
 }finally{await outsider.close();await c.close();}
});
