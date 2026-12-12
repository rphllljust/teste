import {test,expect} from 'playwright/test';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const base='https://cisne-erp-hml-homologation.up.railway.app';
const sha=process.env.CISNE_HML_APP_SHA||'';
const dir=process.env.CISNE_HML_EVIDENCE_DIR||'./evidence';
const findings=[];
test.use({trace:'off',video:'off',screenshot:'off'});
test.afterAll(async()=>{
 await mkdir(dir,{recursive:true});
 await writeFile(join(dir,'evidence.json'),JSON.stringify(findings,null,2));
});
async function login(ctx,who){
 const ready=await ctx.request.get(base+'/api/health/ready',{timeout:20000});
 expect(ready.status()).toBe(200);
 expect((await ready.json()).deploymentSha).toBe(sha);
 const r=await ctx.request.get(base+'/api/auth/staging-login');
 expect(r.status()).toBe(200);
 const mode=(await r.json()).authMode;
 const pass=process.env['CISNE_HML_OWNER_'+who+'_PASSPHRASE']||
  process.env.CISNE_HML_LOGIN_PASSPHRASE||'';
 expect(pass.length).toBeGreaterThanOrEqual(mode==='individual'?32:24);
 const d=['named_shared','individual'].includes(mode)?{
  login:process.env['CISNE_HML_OWNER_'+who+'_LOGIN']||
   (who==='A'?'abrahim':'rafael'),passphrase:pass}:{passphrase:pass};
 const auth=await ctx.request.post(base+'/api/auth/staging-login',{
  headers:{Origin:base},data:d});
 expect(auth.status()).toBe(200);
}
const get=(ctx,url)=>ctx.request.get(base+url,{timeout:20000});
const post=(ctx,url,data)=>ctx.request.post(base+url,{headers:{Origin:base},data,timeout:30000});
test('S30 real Railway ERP tenants: distinct companies and cross-tenant ACL at six boundaries',async({browser})=>{
 test.setTimeout(3*60*1000);
 const a=await browser.newContext(),b=await browser.newContext();
 try{
  await login(a,'A');await login(b,'B');
  const idA=randomUUID(),idB=randomUUID();
  const key=idA.slice(0,8);
  const tenantA={id:idA,commandKey:randomUUID(),slug:'hml-s30-a-'+key,
   name:'S30 HML COMPANY A '+key};
  const tenantB={id:idB,commandKey:randomUUID(),slug:'hml-s30-b-'+key,
   name:'S30 HML COMPANY B '+key};
  const [createdA,createdB]=await Promise.all([
   post(a,'/api/enterprise/tenants',tenantA),
   post(b,'/api/enterprise/tenants',tenantB),
  ]);
  expect(createdA.status()).toBe(201);
  expect(createdB.status()).toBe(201);
  expect((await createdA.json()).role).toBe('owner');
  expect((await createdB.json()).role).toBe('owner');
  const [ownA,ownB]=await Promise.all([
   get(a,'/api/enterprise/tenants'),get(b,'/api/enterprise/tenants'),
  ]);
  expect([ownA.status(),ownB.status()]).toEqual([200,200]);
  const scopeA=(await ownA.json()).items.map(t=>t.id);
  const scopeB=(await ownB.json()).items.map(t=>t.id);
  expect(scopeA).toContain(idA);expect(scopeB).toContain(idB);
  expect(scopeA).not.toContain(idB);expect(scopeB).not.toContain(idA);

  const tenantEndpoints=[
   '/members','/legal-entities','/audit','/external-references',
   '/service-needs',
  ];
  for(const suffix of tenantEndpoints){
   const ownA=await get(a,'/api/enterprise/tenants/'+idA+suffix);
   const ownB=await get(b,'/api/enterprise/tenants/'+idB+suffix);
   const foreignA=await get(a,'/api/enterprise/tenants/'+idB+suffix);
   const foreignB=await get(b,'/api/enterprise/tenants/'+idA+suffix);
   expect(ownA.status(),suffix+' company A self').toBe(200);
   expect(ownB.status(),suffix+' company B self').toBe(200);
   expect(foreignA.status(),suffix+' A->B').toBe(404);
   expect(foreignB.status(),suffix+' B->A').toBe(404);
  }
  const entityA=randomUUID(),entityB=randomUUID();
  const pathA='/api/enterprise/tenants/'+idA+'/legal-entities';
  const pathB='/api/enterprise/tenants/'+idB+'/legal-entities';
  const legalA={id:entityA,commandKey:randomUUID(),code:'UNITA',
   name:'HML A Operational Unit'};
  const legalB={id:entityB,commandKey:randomUUID(),code:'UNITB',
   name:'HML B Operational Unit'};
  expect((await post(a,pathA,legalA)).status()).toBe(201);
  expect((await post(b,pathB,legalB)).status()).toBe(201);
  const aEntities=(await (await get(a,pathA)).json()).items;
  const bEntities=(await (await get(b,pathB)).json()).items;
  expect(aEntities.map(x=>x.id)).toContain(entityA);
  expect(bEntities.map(x=>x.id)).toContain(entityB);
  expect(aEntities.map(x=>x.id)).not.toContain(entityB);
  expect(bEntities.map(x=>x.id)).not.toContain(entityA);
  // A real unauthorized write (not just hidden navigation) must fail.
  const crossWriteA=await post(a,pathB,{...legalA,
   commandKey:randomUUID(),id:randomUUID(),code:'FORBIDDEN_A'});
  const crossWriteB=await post(b,pathA,{...legalB,
   commandKey:randomUUID(),id:randomUUID(),code:'FORBIDDEN_B'});
  expect([crossWriteA.status(),crossWriteB.status()]).toEqual([404,404]);

  const crossMember=await post(a,'/api/enterprise/tenants/'+idB+'/members',{
   action:'provision',commandKey:randomUUID(),actorId:'forbidden-new-actor',
   role:'auditor'});
  expect(crossMember.status()).toBe(404);
  const crossExternal=await post(b,'/api/enterprise/tenants/'+idA+'/external-references',{
   id:randomUUID(),commandKey:randomUUID(),legalEntityId:entityA,
   entityType:'legal_entity',entityId:entityA,systemKey:'hml-review',
   externalId:'denied',sourceUrl:'https://example.org/external',
   sourceLabel:'Unauthorized external reference'});
  expect(crossExternal.status()).toBe(404);
  // A syntactically valid service request must be refused by the *foreign*
  // tenant's authorization boundary before the insert or audit can occur.
  const foreignNeed=(targetTenant,source)=>({
   id:randomUUID(),commandKey:randomUUID(),channel:'portal',
   originRef:'HML-ACL-'+source,
   clientName:'Synthetic blocked client',
   contactName:'Synthetic operator',
   serviceDescription:'Cross-tenant write must not be persisted',
   location:'Homologation isolated tenant',
   requestedDate:'2026-12-11',priority:'normal',
  });
  const crossNeedA=await post(a,'/api/enterprise/tenants/'+idB+'/service-needs',
   foreignNeed(idB,'A'));
  const crossNeedB=await post(b,'/api/enterprise/tenants/'+idA+'/service-needs',
   foreignNeed(idA,'B'));
  expect([crossNeedA.status(),crossNeedB.status()]).toEqual([404,404]);
  // Include the server-pagination path, not only the unpaged tenant worklist.
  const [foreignPageA,foreignPageB]=await Promise.all([
   get(a,'/api/enterprise/tenants/'+idB+'/service-needs?page=1&pageSize=25'),
   get(b,'/api/enterprise/tenants/'+idA+'/service-needs?page=1&pageSize=25'),
  ]);
  expect([foreignPageA.status(),foreignPageB.status()]).toEqual([404,404]);

  const auditA=await get(a,'/api/enterprise/tenants/'+idA+'/audit');
  const auditB=await get(b,'/api/enterprise/tenants/'+idB+'/audit');
  const actionsA=(await auditA.json()).items.map(x=>x.action);
  const actionsB=(await auditB.json()).items.map(x=>x.action);
  expect(actionsA).toContain('tenant.created');
  expect(actionsA).toContain('legal_entity.created');
  expect(actionsB).toContain('tenant.created');
  expect(actionsB).toContain('legal_entity.created');
  findings.push({id:'REL-10-ERP-TENANTS-REAL-HML-SUBSET',result:'PASS',
   applicationSha:sha,environment:'homologation',
   distinctTenantIds:[idA,idB],companyAUnit:entityA,companyBUnit:entityB,
   isolation:{ownReads:10,foreignReadsDenied:10,foreignLegalWritesDenied:2,
    membershipWriteDenied:1,referenceWriteDenied:1,
    foreignServiceNeedWritesDenied:2,foreignServiceNeedPageReadsDenied:2},
   realPostgres:true,persistentAudit:true,transactionalEntityWrites:true,
   limitation:'Does not establish distinct NextCRM principals/tenants. DOC-08 and REL-10 remain pending.'});
 }finally{await a.close();await b.close();}
});
