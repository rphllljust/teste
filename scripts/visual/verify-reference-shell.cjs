/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runner is intentionally standalone CommonJS. */
'use strict';
/* Read-only shell parity proof: never authenticates or changes ERP records. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require(path.resolve('.visual-deps/node_modules/playwright'));
const host=process.env.CISNE_HML_ORIGIN||'https://cisne-web-staging-staging.up.railway.app';
const output='artifacts/cisne-reference-visual';
fs.mkdirSync(output,{recursive:true});
const viewports=[{width:1700,height:900},{width:1440,height:900},{width:1024,height:800},{width:820,height:850},{width:390,height:850}];
const modules=['Visão operacional','Dossiês empresariais','Field Service Cockpit','Necessidades de serviço','Visão financeira','Resource Planning Board','CRM e Vendas','Clientes e propostas','Propostas e PO','Frota e ativos','Profissionais','Faturamento','Fluxo de caixa','Tesouraria','Contas a pagar','Lotes de pagamentos','Cobrança e inadimplência','Caixa e conciliação','Fiscal e tributos','Contabilidade','Razão contábil','Fechamentos'];
const errors=[],results=[];
const slug=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-zA-Z0-9]+/g,'-').toLowerCase();
const measure=(page,ref)=>page.evaluate(reference=>{
 const rect=(selector)=>{const e=document.querySelector(selector);if(!e)return null;const r=e.getBoundingClientRect(),style=getComputedStyle(e);return {x:r.x,width:r.width,height:r.height,paddingLeft:parseFloat(style.paddingLeft),paddingTop:parseFloat(style.paddingTop),display:style.display,color:style.backgroundColor,backgroundImage:style.backgroundImage}};
 return reference?{sidebar:rect('.side'),main:rect('.main'),top:rect('.top'),page:rect('.page'),canvas:getComputedStyle(document.body).backgroundColor}:
 {sidebar:rect('.app>.sidebar'),main:rect('.app>.main'),top:rect('.app>.main>.topbar'),page:rect('#cisne-reference-home>.page'),canvas:getComputedStyle(document.querySelector('.app>.main')).backgroundColor,blueMenuVisible:[...document.querySelectorAll('.cisne-enterprise-global-domains')].some(e=>getComputedStyle(e).display!=='none')};
},ref);
function check(a,b,width){
 for(const k of ['sidebar','main','top','page'])assert.ok(a[k]&&b[k],width+'px missing '+k);
 for(const [k,prop] of [['main','x'],['top','x'],['top','height'],['page','x'],['page','width'],['page','paddingLeft'],['page','paddingTop']]){
  const actual=a[k][prop],expected=b[k][prop];
  if(Math.abs(actual-expected)>2)errors.push({width,selector:k,property:prop,actual,expected});
 }
 if(width>820){if(Math.abs(a.sidebar.width-b.sidebar.width)>1)errors.push({width,selector:'sidebar',property:'width',actual:a.sidebar.width,expected:b.sidebar.width});if(a.sidebar.backgroundImage!==b.sidebar.backgroundImage)errors.push({width,selector:'sidebar',property:'background-image',actual:a.sidebar.backgroundImage,expected:b.sidebar.backgroundImage});}
 else if(a.sidebar.display!=='none')errors.push({width,selector:'sidebar',property:'mobile visibility',actual:a.sidebar.display});
 if(a.top.color!==b.top.color)errors.push({width,selector:'topbar',property:'background',actual:a.top.color,expected:b.top.color});
 if(a.canvas!==b.canvas)errors.push({width,selector:'canvas',property:'background',actual:a.canvas,expected:b.canvas});
 if(a.blueMenuVisible)errors.push({width,selector:'blue global menu',property:'visibility',actual:true,expected:false});
 results.push({width,reference:b,application:a});
}
(async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const targetSha=process.env.CISNE_TARGET_SHA;
  // Never compare a newly pushed commit against an older Railway release.
  // /api/health/ready exposes the immutable Railway deploy SHA without auth data.
  if(targetSha){
   assert.match(targetSha,/^[0-9a-f]{40}$/i,'expected Git commit SHA');
   let observed='unavailable',ready=false;
   for(let attempt=0;attempt<90;attempt++){
    try{
     const response=await browser.newPage();
     const status=await response.request.get(host+'/api/health/ready',{timeout:15000});
     if(status.ok()){
      const json=await status.json();
      observed=String(json.deploymentSha||'not published');
      if(json.ready===true&&observed.toLowerCase()===targetSha.toLowerCase())ready=true;
     }else observed='HTTP '+status.status();
     await response.close();
     if(ready)break;
    }catch(e){observed=String(e).slice(0,160);}
    await new Promise(resolve=>setTimeout(resolve,5000));
   }
   if(!ready)throw Error('Expected staging commit '+targetSha+' was not deployed. Observed '+observed+'. Never grade screenshots from a prior release.');
   console.log('REFERENCE_PARITY_RELEASE '+targetSha);
  }

  for(const vp of viewports){
   const reference=await browser.newPage({viewport:vp});
   const live=await browser.newPage({viewport:vp});
   await reference.goto(pathToFileURL(path.resolve('public/cisne-erp-layout-exato.html')).href,{waitUntil:'domcontentloaded'});
   await reference.locator('.page').waitFor({timeout:15000});
   let ready=false,last='';
   for(let attempt=0;attempt<24;attempt++){
    try{
     await live.goto(host+'/',{waitUntil:'domcontentloaded',timeout:45000});
     await live.locator('#cisne-reference-home>.page').waitFor({timeout:12000});
     const m=await measure(live,false);
     if(vp.width<=820||Math.round(m.sidebar?.width)===252){ready=true;break}
     last='Legacy sidebar width: '+m.sidebar?.width;
    }catch(e){last=String(e)}
    await new Promise(resolve=>setTimeout(resolve,5000));
   }
   if(!ready)throw Error('Could not verify deployed canonical shell: '+last);
   await reference.screenshot({path:path.join(output,'reference-'+vp.width+'.png')});
   await live.screenshot({path:path.join(output,'erp-'+vp.width+'.png')});
   check(await measure(live,false),await measure(reference,true),vp.width);
   await reference.close();await live.close();
  }
  const page=await browser.newPage({viewport:viewports[0]});
  await page.goto(host+'/',{waitUntil:'domcontentloaded'});
  await page.locator('.app[data-layout-system="tier1"]').waitFor({timeout:15000});
  const refPage=await browser.newPage({viewport:viewports[0]});
  await refPage.goto(pathToFileURL(path.resolve('public/cisne-erp-layout-exato.html')).href,{waitUntil:'domcontentloaded'});
  for(const name of modules){
   if(name!=='Visão operacional'){
    await page.locator('.sidebar button[aria-label="'+name+'"]').click({timeout:15000});
    await page.waitForFunction(value=>document.querySelector('.crumb strong')?.textContent?.trim()===value,name,{timeout:16000});
    try{
     await page.waitForFunction(()=>{
      const area=document.querySelector('#cisne-reference-domain .cisne-reference-domain-workarea');
      if(!area)return false;
      if((area.textContent||'').includes('Carregando estação empresarial'))return false;
      return Boolean(area.querySelector('.enterprise-page-header h1,.cisne-crm-heading h2,.list-title h2,.enterprise-page-header h2'));
     },undefined,{timeout:25000});
    }catch{
     errors.push({module:name,reason:'Enterprise module content did not finish rendering'});
    }
    const original=refPage.locator('.nav button[data-m]').filter({has:refPage.locator('span').filter({hasText:name})}).first();
    if(await original.count()){
     await refPage.locator('.nav button[data-m="'+name+'"]').click({timeout:10000}).catch(()=>{});
     await refPage.screenshot({path:path.join(output,'reference-module-'+slug(name)+'.png')});
    }
   }else await refPage.screenshot({path:path.join(output,'reference-module-'+slug(name)+'.png')});

   if(name==='Resource Planning Board'){
    await page.waitForFunction(()=>{
     const board=document.querySelector('.planning-board');
     const busy=board?.querySelector('.planning-analytical-workspace > .planning-summary')?.getAttribute('aria-busy');
     return Boolean(board)&&busy==='false';
    },undefined,{timeout:45000});
    const state=await page.evaluate(()=>{
     const root=document.querySelector('.planning-board');
     const header=root?.querySelector(':scope > .enterprise-page-header');
     const metrics=root?.querySelectorAll('.planning-analytical-workspace > .planning-summary > div');
     const access=Boolean(root?.querySelector('.planning-analytical-error'));
     const numbers=[...(root?.querySelectorAll('.planning-analytical-workspace > .planning-summary strong')||[])].map(e=>e.textContent?.trim());
     const sectionBg=header?getComputedStyle(header).backgroundColor:null;
     const hasCalendar=Boolean(root?.querySelector('#planning-calendar'));
     const oldError=Boolean(root?.querySelector('.enterprise-data-state'));
     const falsePreflight=access&&Boolean(root?.querySelector('.planning-preflight')&&!root.querySelector('.planning-preflight').closest('[hidden]'));
     const falseTotals=access&&numbers.some(n=>n!=='—');
     const missingTransactions=!access&&!Boolean(root?.querySelector('.planning-transactions-grid'));
     const deadLinks=[...(root?.querySelectorAll('.planning-reference-tabs a[href^="#"]')||[])].some(a=>!root?.querySelector(a.getAttribute('href')));
     return {exists:Boolean(root),header:Boolean(header),metrics:metrics?.length,numbers,access,sectionBg,hasCalendar,oldError,falsePreflight,falseTotals,missingTransactions,deadLinks};
    });
    if(!state.exists||!state.header||state.metrics!==4||!state.hasCalendar||state.oldError||
       state.falsePreflight||state.falseTotals||state.missingTransactions||state.deadLinks||
       !['rgba(0, 0, 0, 0)','transparent'].includes(state.sectionBg)){
     errors.push({module:name,reason:'Resource Planning reference shell/state invariant',state});
    }
    results.push({module:name,state});
   }

   const domainRefs={
    'Dossiês empresariais':{root:'.enterprise-dossier-reference',metrics:'.enterprise-dossier-metrics > div',tabs:'.enterprise-dossier-tabs button'},
    'Necessidades de serviço':{root:'.enterprise-governance-embedded',metrics:'.cisne-needs-kpi-band > div'},
    'Visão financeira':{root:'.finance-tier1-control-tower',metrics:'.finance-tier1-metric-grid > *',tabs:'.finance-decision-tabs button'},
    'Field Service Cockpit':{root:'.enterprise-operations-workbench',metrics:'.enterprise-operations-indicators > button'},
   };
   if(Object.hasOwn(domainRefs,name)){
    const expected=domainRefs[name];
    await page.waitForFunction(spec=>{
     const root=document.querySelector(spec.root);
     return Boolean(root)&&root.querySelectorAll(spec.metrics).length===spec.expectedCount;
    },{...expected,expectedCount:name==='Field Service Cockpit'?5:4},{timeout:45000});
    const state=await page.evaluate(expected=>{
     const root=document.querySelector(expected.root);
     const r=root?.getBoundingClientRect();
     const metricCount=root?.querySelectorAll(expected.metrics).length??0;
     const tabCount=expected.tabs?(root?.querySelectorAll(expected.tabs).length??0):null;
     const header=root?.querySelector(':scope > .enterprise-page-header');
     const headerCount=root?.querySelectorAll(':scope > .enterprise-page-header').length??0;
     const loginExpanded=Boolean(root?.querySelector('.cisne-dossier-auth-disclosure[open]'));
     const invalidTotals=Boolean(root?.querySelector('.cisne-dossier-auth-disclosure[open] .enterprise-dossier-auth'));
     return {exists:Boolean(root),width:r?.width,headerCount,hasHeader:Boolean(header),metricCount,tabCount,loginExpanded,invalidTotals};
    },expected);
    if(!state.exists||!state.hasHeader||state.headerCount!==1||
       state.metricCount!==(name==='Field Service Cockpit'?5:4)||(state.tabCount!==null&&state.tabCount<3)||
       state.loginExpanded||state.invalidTotals){
     errors.push({module:name,reason:'Canonical enterprise template invariant',state});
    }
    results.push({module:name,state});
   }
   await page.screenshot({path:path.join(output,'module-'+slug(name)+'.png')});
   if(await page.locator('.cisne-enterprise-global-domains:visible').count())errors.push({module:name,reason:'Blue menu should be absent'});
   if(!await page.locator('.topbar').count())errors.push({module:name,reason:'Missing global header'});
  }
  await refPage.close();
  await page.close();
 }finally{await browser.close()}
 fs.writeFileSync(path.join(output,'parity-report.json'),JSON.stringify({host,at:new Date().toISOString(),viewports:results,modules,errors},null,2));
 console.log('REFERENCE_PARITY viewports='+results.length+' modules='+modules.length+' differences='+errors.length);
 for(const e of errors)console.error('REFERENCE_PARITY_MISMATCH '+JSON.stringify(e));
 if(errors.length)process.exitCode=1;
})().catch(e=>{console.error('REFERENCE_PARITY_ERROR',e.stack||e);process.exitCode=1});
