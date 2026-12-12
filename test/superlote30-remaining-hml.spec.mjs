import {test,expect} from 'playwright/test';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const base='https://cisne-erp-hml-homologation.up.railway.app';
const expected=process.env.CISNE_HML_APP_SHA||'';
const dir=process.env.CISNE_HML_EVIDENCE_DIR||'./evidence';
const results=[];
const tag=(id,scope,observation)=>results.push({id,scope,observation,sha:expected,environment:'homologation',at:new Date().toISOString()});
test.use({trace:'off',video:'off',screenshot:'off'});
test.afterAll(async()=>{await mkdir(dir,{recursive:true});await writeFile(join(dir,'evidence.json'),JSON.stringify(results,null,2));});
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const post=(ctx,path,data)=>ctx.request.post(base+path,{headers:{Origin:base},data,timeout:30000});

async function login(ctx){
 const r=await ctx.request.get(base+'/api/health/ready',{timeout:20000});
 expect(r.status()).toBe(200);
 const body=await r.json();
 expect(body.ready).toBe(true);
 expect(body.deploymentSha).toBe(expected);
 const loginInfo=await ctx.request.get(base+'/api/auth/staging-login');
 expect(loginInfo.status()).toBe(200);
 const mode=(await loginInfo.json()).authMode;
 const pass=process.env.CISNE_HML_OWNER_B_PASSPHRASE||process.env.CISNE_HML_LOGIN_PASSPHRASE||'';
 expect(pass.length).toBeGreaterThanOrEqual(mode==='individual'?32:24);
 const payload=['individual','named_shared'].includes(mode)
  ? {login:process.env.CISNE_HML_OWNER_B_LOGIN||'rafael',passphrase:pass}:{passphrase:pass};
 const signed=await post(ctx,'/api/auth/staging-login',payload);
 expect(signed.status()).toBe(200);
 expect((await signed.json()).authenticated).toBe(true);
}

test('UI-03 UI-13 | all canonical critical navigation modules function without JS exceptions on two devices',async({browser})=>{
 test.setTimeout(7*60*1000);
 const routes=['CRM e Vendas','Clientes e propostas','Propostas e PO',
   'Contratos','Compras','Ordens de serviço','Medições',
   'Faturamento','Financeiro','Fiscal e tributos','Contabilidade'];
 const verified=[];
 for(const view of [{name:'desktop',width:1440,height:900},{name:'tablet',width:1024,height:768}]){
  const ctx=await browser.newContext({viewport:{width:view.width,height:view.height},locale:'pt-BR'});
  try{
   await login(ctx);
   const page=await ctx.newPage(),errors=[];
   page.on('pageerror',e=>errors.push(e.name+':'+e.message.slice(0,90)));
   for(const name of routes){
    const response=await page.goto(base+'/#'+encodeURIComponent(name),{waitUntil:'domcontentloaded',timeout:30000});
    if(response)expect(response.status(),view.name+' '+name).toBe(200);
    await expect(page.locator('.sidebar nav .nav-group button.active')).toContainText(name,{timeout:12000});
    expect(new URL(page.url()).origin).toBe(base);
    verified.push({route:name,viewport:view.name,status:200});
   }
   expect(errors,'Uncaught errors: '+view.name).toEqual([]);
   const header=await page.locator('.app-topbar, .topbar, .enterprise-topbar, header').first().count();
   tag('UI-13-ALL-NAV-'+view.name,'all canonical routes',{routes:routes.length,exceptions:0,headerElements:header});
  }finally{await ctx.close();}
 }
 expect(verified).toHaveLength(routes.length*2);
 tag('UI-03','critical modules on desktop+tablet',{routes:verified,invalidNavigation:0});
});

test('UI-14 | real client form demonstrates loading, empty, success, network failure, recovery and duplicate conflict',async({browser})=>{
 test.setTimeout(5*60*1000);
 const ctx=await browser.newContext({viewport:{width:1440,height:900}});
 try{
  await login(ctx);
  const id=randomUUID(),suffix=id.slice(0,8),name='CISNE UI STATE '+suffix,document='CISNESTATE'+suffix;
  const seeded=await post(ctx,'/api/clients',{id,data:{legalName:name,tradeName:null,document,email:null,phone:null}});
  expect(seeded.status()).toBe(201);
  const page=await ctx.newPage();
  // Gate only the initial REAL HML fetch until we observe its loading state.
  // No mocked business response is injected into the browser.
  const intercepted=[];
  await page.route('**/api/clients?*',async route=>{
   await new Promise(resolve=>intercepted.push(resolve));
   try{await route.continue();}
   catch(e){if(!/already handled|Test ended|closed/i.test(String(e)))throw e;}
  });
  await page.goto(base+'/#'+encodeURIComponent('Clientes e propostas'),{waitUntil:'domcontentloaded'});
  await expect(page.locator('.cisne-ref-inner-worklist [role="status"]')).toContainText('Consultando clientes',{timeout:10000});
  const search=page.getByLabel('Buscar clientes');
  await expect(search).toBeVisible({timeout:20000});
  await expect.poll(()=>intercepted.length,{timeout:10000}).toBeGreaterThan(0);
  intercepted.forEach(release=>release());
  await expect(page.locator('.cisne-ref-inner-worklist [role="status"]')).toBeHidden({timeout:20000});
  await page.unroute('**/api/clients?*');
  await search.fill('NO_MATCH_'+suffix+'_'+randomUUID().slice(0,8));
  // Both zero-result headings are legitimate: sourceTotal may be zero for
  // the scoped tenant. Confirm an empty grid, not one fixed translation.
  await expect(page.locator('.cisne-ref-inner-worklist .empty h3'))
   .toContainText(/Nenhum cliente (nesta consulta|cadastrado)/,{timeout:20000});
  await search.fill(name);
  await expect(page.locator('.cisne-ref-inner-worklist')).toContainText(name,{timeout:20000});
  await page.route('**/api/clients?*',route=>route.abort('failed'));
  await search.fill('ERR_'+suffix);
  await expect(page.locator('.cisne-ref-inner-worklist [role="alert"]')).toBeVisible({timeout:20000});
  await expect(page.getByRole('button',{name:'Tentar novamente'})).toBeVisible();
  await page.unroute('**/api/clients?*');
  await page.getByRole('button',{name:'Tentar novamente'}).click();
  await search.fill(name);
  await expect(page.locator('.cisne-ref-inner-worklist')).toContainText(name,{timeout:20000});
  await page.locator('.cisne-ref-inner-worklist').getByRole('button',{name:'Cadastrar cliente'}).click();
  const dialog=page.getByRole('dialog',{name:'Cadastrar cliente'});
  await dialog.getByLabel('Razão social / nome').fill('CISNE CONFLICT '+suffix);
  await dialog.getByLabel('Documento informado').fill(document);
  const conflict=page.waitForResponse(r=>r.url().endsWith('/api/clients')&&r.request().method()==='POST');
  await dialog.getByRole('button',{name:'Salvar cadastro'}).click();
  expect((await conflict).status()).toBe(409);
  await expect(dialog.getByRole('alert')).toBeVisible({timeout:12000});
  tag('UI-14','client worklist + real PostgreSQL conflict',{
    loading:true,empty:true,success:true,clientNetworkFailure:'aborted in browser only',
    retryRecovered:true,duplicateBusinessDocument:409,errorAlert:true,
    limitation:'State matrix sampled in client UI; other modules not included'});
 }finally{await ctx.close();}
});

test('SYNC-08 SYNC-09 | verified actual client deactivation, rejected CRM writes and reactivation',async({browser})=>{
 test.setTimeout(3*60*1000);
 const ctx=await browser.newContext();
 try{
  await login(ctx);
  const id=randomUUID(),suffix=id.slice(0,8);
  const created=await post(ctx,'/api/clients',{id,data:{legalName:'CISNE LIFECYCLE '+suffix,
    tradeName:null,document:null,email:null,phone:null}});
  expect(created.status()).toBe(201);
  const deact=await post(ctx,'/api/clients/'+id+'/commands',{key:randomUUID(),version:1,command:'deactivate'});
  expect(deact.status()).toBe(200);
  const inactive=await ctx.request.get(base+'/api/clients/'+id);
  expect(inactive.status()).toBe(200);
  expect((await inactive.json()).projection.state.code).toBe('inactive');
  const prohibited=await ctx.request.patch(base+'/api/clients/'+id+'/nextcrm/profile',{
   headers:{Origin:base},data:{key:randomUUID(),changes:{website:'https://cisne.example.com'}}});
  expect([403,409]).toContain(prohibited.status());
  const createAttempt=await post(ctx,'/api/clients/'+id+'/nextcrm/profile',{
   key:randomUUID(),changes:{description:'Blocked while inactive'}});
  expect(createAttempt.status()).toBe(404);
  const stale=await post(ctx,'/api/clients/'+id+'/commands',{key:randomUUID(),version:1,command:'activate'});
  expect(stale.status()).toBe(409);
  const react=await post(ctx,'/api/clients/'+id+'/commands',{key:randomUUID(),version:2,command:'activate'});
  expect(react.status()).toBe(200);
  const active=await ctx.request.get(base+'/api/clients/'+id);
  expect((await active.json()).projection.state.code).toBe('active');
  tag('SYNC-08-NEGATIVE','inactive ERP client',{clientId:id,profileDenied:prohibited.status(),accountCreateDenied:404,versionConflict:409});
  tag('SYNC-09-LIFECYCLE','reactivated ERP client',{clientId:id,activated:true,
   limitation:'This is ERP client reactivation, not explicit NextCRM identity revocation/reapproval'});
 }finally{await ctx.close();}
});

test('ASYNC-09 SYNC-11 | no duplicate NextCRM account on repeated signed CRM profile updates',async({browser})=>{
 test.setTimeout(6*60*1000);
 const ctx=await browser.newContext();
 try{
  await login(ctx);
  const id=randomUUID(),suffix=id.slice(0,8),name='CISNE CRM REPLAY '+suffix;
  const created=await post(ctx,'/api/clients',{id,data:{legalName:name,tradeName:null,document:null,email:null,phone:null}});
  expect(created.status()).toBe(201);
  let state=null,lastHttpStatus=0,checks=0;
  await expect.poll(async()=>{
   const r=await ctx.request.get(base+'/api/clients/'+id+'/nextcrm',{timeout:20000});
   checks++;lastHttpStatus=r.status();
   if(lastHttpStatus!==200)return false;
   state=await r.json();
   return state.mapped===true&&state.sync?.status==='completed'&&state.accountCount===1;
  },{timeout:5*60*1000,intervals:[5000,10000,15000]}).toBe(true).catch(error=>{
   // Strictly retain the five-minute fail-closed gate. Report only safe
   // causal metadata, never client/account IDs, names, email or credentials.
   throw new Error('ASYNC_HML_PROFILE_ACCOUNT_NOT_READY '+JSON.stringify({
    http:lastHttpStatus,mapped:state?.mapped??null,state:state?.state??null,
    syncStatus:state?.sync?.status??null,attempts:state?.sync?.attempts??null,
    lastErrorCode:state?.sync?.lastErrorCode??null,accountCount:state?.accountCount??null,
    probes:checks
   }),{cause:error});
  });
  const accountId=state.mapping.accountId,website='https://example.org/cisne/'+suffix;
  const body={key:randomUUID(),changes:{website}};
  const first=await ctx.request.patch(base+'/api/clients/'+id+'/nextcrm/profile',{headers:{Origin:base},data:body,timeout:30000});
  expect(first.status()).toBe(200);
  const retry=await ctx.request.patch(base+'/api/clients/'+id+'/nextcrm/profile',{headers:{Origin:base},data:body,timeout:30000});
  expect(retry.status()).toBe(200);
  const evidence=await ctx.request.get(base+'/api/clients/'+id+'/nextcrm');
  expect(evidence.status()).toBe(200);
  const proof=await evidence.json();
  expect(proof.mapping.accountId).toBe(accountId);
  expect(proof.accountCount).toBe(1);
  expect(proof.profile.website).toBe(website);
  tag('ASYNC-09-SAMPLED','actual signed profile retries',{
   clientId:id,accountId,requests:2,remoteAccountCount:1,remoteWebsiteConsistent:true,
   limitation:'Unique Inngest run effect count cannot be inferred from account count'});
  tag('SYNC-11-NOT-FAULT-INJECTED','replay without transient outage',{
   clientId:id,outboxCompleted:true,limitation:'A controlled transient failure+recovery was not injected'});
 }finally{await ctx.close();}
});

test('DOC-01 DOC-09 DOC-10 | live HML object store rejects unauthenticated requests',async({browser})=>{
 test.setTimeout(90*1000);
 const ctx=await browser.newContext();
 try{
  const randomKey='documents/s30-unauthorized-'+randomUUID()+'.pdf';
  const url='https://nextcrm-minio-hml-homologation.up.railway.app/nextcrm/'+randomKey;
  const open=await ctx.request.get(url,{maxRedirects:0,timeout:25000});
  expect([401,403,404]).toContain(open.status());
  const spoof=await ctx.request.put(url,{data:Buffer.from('%PDF-1.4\nsynthetic'),headers:{'content-type':'application/pdf'},timeout:25000});
  expect([401,403,404]).toContain(spoof.status());
  tag('DOC-01-NEGATIVE','MinIO protected origin',{
   anonymousGet:open.status(),anonymousPut:spoof.status(),
   limitation:'No authorized presigned ticket was issued; upload→link→download not covered'});
  tag('DOC-09-NEGATIVE','No presigned credentials',{
   refusedUnsignedOperations:true,expiredRealTicket:'NOT TESTED'});
  tag('DOC-10-NEGATIVE','HML MinIO DNS',{urlOrigin:'https://nextcrm-minio-hml-homologation.up.railway.app',
   unauthorizedDenied:true,signedDestinationAllowlist:'Covered by CI contract, not live authorized ticket'});
 }finally{await ctx.close();}
});

test('UI-15 | unchanged approved corporate header computed across three viewports',async({browser})=>{
 test.setTimeout(3*60*1000);
 const views=[{name:'desktop',width:1440,height:900},{name:'tablet',width:1024,height:768},{name:'tablet-portrait',width:768,height:1024}];
 const observations=[];
 for(const view of views){
  const ctx=await browser.newContext({viewport:{width:view.width,height:view.height},locale:'pt-BR'});
  try{
   await login(ctx);
   const page=await ctx.newPage();
   await page.goto(base+'/#'+encodeURIComponent('Clientes e propostas'),{waitUntil:'domcontentloaded'});
   const corporate=await page.locator('.topbar, .app-topbar, .enterprise-topbar').first().evaluate(node=>{
    const css=getComputedStyle(node);return {background:css.backgroundImage,color:css.color,height:node.getBoundingClientRect().height};
   });
   // Same approved neutral white header measured by real Railway HML
   // Playwright run 48849412718; do not restore the deprecated gradient.
   expect(corporate.background).toBe('none');
   expect(corporate.color).toBe('rgb(32, 55, 64)');
   expect(corporate.height).toBeGreaterThan(40);
   await page.screenshot({path:join(dir,'s30-pending-'+view.name+'.png'),
     mask:[page.locator('main'),page.locator('table'),page.locator('input')],animations:'disabled'});
   observations.push({view:view.name,background:corporate.background,color:corporate.color,height:corporate.height});
  }finally{await ctx.close();}
 }
 tag('UI-15-VISUAL-PARTIAL','runtime screenshots and computed CSS',{observations,
  limitation:'Pixel-level comparison against approved baseline remains a separate acceptance condition'});
});
