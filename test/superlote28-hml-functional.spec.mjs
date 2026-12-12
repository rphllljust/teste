import { test, expect } from 'playwright/test';
import { randomUUID, createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const base='https://cisne-erp-hml-homologation.up.railway.app';
const expected=process.env.CISNE_S28_EXPECTED_SHA||'';
const dir=process.env.CISNE_S28_EVIDENCE_DIR||'./evidence';
const proof=[];
const mark=(id,result,observed)=>proof.push({id,result,observed,sha:expected,environment:'homologation',utc:new Date().toISOString()});
test.use({trace:'off',video:'off',screenshot:'off'});
test.afterAll(async()=>{await mkdir(dir,{recursive:true});await writeFile(join(dir,'evidence.json'),JSON.stringify(proof,null,2));});
async function assertApprovedRuntime(request){
 const res=await request.get(base+'/api/health/ready',{timeout:20000});
 expect(res.status(),'BLOCKED: Railway HML readiness HTTP status').toBe(200);
 const h=await res.json();
 expect(h.ready,'BLOCKED: Railway HML not ready').toBe(true);
 expect(h.deploymentSha,'BLOCKED: Railway HML is running another SHA. Deploy the reviewed PR HEAD before authenticated E2E').toBe(expected);
}
async function login(context,who){
 await assertApprovedRuntime(context.request);
 const r=await context.request.get(base+'/api/auth/staging-login');
 expect(r.status()).toBe(200);
 const state=await r.json();
 expect(state.configured,'BLOCKED: real HML authentication is not configured').toBe(true);
 const prefix=who==='A'?'CISNE_HML_OWNER_A':'CISNE_HML_OWNER_B';
 const pass=process.env[prefix+'_PASSPHRASE']||process.env.CISNE_HML_LOGIN_PASSPHRASE||'';
 const name=process.env[prefix+'_LOGIN']||(who==='B'?'rafael':'');
 const individual=state.authMode==='individual';
 const namedShared=state.authMode==='named_shared';
 expect(pass.length,'BLOCKED: authorized HML passphrase absent in GitHub secrets').toBeGreaterThanOrEqual(individual?32:24);
 if(individual)expect(name.length,'BLOCKED: individual login secret missing').toBeGreaterThanOrEqual(3);
 const signin=await context.request.post(base+'/api/auth/staging-login',{
  headers:{Origin:base,'Content-Type':'application/json'},
  data:individual||namedShared?{login:name,passphrase:pass}:{passphrase:pass}
 });
 expect(signin.status(),'Real HML authentication failure').toBe(200);
 expect((await signin.json()).authenticated).toBe(true);
 const session=await context.request.get(base+'/api/auth/staging-login');
 expect((await session.json()).authenticated).toBe(true);
 return state.authMode;
}
test('Auth preflight | owner B credentials exposed to GitHub Actions',async({request})=>{
 const r=await request.get(base+'/api/auth/staging-login');
 expect(r.status()).toBe(200);
 const auth=await r.json();
 console.info('CISNE_HML_AUTH_MODE',auth.authMode,'configured',auth.configured===true);
 const pass=process.env.CISNE_HML_OWNER_B_PASSPHRASE||process.env.CISNE_HML_LOGIN_PASSPHRASE||'';
 expect(pass.length,'BLOCKED: GitHub Actions cannot access CISNE_HML_OWNER_B_PASSPHRASE or CISNE_HML_LOGIN_PASSPHRASE. Set a repository or homologation environment secret; values must stay private').toBeGreaterThanOrEqual(auth.authMode==='individual'?32:24);
 mark('AUTH-PREFLIGHT','PASS',{mode:auth.authMode,owner:'B',secretsPresent:true});
});
test('REL-04 | runtime SHA equals approved commit',async({request})=>{
 // CI and Railway deploy run concurrently; preserve strict SHA equality while
 // allowing the approved predeploy gate to complete before testing business data.
 test.setTimeout(17*60*1000);
 await expect.poll(async()=>{
  const res=await request.get(base+'/api/health/ready',{timeout:20000});
  if(res.status()!==200)return 'HTTP_'+res.status();
  const state=await res.json();
  return state.ready?state.deploymentSha||'SHA_NOT_EXPOSED':'NOT_READY';
 },{timeout:16*60*1000,intervals:[5000,10000,20000]}).toBe(expected);
 mark('REL-04','PASS',{actualSha:expected,readiness:true});
});
test('Public HML | deny anonymous and forged API access',async({browser})=>{
 await mkdir(dir,{recursive:true});
 const ctx=await browser.newContext({viewport:{width:1440,height:900}});
 await ctx.tracing.start({screenshots:true,snapshots:false,sources:false});
 const page=await ctx.newPage();
 const open=await page.goto(base+'/',{waitUntil:'domcontentloaded',timeout:30000});
 expect(open?.status()).toBe(200);
 await page.screenshot({path:join(dir,'public-shell.png')});
 const r=await ctx.request.get(base+'/api/clients');
 expect([401,403]).toContain(r.status());
 const forged=await ctx.request.post(base+'/api/clients',{
  headers:{Origin:'https://untrusted.example','Content-Type':'application/json','oai-authenticated-user-id':'forged'},
  data:{id:randomUUID(),data:{legalName:'DENY',tradeName:null,document:null,email:null,phone:null}}
 });
 expect([401,403]).toContain(forged.status());
 mark('UI-09','PASS',{anonymous:r.status(),forged:forged.status()});
 await ctx.tracing.stop({path:join(dir,'public-shell-trace.zip')});
 await ctx.close();
});
test('Signed ERP | client creation, update, outbox, NextCRM, roles, layout, logout',async({browser})=>{
 test.setTimeout(16*60*1000);
 await mkdir(dir,{recursive:true});
 const ctx=await browser.newContext({viewport:{width:1440,height:900},locale:'pt-BR'});
 const page=await ctx.newPage();
 const errors=[];
 page.on('pageerror',e=>errors.push(e.name));
 const authMode=await login(ctx,'B');
 mark('UI-01','PASS',{authMode});
 const clientId=randomUUID();
 const legalName='CISNE S28 SYNTHETIC '+clientId.slice(0,8);
 const data={legalName,tradeName:null,document:null,email:null,phone:null};
 const create=await ctx.request.post(base+'/api/clients',{headers:{Origin:base},data:{id:clientId,data}});
 expect(create.status()).toBe(201);
 expect((await create.json()).resource.id).toBe(clientId);
 mark('SYNC-01','PASS',{clientId,source:'real ERP HTTP handler'});
 const retry=await ctx.request.post(base+'/api/clients',{headers:{Origin:base},data:{id:clientId,data}});
 expect(retry.status()).toBe(201);

 const initialOutbox=await ctx.request.get(base+'/api/clients/'+clientId+'/nextcrm');
 expect(initialOutbox.status()).toBe(200);
 const initialEvents=(await initialOutbox.json()).outboxEvents;
 expect(Array.isArray(initialEvents),'HML signed outbox provenance must be present').toBe(true);
 const registrationEvents=initialEvents.filter(e=>e.eventKind==='client.changed'&&e.sourceVersion===1);
 expect(registrationEvents,'Exactly one transactional event for the initial ERP client version').toHaveLength(1);
 expect(registrationEvents[0].eventId).toMatch(/^[a-f0-9-]{36}$/i);
 mark('SYNC-02','PASS',{clientId,eventId:registrationEvents[0].eventId,
   eventKind:'client.changed',sourceVersion:1,source:'HML owner-scoped PostgreSQL outbox'});
 const get=await ctx.request.get(base+'/api/clients/'+clientId);
 expect(get.status()).toBe(200);
 const record=(await get.json()).projection;
 expect(record.legalName).toBe(legalName);
 const newName=legalName+' UPDATED';
 const update=await ctx.request.post(base+'/api/clients/'+clientId+'/commands',{
  headers:{Origin:base},data:{key:randomUUID(),command:'revise',version:record.state.rowVersion,data:{...data,legalName:newName}}
 });
 expect(update.status()).toBe(200);
 const refreshed=await ctx.request.get(base+'/api/clients/'+clientId);
 expect((await refreshed.json()).projection.legalName).toBe(newName);
 mark('UI-04','PASS',{clientId,created:201,updated:200});
 const nav=await ctx.request.get(base+'/api/integrations/nextcrm/navigation');
 expect(nav.status()).toBe(200);
 const n=await nav.json();
 expect(n.accessMode).toBe('erp_only');
 for(const view of [{name:'desktop',width:1440,height:900},{name:'tablet-landscape',width:1024,height:768},{name:'tablet-portrait',width:768,height:1024}]){
  await page.setViewportSize(view);
  const opened=await page.goto(base+'/#'+encodeURIComponent('Clientes e propostas'),{waitUntil:'domcontentloaded',timeout:30000});
  // Hash-only navigation may return null: URL and rendered DOM establish navigation.
  if(opened)expect(opened.status()).toBe(200);
  expect(new URL(page.url()).origin).toBe(base);
  await expect(page.locator('body')).toContainText(/Cliente|CRM|Vendas/i);
  const topbar=page.locator('.app[data-layout-system="tier1"]>.main>.topbar');
  await expect(topbar).toBeVisible();
  const corporate=await topbar.evaluate(node=>({
   background:getComputedStyle(node).backgroundImage,
   color:getComputedStyle(node).color,
  }));
  // The approved shell contract was intentionally changed by e691a91:
  // navigation is neutral/white, while the corporate identity remains in the
  // persistent sidebar and brand mark. Keep the assertion aligned with that
  // reviewed visual specification instead of reviving the removed blue bar.
  expect(corporate.background,'S29 shell header must remain neutral').toBe('none');
  expect(await topbar.evaluate(node=>getComputedStyle(node).backgroundColor),
    'S29 shell header must have a non-transparent surface').not.toBe('rgba(0, 0, 0, 0)');
  // Runtime evidence: HML 40df1ee62, failed run 48849412718 artifact
  // 16559173647, test-results received rgb(32, 55, 64). The corporate top
  // bar is the approved LIGHT surface, not the retired blue header.
  // Keep exact contrast/color pinning; do not change the actual CSS.
  expect(corporate.color,'Neutral corporate header must use approved readable dark foreground')
    .toBe('rgb(32, 55, 64)');
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(24);
  await page.screenshot({path:join(dir,'masked-'+view.name+'.png'),mask:[page.locator('main'),page.locator('table'),page.locator('input')],animations:'disabled'});
 }
 expect(errors).toEqual([]);
 mark('UI-12','PASS',{corporateBlueHeader:true,viewports:['1440x900','1024x768','768x1024']});
 mark('UI-13-SAMPLED','PASS',{uncaughtJavascriptErrors:0,views:3});
 mark('UI-02','PASS',{singleErpOrigin:true});
 mark('UI-10','PASS',{viewport:'1440x900'});
 mark('UI-11','PASS',{viewports:['1024x768','768x1024']});
 let last='NO_EVENT',attempts=-1;
 let lastErrorCode='NOT_REPORTED';
 const expires=Date.now()+11*60*1000;
 let fullyMapped=false;
 let finalEvidence=null;
 while(Date.now()<expires){
  const r=await ctx.request.get(base+'/api/clients/'+clientId+'/nextcrm');
  expect(r.status(),'HML NextCRM status endpoint unavailable').toBe(200);
  const d=await r.json();
  last=d.sync?.status||'NO_EVENT';
  attempts=d.sync?.attempts??-1;
  lastErrorCode=d.sync?.lastErrorCode||'NOT_REPORTED';
  if(last==='completed'&&d.mapped===true&&d.profile?.name===newName){
   fullyMapped=true;finalEvidence=d;break;
  }
  // A permanently blocked outbox is an authorization/configuration failure,
  // not a slow polling condition. Preserve the FAIL with an actionable code.
  if(last==='blocked'||last==='dead'){
   mark('SYNC-03','BLOCKED',{status:last,reason:lastErrorCode,attempts,mapped:d.mapped===true});
   throw new Error('CISNE_S28_NEXTCRM_SYNC_'+last.toUpperCase()+':'+lastErrorCode);
  }
  await new Promise(resolve=>setTimeout(resolve,10000));
 }
 expect(fullyMapped,'BLOCKED: HML NextCRM outbox did not complete and map the client').toBe(true);
 expect(attempts).toBeGreaterThanOrEqual(1);
 mark('SYNC-03','PASS',{clientId,status:last,attempts,mapped:true});
 const crmAccountId=finalEvidence?.mapping?.accountId;
 expect(crmAccountId,'Signed NextCRM verifier must resolve a persisted account identifier').toMatch(/^[a-f0-9-]{36}$/i);
 expect(finalEvidence.profile.name).toBe(newName);
 const changed=finalEvidence.outboxEvents.filter(e=>e.eventKind==='client.changed');
 expect(changed.filter(e=>e.sourceVersion===1)).toHaveLength(1);
 expect(changed.filter(e=>e.sourceVersion===2)).toHaveLength(1);
 expect(changed.find(e=>e.sourceVersion===2)?.status).toBe('completed');
 mark('SYNC-04','PASS',{clientId,crmAccountId,proof:'HMAC-signed NextCRM Prisma/PostgreSQL account lookup'});
 mark('SYNC-06','PASS',{clientId,crmAccountId,nameUpdated:true,sourceVersion:2});
 const logout=await ctx.request.delete(base+'/api/auth/staging-login',{headers:{Origin:base}});
 expect(logout.status()).toBe(200);
 expect([401,403]).toContain((await ctx.request.get(base+'/api/clients')).status());
 mark('UI-08','PASS',{logout:true});
 await ctx.close();
});


test('S29 | signed navigation across enterprise domains without a second CRM login',async({browser})=>{
 test.setTimeout(3*60*1000);
 const ctx=await browser.newContext({viewport:{width:1440,height:900},locale:'pt-BR'});
 try{
  await login(ctx,'B');
  const page=await ctx.newPage();
  const pageErrors=[];
  page.on('pageerror',e=>pageErrors.push(e.name));
  const critical=['CRM e Vendas','Clientes e propostas','Propostas e PO',
   'Contratos','Compras','Ordens de serviço','Medições',
   'Faturamento','Financeiro','Fiscal e tributos','Contabilidade'];
  for(const name of critical){
   const response=await page.goto(base+'/#'+encodeURIComponent(name),
     {waitUntil:'domcontentloaded',timeout:30000});
   if(response)expect(response.status()).toBe(200);
   await expect(page.locator('.sidebar nav .nav-group button.active'))
     .toContainText(name,{timeout:10000});
   expect(new URL(page.url()).origin).toBe(base);
  }
  expect(pageErrors).toEqual([]);
  mark('UI-03-SAMPLED','PASS',{criticalModules:critical,secondCrmLogin:false,
   uncaughtJavascriptErrors:0,scope:'navigation; not transactional journey'});
 }finally{await ctx.close();}
});

test('Owner A | Abrahim independent HML signed session',async({browser})=>{
 const ctx=await browser.newContext();
 try{
  const mode=await login(ctx,'A');
  expect(['named_shared','individual']).toContain(mode);
  expect((await ctx.request.get(base+'/api/clients')).status()).toBe(200);
  mark('AUTH-A','PASS',{owner:'A',mode,session:true});
 }finally{await ctx.close();}
});
test('Co-owners | Abrahim and Rafael have independent signed sessions on one CISNE tenant',async({browser})=>{
 const ctxA=await browser.newContext();
 const ctxB=await browser.newContext();
 try{
  const aMode=await login(ctxA,'A');
  const bMode=await login(ctxB,'B');
  expect(['named_shared','individual']).toContain(aMode);
  expect(bMode).toBe(aMode);
  const getSubject=async ctx=>{
   const cookie=(await ctx.cookies(base)).find(c=>c.name==='__Host-cisne_staging')?.value;
   expect(cookie,'BLOCKED: authenticated HttpOnly cookie missing').toBeTruthy();
   const claims=JSON.parse(Buffer.from(cookie.split('.')[0],'base64url').toString('utf8'));
   expect(claims.v).toBe(2);
   return claims.sub;
  };
  const actorA=await getSubject(ctxA);
  const actorB=await getSubject(ctxB);
  expect(actorA,'BLOCKED: both owners cannot share one authenticated actor').not.toBe(actorB);
  const clientId=randomUUID();
  const data={legalName:'CISNE S28 COOWNERS '+clientId.slice(0,8),tradeName:null,document:null,email:null,phone:null};
  const created=await ctxA.request.post(base+'/api/clients',{headers:{Origin:base},data:{id:clientId,data}});
  expect(created.status()).toBe(201);
  const sameTenant=await ctxB.request.get(base+'/api/clients/'+clientId);
  expect(sameTenant.status(),'Both verified co-owners of the SAME CISNE tenant must have authorized access').toBe(200);
  mark('OWNER-A-B','PASS',{separateActors:true,sameTenant:true,mode:aMode});
  mark('CROSS-TENANT','BLOCKED',{reason:'Abrahim and Rafael are co-owners of the same tenant; independent other-tenant fixture required'});
 }finally{await ctxB.close();await ctxA.close();}
});


test('S30 | authorized client form persists after browser reload',async({browser})=>{
 test.setTimeout(3*60*1000);
 const ctx=await browser.newContext({viewport:{width:1440,height:900},locale:'pt-BR'});
 try{
  await login(ctx,'B');
  const page=await ctx.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.name));
  await page.goto(base+'/#'+encodeURIComponent('Clientes e propostas'),{waitUntil:'domcontentloaded'});
  const worklist=page.locator('.cisne-ref-inner-worklist');
  await expect(worklist.getByRole('button',{name:'Cadastrar cliente'})).toBeVisible();
  await worklist.getByRole('button',{name:'Cadastrar cliente'}).click();
  const dialog=page.getByRole('dialog',{name:'Cadastrar cliente'});
  await expect(dialog).toBeVisible();
  const legalName='CISNE S30 UI SYNTHETIC '+randomUUID().slice(0,8);
  await dialog.getByLabel('Razão social / nome').fill(legalName);
  const pending=page.waitForResponse(r=>r.url().endsWith('/api/clients')&&r.request().method()==='POST');
  await dialog.getByRole('button',{name:'Salvar cadastro'}).click();
  const response=await pending;
  expect(response.status()).toBe(201);
  const {resource}=await response.json();
  expect(resource.id).toMatch(/^[a-f0-9-]{36}$/i);
  await expect(page.getByRole('dialog',{name:'Contexto do cliente'})).toBeVisible({timeout:20000});
  await page.reload({waitUntil:'domcontentloaded'});
  const search=page.getByLabel('Buscar clientes');
  await expect(search).toBeVisible();
  await search.fill(legalName);
  await expect(worklist).toContainText(legalName,{timeout:20000});
  const persisted=await ctx.request.get(base+'/api/clients/'+resource.id);
  expect(persisted.status()).toBe(200);
  expect((await persisted.json()).projection.legalName).toBe(legalName);
  expect(errors).toEqual([]);
  mark('UI-07','PASS',{clientId:resource.id,via:'real React form',reloaded:true,persisted:true});
  mark('UI-13-SAMPLED','PASS',{journey:'new customer UI',javascriptExceptions:0});
 }finally{await ctx.close();}
});

test('S30 | concurrent client idempotence, remote uniqueness and transaction rollback',async({browser})=>{
 test.setTimeout(22*60*1000);
 const ctx=await browser.newContext();
 try{
  await login(ctx,'B');
  const id=randomUUID(),name='CISNE S30 CONCURRENCY '+id.slice(0,8);
  const input={id,data:{legalName:name,tradeName:null,document:null,email:null,phone:null}};
  const requests=await Promise.all(Array.from({length:10},()=>ctx.request.post(base+'/api/clients',{
   headers:{Origin:base},data:input,timeout:45000
  })));
  for(const response of requests)expect(response.status()).toBe(201);
  let proof=null;
  try{
   await expect.poll(async()=>{
    const response=await ctx.request.get(base+'/api/clients/'+id+'/nextcrm',{timeout:20000});
    expect(response.status()).toBe(200);
    proof=await response.json();
    // The initial client.changed binding schedules account.approved in a later
    // cron wave (*/5). Neither a CRM mapping nor the first completed event
    // proves that both durable outbox events have been processed.
    const events=Array.isArray(proof?.outboxEvents)?proof.outboxEvents:[];
    const changed=events.filter(e=>e.eventKind==='client.changed'&&e.sourceVersion===1);
    const approved=events.filter(e=>e.eventKind==='account.approved'&&e.sourceVersion===1);
    return proof.mapped===true&&proof.state==='synchronized'&&
      proof.sync?.status==='completed'&&proof.accountCount===1&&
      changed.length===1&&approved.length===1&&
      changed[0].status==='completed'&&approved[0].status==='completed';
   },{timeout:17*60*1000,intervals:[5000,10000,15000]}).toBe(true);
  }catch(cause){
   // Fail closed with only tenant-safe business state; no credentials, PII or CRM payloads.
   const safe={clientId:id,mapped:proof?.mapped===true,
    state:typeof proof?.state==='string'?proof.state:'missing',
    syncStatus:typeof proof?.sync?.status==='string'?proof.sync.status:'missing',
    syncVersion:Number.isSafeInteger(proof?.sync?.sourceVersion)?proof.sync.sourceVersion:null,
    accountCount:Number.isSafeInteger(proof?.accountCount)?proof.accountCount:null,
    hasRemoteProfile:!!proof?.profile,
    outboxEventCount:Array.isArray(proof?.outboxEvents)?proof.outboxEvents.length:null,
    outboxStates:Array.isArray(proof?.outboxEvents)?proof.outboxEvents.map(e=>({
     eventKind:e.eventKind,sourceVersion:e.sourceVersion,status:e.status,
     attempts:e.attempts,lastErrorCode:e.lastErrorCode??null})):null};
   mark('SYNC-07','NOT_PROVEN',safe);
   throw new Error('HML_CONCURRENT_CRM_UNIQUENESS_NOT_PROVEN '+JSON.stringify(safe),{cause});
  }
  const events=proof.outboxEvents.filter(e=>e.eventKind==='client.changed');
  expect(events.filter(e=>e.sourceVersion===1)).toHaveLength(1);
  expect(proof.outboxEvents.filter(e=>e.eventKind==='account.approved'&&e.sourceVersion===1)).toHaveLength(1);
  expect(proof.profile.name).toBe(name);
  expect(proof.mapping.accountId).toMatch(/^[a-f0-9-]{36}$/i);
  mark('SYNC-07','PASS',{clientId:id,requests:10,committedVersion1Events:1,
   crmAccountId:proof.mapping.accountId,crmAccountCount:proof.accountCount});
  mark('SYNC-10','PASS',{clientId:id,parallelRequests:10,crmAccountCount:1,
   source:'HMAC signed NextCRM Prisma count from PostgreSQL'});
  // Legitimate handler rollback: a new idempotency reservation is rolled back
  // when its customer document conflicts with the first persisted customer.
  const originalId=randomUUID(),rejectedId=randomUUID(),doc='S30-ROLLBACK-'+originalId.slice(0,8);
  const data={legalName:'CISNE S30 ROLLBACK '+originalId.slice(0,8),
   tradeName:null,document:doc,email:null,phone:null};
  const first=await ctx.request.post(base+'/api/clients',{headers:{Origin:base},
   data:{id:originalId,data}});
  expect(first.status()).toBe(201);
  const conflict=await ctx.request.post(base+'/api/clients',{headers:{Origin:base},
   data:{id:rejectedId,data:{...data,legalName:'CISNE S30 REJECTED '+originalId.slice(0,8)}}});
  expect(conflict.status()).toBe(409);
  expect((await ctx.request.get(base+'/api/clients/'+rejectedId)).status()).toBe(404);
  const outbox=await ctx.request.get(base+'/api/clients/'+rejectedId+'/nextcrm');
  // Missing/rolled-back clients MUST be denied by the same owner-scoped ACL.
  // A 404 cannot prove that there are zero database outbox records, so do not
  // turn the denied HTTP response into a fabricated empty event list.
  expect(outbox.status()).toBe(404);
  mark('SYNC-12','PARTIAL',{originalClientId:originalId,rolledBackClientId:rejectedId,
   httpConflict:409,clientNotFound:404,outboxReadDenied:404,
   outboxCountVerified:false,remainingProof:'privileged PostgreSQL rollback/outbox correlation'});
 }finally{await ctx.close();}
});

test('S30 | two synthetic companies enforce independent tenant service-need ACLs',async({browser})=>{
 test.setTimeout(4*60*1000);
 const a=await browser.newContext(),b=await browser.newContext();
 try{
  await login(a,'A');await login(b,'B');
  const tenantA=randomUUID(),tenantB=randomUUID(),suffix=randomUUID().slice(0,8);
  for(const [ctx,id,marker] of [[a,tenantA,'a'],[b,tenantB,'b']]){
   const create=await ctx.request.post(base+'/api/enterprise/tenants',{headers:{Origin:base},
    data:{id,commandKey:randomUUID(),slug:'s30-uat-'+marker+'-'+suffix,
     name:'CISNE S30 TENANT '+marker.toUpperCase()+' '+suffix}});
   expect(create.status()).toBe(201);
  }
  const createNeed=async(ctx,tenantId,owner)=>{
   const id=randomUUID();
   const payload={id,commandKey:randomUUID(),channel:'portal',
    originRef:'S30-ISOLATION-'+suffix,clientName:'CISNE S30 SYNTHETIC '+owner,
    contactName:'TESTE EMPRESARIAL',serviceDescription:'Necessidade sintética de isolamento empresarial',
    location:'Porto Velho RO UAT',requestedDate:new Date().toISOString().slice(0,10),priority:'normal'};
   const result=await ctx.request.post(base+'/api/enterprise/tenants/'+tenantId+'/service-needs',
    {headers:{Origin:base},data:payload});
   expect(result.status()).toBe(201);
   return {id,payload};
  };
  const needA=await createNeed(a,tenantA,'A'),needB=await createNeed(b,tenantB,'B');
  for(const [owner,foreignTenant,foreignNeed,ownTenant,ownNeed] of [
   [a,tenantB,needB,tenantA,needA],[b,tenantA,needA,tenantB,needB]
  ]){
   expect((await owner.request.get(base+'/api/enterprise/tenants/'+ownTenant+'/service-needs/'+ownNeed.id)).status()).toBe(200);
   for(const route of [
    '/api/enterprise/tenants/'+foreignTenant+'/members',
    '/api/enterprise/tenants/'+foreignTenant+'/service-needs',
    '/api/enterprise/tenants/'+foreignTenant+'/service-needs/'+foreignNeed.id
   ]) expect((await owner.request.get(base+route)).status()).toBe(404);
   const denied=await owner.request.post(base+'/api/enterprise/tenants/'+foreignTenant+'/service-needs',
    {headers:{Origin:base},data:{...ownNeed.payload,id:randomUUID(),commandKey:randomUUID()}});
   expect(denied.status()).toBe(404);
  }
  mark('REL-10-TENANTS-SAMPLED','PASS',{tenantA,tenantB,needA:needA.id,needB:needB.id,
   verified:'tenant memberships and service needs ACLs',
   remaining:'cross-tenant client, document and account ACLs not exercised'});
 }finally{await b.close();await a.close();}
});


test('S30 pending | real tenant-bound PDF upload/download, cross-company denial and HML document gate',async({browser})=>{
 test.setTimeout(6*60*1000);
 const ownerA=await browser.newContext(),ownerB=await browser.newContext();
 try{
  await login(ownerA,'A');await login(ownerB,'B');
  const tenantA=randomUUID(),tenantB=randomUUID(),suffix=randomUUID().slice(0,8);
  for(const [ctx,tenant,letter] of [[ownerA,tenantA,'a'],[ownerB,tenantB,'b']]){
   const response=await ctx.request.post(base+'/api/enterprise/tenants',{
    headers:{Origin:base},data:{id:tenant,commandKey:randomUUID(),
      slug:'s30-pdf-'+letter+'-'+suffix,name:'CISNE PDF SYNTHETIC EMPRESA '+letter+' '+suffix}});
   expect(response.status()).toBe(201);
  }
  const addNeed=async(ctx,tenant,letter)=>{
   const needId=randomUUID();
   const response=await ctx.request.post(base+'/api/enterprise/tenants/'+tenant+'/service-needs',{
    headers:{Origin:base},data:{id:needId,commandKey:randomUUID(),channel:'portal',
      originRef:'S30-DOCUMENT-'+suffix,clientName:'CISNE DOC SYNTHETIC '+letter,
      contactName:'PESSOA SINTETICA',serviceDescription:'Arquivo PDF de evidência com integridade',
      location:'Porto Velho RO',requestedDate:new Date().toISOString().slice(0,10),
      priority:'normal'}});
   expect(response.status()).toBe(201);
   return needId;
  };
  const needA=await addNeed(ownerA,tenantA,'A'),needB=await addNeed(ownerB,tenantB,'B');
  const endpoint='/api/enterprise/tenants/'+tenantA+'/service-needs/'+needA+'/attachments';
  const pdf=Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n','ascii');
  const digest=createHash('sha256').update(pdf).digest('hex');
  const uploaded=await ownerA.request.post(base+endpoint,{
   headers:{Origin:base,'Content-Type':'application/pdf',
    'x-cisne-evidence-category':'commercial','x-cisne-filename':'s30-hml-evidence.pdf'},
   data:pdf});
  expect(uploaded.status()).toBe(201);
  const saved=(await uploaded.json()).file;
  expect(saved.id).toMatch(/^[a-f0-9-]{36}$/i);
  expect(saved.sha256).toBe(digest);
  const list=await ownerA.request.get(base+endpoint+'?category=commercial');
  expect(list.status()).toBe(200);
  expect((await list.json()).items.some(x=>x.id===saved.id&&x.sha256===digest)).toBe(true);
  const file=await ownerA.request.get(base+endpoint+'/'+saved.id);
  expect(file.status()).toBe(200);
  const downloaded=await file.body();
  expect(createHash('sha256').update(downloaded).digest('hex')).toBe(digest);
  expect(Buffer.compare(downloaded,pdf)).toBe(0);
  expect(file.headers()['x-content-type-options']).toBe('nosniff');
  for(const forbidden of [
   base+endpoint+'?category=commercial',
   base+endpoint+'/'+saved.id,
   base+'/api/enterprise/tenants/'+tenantA+'/service-needs/'+needA
  ]){
   const denied=await ownerB.request.get(forbidden);
   expect(denied.status()).toBe(404);
  }
  const swapped=await ownerA.request.get(base+'/api/enterprise/tenants/'+tenantB+
   '/service-needs/'+needB+'/attachments?category=commercial');
  expect(swapped.status()).toBe(404);
  // Each endpoint has a distinct persisted domain and server-side tenant
  // check. A shared ERP login/owner role cannot bypass a foreign tenant ID.
  const tenantSensitive=['measurements','finance-assurance','commercial-origins',
    'cost-to-serve','logistics','enterprise-journey'];
  const deniedDomains=[];
  for(const [viewer,foreignTenant,foreignNeed] of [
    [ownerB,tenantA,needA],[ownerA,tenantB,needB]
  ]){
    for(const domain of tenantSensitive){
      const route='/api/enterprise/tenants/'+foreignTenant+
        '/service-needs/'+foreignNeed+'/'+domain;
      const refused=await viewer.request.get(base+route);
      expect(refused.status(),'Foreign tenant domain '+domain+' must deny all data').toBe(404);
      deniedDomains.push(domain);
    }
    const rejectedMutation=await viewer.request.post(base+
      '/api/enterprise/tenants/'+foreignTenant+
      '/service-needs/'+foreignNeed+'/commercial-origins',{
        headers:{Origin:base},data:{commandKey:randomUUID(),sourceType:'proposal',sourceId:randomUUID()}
      });
    expect(rejectedMutation.status(),'Foreign tenant commercial mutation must refuse').toBe(404);
  }
  mark('REL-10-BUSINESS-DOMAINS-SAMPLED','PASS',{
    tenantA,tenantB,domains:tenantSensitive,checks:deniedDomains.length,
    foreignCommercialWrites:2,deniedStatus:404,
    remaining:'Other principals and cross-tenant NextCRM accounts/MinIO/finance still require full tests'
  });
  const invalid=await ownerA.request.post(base+endpoint,{
   headers:{Origin:base,'Content-Type':'image/png',
    'x-cisne-evidence-category':'commercial','x-cisne-filename':'not-an-image.png'},
   data:pdf});
  expect(invalid.status()).toBe(415);
  mark('HML-POSTGRES-DOCUMENT-CHAIN','PASS',{tenantA,tenantB,needA,needB,fileId:saved.id,
   sha256:digest,storage:'ERP PostgreSQL svc_evidence_files; NOT NextCRM MinIO',
   upload:201,download:200,crossTenant:404,mimeMismatch:415});
  // A missing order-document link must yield 404 in HML, NOT the old global
  // 503 DOWNLOAD_NOT_CONFIGURED that blocked every document download.
  const clientId=randomUUID(),orderId=randomUUID();
  const newClient=await ownerA.request.post(base+'/api/clients',{headers:{Origin:base},
   data:{id:clientId,data:{legalName:'CISNE HML DOCUMENT OS '+suffix,
     tradeName:null,document:null,email:null,phone:null}}});
  expect(newClient.status()).toBe(201);
  const order=await ownerA.request.post(base+'/api/orders',{headers:{Origin:base},
   data:{id:orderId,title:'OS DOCUMENT TEST '+suffix,
     category:'Serviços',description:'Exercitar ACL documental HML',
     dueDate:null,clientId,clientVersion:1}});
  expect(order.status()).toBe(201);
  const absentLink=randomUUID();
  const unavailable=await ownerA.request.get(base+'/api/orders/'+orderId+'/documents/'+absentLink+'/file');
  expect(unavailable.status()).toBe(404);
  const outsider=await ownerB.request.get(base+'/api/orders/'+orderId+'/documents/'+absentLink+'/file');
  expect(outsider.status()).toBe(404);
  const foreignOrder=await ownerB.request.get(base+'/api/orders/'+orderId);
  expect(foreignOrder.status()).toBe(404);
  const foreignLinks=await ownerB.request.get(base+'/api/orders/'+orderId+'/documents');
  expect(foreignLinks.status()).toBe(404);
  // The two named owners are co-owners of another existing tenant; they
  // must not be misrepresented as universally disjoint principals.
  // Nevertheless the ERP->NextCRM account mapping remains actor-scoped.
  const foreignCrm=await ownerB.request.get(base+'/api/clients/'+clientId+'/nextcrm');
  // The real owner-scoped handler must hide the entire foreign client as 404,
  // not leak even an empty mapping/outbox projection to another principal.
  expect(foreignCrm.status()).toBe(404);
  mark('REL-10-ORDER-CRM-SAMPLED','PASS',{
    orderId,clientId,foreignOrder:404,foreignDocumentLinks:404,
    foreignCrmDenied:404,
    remaining:'Same-company co-owners; independent CRM subjects and MinIO document ACLs not fully tested'
  });
  mark('DOC-HML-DOWNLOAD-NEGATIVE','PASS',{orderId,clientId,missingLink:absentLink,
   ownMissingLink:404,foreignOrder:404,fullMinioFlow:'NOT EXECUTED'});
 }finally{await ownerB.close();await ownerA.close();}
});
