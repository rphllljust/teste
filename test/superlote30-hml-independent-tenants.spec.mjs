import {test,expect} from 'playwright/test';
import {randomUUID,createHash} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const base='https://cisne-erp-hml-homologation.up.railway.app';
const expectedSha=process.env.CISNE_HML_APP_SHA||'';
const proof=process.env.CISNE_HML_S30_SYNTHETIC_SESSION_CONFIRM||'';
const tenantIds=(process.env.CISNE_HML_NEXTCRM_ISOLATED_TENANT_IDS||'').split(',').map(x=>x.trim()).filter(Boolean);
const evidence=[];
const dir=process.env.CISNE_HML_EVIDENCE_DIR||'./evidence';

test.use({trace:'off',video:'off',screenshot:'off'});
test.afterAll(async()=>{await mkdir(dir,{recursive:true});await writeFile(join(dir,'evidence.json'),JSON.stringify(evidence,null,2));});

async function login(ctx,tenantId){
  const ready=await ctx.request.get(base+'/api/health/ready',{timeout:20000});
  expect(ready.status()).toBe(200);
  const release=await ready.json();
  expect(release.ready).toBe(true);
  expect(release.deploymentSha).toBe(expectedSha);
  const preflight=await ctx.request.get(base+'/api/auth/staging-login');
  expect(preflight.status()).toBe(200);
  const mode=await preflight.json();
  expect(mode.authMode).toMatch(/^(individual|named_shared|shared|s30_synthetic_owner)$/);
  expect(mode.configured).toBe(true);
  expect(mode.syntheticOwnerLoginEnabled).toBe(true);
  const signed=await ctx.request.post(base+'/api/auth/staging-login',{
    headers:{Origin:base},
    data:{login:'s30-synthetic-owner',tenantId,proof},
    timeout:20000,
  });
  expect(signed.status()).toBe(200);
  expect((await signed.json()).authenticated).toBe(true);
  const token=(await ctx.cookies(base)).find(c=>c.name==='__Host-cisne_staging')?.value;
  expect(token,'Signed session cookie is required').toBeTruthy();
  const claims=JSON.parse(Buffer.from(token.split('.')[0],'base64url').toString('utf8'));
  expect(claims.v).toBe(2);
  expect(claims.aud).toBe('cisne-staging-personal');
  expect(typeof claims.sub).toBe('string');
  return claims.sub;
}
async function post(ctx,path,data){
  return ctx.request.post(base+path,{headers:{Origin:base},data,timeout:30000});
}
async function deny(ctx,path){
  const r=await ctx.request.get(base+path,{timeout:20000});
  const status=r.status();
  if(![403,404].includes(status))
    throw new Error('CROSS_TENANT_ACCESS path='+path+' status='+status);
  return status;
}
function ids(tag){
  return {clientId:randomUUID(),proposalId:randomUUID(),contractId:randomUUID(),orderId:randomUUID(),tag};
}
async function createChain(ctx,x){
  const client=await post(ctx,'/api/clients',{id:x.clientId,data:{legalName:'S30 TENANT '+x.tag,tradeName:null,document:null,email:null,phone:null}});
  expect(client.status()).toBe(201);
  const proposal=await post(ctx,'/api/proposals',{id:x.proposalId,clientId:x.clientId,clientVersion:1,data:{
    title:'S30 PROPOSAL '+x.tag,scope:'Synthetic isolation proof',validUntil:new Date(Date.now()+86400000*30).toISOString().slice(0,10),
    lines:[{description:'Synthetic service',unit:'un',quantity:'1',unitPrice:'10.00'}],
  }});
  expect(proposal.status()).toBe(201);
  expect((await post(ctx,'/api/proposals/'+x.proposalId+'/commands',{key:randomUUID(),version:1,command:'issue'})).status()).toBe(200);
  expect((await post(ctx,'/api/proposals/'+x.proposalId+'/commands',{key:randomUUID(),version:2,command:'accept',reference:'S30 '+x.tag})).status()).toBe(200);
  const contract=await post(ctx,'/api/contracts',{id:x.contractId,proposalId:x.proposalId,proposalVersion:3,purchaseOrderId:null,reference:'S30 CONTRACT '+x.tag,terms:{scope:'Synthetic isolation proof',startsOn:new Date(Date.now()-86400000).toISOString().slice(0,10),endsOn:null}});
  expect(contract.status()).toBe(201);
  expect((await post(ctx,'/api/contracts/'+x.contractId+'/commands',{key:randomUUID(),version:1,command:'activate',signedReference:'S30 '+x.tag})).status()).toBe(200);
  const order=await post(ctx,'/api/orders',{id:x.orderId,title:'S30 ORDER '+x.tag,category:'Serviços',description:'Synthetic isolation proof',dueDate:null,clientId:x.clientId,clientVersion:1,contractId:x.contractId,contractVersion:2});
  const orderBody=await order.json().catch(()=>({}));
  expect(order.status(),'Authoritative OS create code: '+String(orderBody.code||'unknown')).toBe(201);
  return x;
}

test('S30 DOC-08 REL-10 | two real HML tenant contexts remain isolated across ERP resources',async({browser})=>{
  test.setTimeout(26*60*1000);
  expect(tenantIds).toHaveLength(2);
  const a=await browser.newContext(),b=await browser.newContext();
  try{
    const principalA=await login(a,tenantIds[0]);
    const principalB=await login(b,tenantIds[1]);
    expect(principalA,'Two tenants must never share an ERP actor').not.toBe(principalB);
    const A=await createChain(a,ids('A-'+randomUUID().slice(0,8)));
    const B=await createChain(b,ids('B-'+randomUUID().slice(0,8)));
    for(const [ctx,foreign] of [[a,B],[b,A]]){
      const list=await ctx.request.get(base+'/api/clients');
      expect(list.status()).toBe(200);
      const items=(await list.json()).items||[];
      expect(items.some(x=>x.id===foreign.clientId)).toBe(false);
      const denied=[];
      for(const path of [
        '/api/clients/'+foreign.clientId,
        '/api/clients/'+foreign.clientId+'/nextcrm',
        '/api/clients/'+foreign.clientId+'/nextcrm/runs?erpEventId='+randomUUID()+'&runId='+randomUUID(),
        '/api/proposals/'+foreign.proposalId,
        '/api/contracts/'+foreign.contractId,
        '/api/orders/'+foreign.orderId,
        '/api/orders/'+foreign.orderId+'/documents/'+randomUUID()+'/file',
      ]) denied.push({path,status:await deny(ctx,path)});
      evidence.push({id:'DOC-08-REL-10',status:'PASS',applicationSha:expectedSha,environment:'homologation',
        tenantIsolation:'A<->B',ownResourceCreation:'PASS',foreignResourcesDenied:denied,
        tenantA:{clientId:A.clientId,proposalId:A.proposalId,contractId:A.contractId,orderId:A.orderId},
        tenantB:{clientId:B.clientId,proposalId:B.proposalId,contractId:B.contractId,orderId:B.orderId}});
    }
    // A 404 for a nonexistent resource is not proof of cross-tenant isolation.
    // Wait for real NextCRM mappings, then test both existing remote accounts.
    const paired=[[a,A],[b,B]];
    const linked=await Promise.all(paired.map(async([ctx,x])=>{
      let snapshot=null;
      await expect.poll(async()=>{
        const response=await ctx.request.get(base+'/api/clients/'+x.clientId+'/nextcrm',{timeout:20000});
        if(response.status()!==200)return false;
        snapshot=await response.json();
        return snapshot?.mapped===true && snapshot?.sync?.status==='completed' &&
          snapshot?.accountCount===1 &&
          /^[0-9a-f-]{36}$/i.test(snapshot?.mapping?.accountId||'');
      },{timeout:17*60*1000,intervals:[5000,10000,16000]}).toBe(true);
      return snapshot;
    }));
    const accountIds=linked.map(x=>x.mapping.accountId);
    expect(new Set(accountIds).size,'CRM tenants must map to distinct accounts').toBe(2);
    for(const [ctx,foreign] of [[a,B],[b,A]]){
      const denied=await ctx.request.get(base+'/api/clients/'+foreign.clientId+'/nextcrm');
      expect(denied.status(),'Foreign existing CRM mapping must not be readable').toBe(404);
    }
    evidence.push({id:'S30-NEXTCRM-ISOLATED-ACCOUNTS',status:'PASS',
      applicationSha:expectedSha,environment:'homologation',
      independentErpSubjects:true,distinctNextcrmAccounts:true,
      remoteAccountCounts:[linked[0].accountCount,linked[1].accountCount],
      foreignCrmReadsDenied:[404,404],realNextcrm:true});

    // Exercise the REAL NextCRM/MinIO bridge with documents created under each
    // independently authenticated tenant. Check both positive downloads and
    // negative reads of those exact existing document link IDs.
    const documents=[];
    for(let i=0;i<paired.length;i++){
      const [ctx,x]=paired[i];
      const documentId=randomUUID();
      const pdf=Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');
      const sha256=createHash('sha256').update(pdf).digest('hex');
      const url=base+'/api/orders/'+x.orderId+'/documents/upload';
      const headers={Origin:base,'Content-Type':'application/pdf',
        'X-Cisne-Document-Id':documentId,
        'X-Cisne-Filename':'S30_'+x.tag+'.pdf'};
      const uploaded=await ctx.request.post(url,{headers,data:pdf,timeout:90000});
      expect(uploaded.status(),'Tenant '+i+' real MinIO upload').toBe(201);
      const receipt=await uploaded.json();
      expect(receipt.storageVerified).toBe(true);
      expect(receipt.sha256).toBe(sha256);
      const linkId=receipt.resource?.id;
      expect(linkId).toMatch(/^[0-9a-f-]{36}$/i);
      const list=await ctx.request.get(base+'/api/orders/'+x.orderId+'/documents');
      expect(list.status()).toBe(200);
      expect((await list.json()).items.some(y=>y.id===linkId)).toBe(true);
      const file=await ctx.request.get(base+'/api/orders/'+x.orderId+'/documents/'+linkId+'/file',{timeout:30000});
      expect(file.status()).toBe(200);
      expect(createHash('sha256').update(Buffer.from(await file.body())).digest('hex')).toBe(sha256);
      documents.push({ctx,x,linkId,sha256});
    }
    for(const [ctx,foreign] of [[a,documents[1]],[b,documents[0]]]){
      const file=await ctx.request.get(base+'/api/orders/'+foreign.x.orderId+
        '/documents/'+foreign.linkId+'/file',{timeout:30000});
      expect(file.status(),'Foreign existing MinIO document must be denied').toBe(404);
      const list=await ctx.request.get(base+'/api/orders/'+foreign.x.orderId+'/documents');
      expect(list.status(),'Foreign existing OS document list must be denied').toBe(404);
      const ticket=await ctx.request.post(base+'/api/orders/'+foreign.x.orderId+
        '/documents/'+foreign.linkId+'/ticket-audit',
        {headers:{Origin:base},data:{phase:'issue'},timeout:30000});
      expect(ticket.status(),'Foreign signed MinIO ticket must be denied').toBe(404);
    }
    // Prove a prohibited WRITE against an order/document scope which positively
    // exists in the other tenant. Denial alone is insufficient: re-read the
    // owner's persisted link collection to rule out hidden write side effects.
    const deniedForeignUploads=[];
    for(const [intruder,ownerDoc] of [[a,documents[1]],[b,documents[0]]]){
      const path='/api/orders/'+ownerDoc.x.orderId+'/documents';
      const before=await ownerDoc.ctx.request.get(base+path,{timeout:20000});
      expect(before.status(),'Owner can read existing document links before foreign write').toBe(200);
      const original=(await before.json()).items.map(item=>item.id).sort();
      expect(original).toContain(ownerDoc.linkId);
      const forbiddenDocumentId=randomUUID();
      const bytes=Buffer.from('%PDF-1.4\\n1 0 obj\\n<< /Type /Catalog >>\\nendobj\\n%%EOF\\n'.replaceAll('\\n','\n'));
      const attempt=await intruder.request.post(base+path+'/upload',{
        headers:{Origin:base,'Content-Type':'application/pdf',
          'X-Cisne-Document-Id':forbiddenDocumentId,
          'X-Cisne-Filename':'S30_unauthorized.pdf'},
        data:bytes,timeout:30000,
      });
      expect(attempt.status(),'Foreign existing OS must refuse document upload').toBe(404);
      const after=await ownerDoc.ctx.request.get(base+path,{timeout:20000});
      expect(after.status()).toBe(200);
      const unchanged=(await after.json()).items.map(item=>item.id).sort();
      expect(unchanged,'Foreign upload must not create a persisted document link').toEqual(original);
      expect(unchanged).not.toContain(forbiddenDocumentId);
      deniedForeignUploads.push({httpStatus:attempt.status(),ownerLinksUnchanged:true});
    }
    evidence.push({id:'DOC-08-REL-10-REAL-FOREIGN-DOCUMENT-WRITES',result:'PASS',
      applicationSha:expectedSha,environment:'homologation',
      existingForeignOrders:2,foreignUploadDenials:deniedForeignUploads,
      foreignPersistedLinksCreated:0});
    evidence.push({id:'S30-NEXTCRM-MINIO-CROSS-TENANT',status:'PASS',
      applicationSha:expectedSha,environment:'homologation',
      actualDocumentUploads:2,positiveDownloads:2,sha256Verified:2,
      actualForeignFileReadsDenied:[404,404],
      actualForeignListsDenied:[404,404],
      actualForeignTicketsDenied:[404,404],
      independentNextcrmAccountIds:true,
      limitation:'ERP-mediated NextCRM ACL verified; independent direct NextCRM principal/Prisma authorization and full route inventory remain separate gates.'});
    const repeat=await a.request.get(base+'/api/clients');
    expect(repeat.status()).toBe(200);
  }finally{await a.close();await b.close();}
});
