import {test,expect} from 'playwright/test';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const base='https://cisne-erp-hml-homologation.up.railway.app';
const sha=process.env.CISNE_HML_APP_SHA||'';
const root=process.env.CISNE_HML_VISUAL_DIR||'./visual-evidence';
const manifest={criterion:'UI-15',state:'CAPTURE_INCOMPLETE',
 environment:'homologation',runtimeSha:sha,viewports:[],screenshots:[],
 note:'31 canonical business workspaces x 3 viewports: captures only. No baseline is approved without design-owner review, pixel comparison, and verification of all interactive states.'};
test.use({trace:'off',video:'off',screenshot:'off'});
test.afterAll(async()=>{
 await mkdir(root,{recursive:true});
 await writeFile(join(root,'manifest.json'),JSON.stringify(manifest,null,2));
});
async function login(context){
 const ready=await context.request.get(base+'/api/health/ready',{timeout:20000});
 expect(ready.status()).toBe(200);
 const health=await ready.json();
 expect(health.ready).toBe(true);
 expect(health.deploymentSha).toBe(sha);
 const modeResp=await context.request.get(base+'/api/auth/staging-login');
 expect(modeResp.status()).toBe(200);
 const mode=(await modeResp.json()).authMode;
 const pass=process.env.CISNE_HML_OWNER_B_PASSPHRASE||process.env.CISNE_HML_LOGIN_PASSPHRASE||'';
 expect(pass.length).toBeGreaterThanOrEqual(mode==='individual'?32:24);
 const data=['individual','named_shared'].includes(mode)
  ? {login:process.env.CISNE_HML_OWNER_B_LOGIN||'rafael',passphrase:pass}
  : {passphrase:pass};
 const signed=await context.request.post(base+'/api/auth/staging-login',{
  headers:{Origin:base},data,timeout:20000});
 expect(signed.status()).toBe(200);
 expect((await signed.json()).authenticated).toBe(true);
}
const viewports=[
 {name:'desktop-1440x900',width:1440,height:900},
 {name:'tablet-landscape-1024x768',width:1024,height:768},
 {name:'tablet-portrait-768x1024',width:768,height:1024},
];
const routes=[
 {name:'CRM e Vendas',id:'crm'},
 {name:'Contratos',id:'contracts'},
 {name:'Ordens de serviço',id:'orders'},
 {name:'Contabilidade',id:'accounting',heading:'Contabilidade e diário'},
 {name:'Fechamentos',id:'close',heading:'Fechamento financeiro'},
 {name:'Visão financeira',id:'finance'},
 // The 25 additional modules complement the six strict loaded-state
 // captures; existing dedicated 31-workspace navigation and UI state suites
 // still own their separate assertions.
 ...[
  'Visão operacional','Dossiês empresariais','Field Service Cockpit',
  'Resource Planning Board','Necessidades de serviço','Minha caixa de OS',
  'Execução','Medições','Clientes e propostas','Propostas e PO','Compras',
  'Estoque e compras','Frota e ativos','Profissionais','Faturamento',
  'Financeiro','Fluxo de caixa','Tesouraria','Contas a pagar',
  'Lotes de pagamentos','Cobrança e inadimplência','Caixa e conciliação',
  'Fiscal e tributos','Razão contábil','Governança empresarial',
 ].map((name,index)=>({name,id:'area-'+String(index+1).padStart(2,'0')})),
];
test('UI-15 candidate: reproducible real HML screenshots at three approved viewports',async({browser})=>{
 test.setTimeout(38*60*1000);
 expect(new Set(routes.map(x=>x.name)).size).toBe(31);
 expect(sha).toMatch(/^[a-f0-9]{40}$/);
 await mkdir(root,{recursive:true});
 for(const view of viewports){
  const ctx=await browser.newContext({viewport:{width:view.width,height:view.height},locale:'pt-BR',colorScheme:'light'});
  try{
   await login(ctx);
   const page=await ctx.newPage();
   const errors=[];
   const serverErrors=[];
   page.on('pageerror',error=>errors.push(error.name+':'+error.message.slice(0,80)));
   page.on('response',response=>{
    const url=new URL(response.url());
    if(url.origin===base&&url.pathname.startsWith('/api/')&&response.status()>=500){
     serverErrors.push({route:page.url().split('#')[1]||'initial',
      path:url.pathname,status:response.status()});
    }
   });
   for(const route of routes){
    const target=base+'/#'+encodeURIComponent(route.name);
    const response=await page.goto(target,{waitUntil:'domcontentloaded',timeout:30000});
    if(response)expect(response.status()).toBe(200);
    await expect(page.locator('.sidebar nav .nav-group button.active')).toContainText(route.name,{timeout:20000});
    // A selected navigation entry can render while the module is still
    // suspended. Never approve empty/loading screenshots as UI baselines.
    await expect(page.getByText('Carregando estação empresarial...', {exact:true}))
      .toBeHidden({timeout:45000});
    if(route.heading||!route.id.startsWith('area-')){
     await expect(page.getByRole('heading',{name:route.heading||route.name,exact:true}).first())
      .toBeVisible({timeout:20000});
    }
    // These 25 workspaces can be code-split. The selected sidebar alone
    // is not proof that the business module rendered, or that its API settled.
    await expect.poll(()=>page.locator('main.cisne-reference-main').evaluate(main=>{
      const body=(main.textContent||'').replace(/\s+/g,' ').trim();
      const pending=[...main.querySelectorAll('[role="status"]')]
       .some(el=>/\b(?:consultando|carregando|conferindo|consolidando)\b/i.test(el.textContent||''));
      return !main.querySelector('.enterprise-loading-state')&&
       body.length>=80&&main.querySelectorAll('h1,h2,h3').length>0&&!pending;
    }),{timeout:70000,intervals:[500,1000,2000],
      message:route.name+' must have loaded real module content before screenshot'}).toBe(true);
    // A visible heading is not evidence that the authenticated API query has finished.
    // Previous HML captures showed "Consultando contratos…" and
    // "Consultando registros comerciais…" despite a green visual workflow.
    if(route.id==='crm'){
     await expect(page.getByText('Consultando registros comerciais…',{exact:true}))
      .toHaveCount(0,{timeout:60000});
     await expect(page.locator('.cisne-crm-alert[role="alert"]'))
      .toHaveCount(0,{timeout:10000});
    }else if(route.id==='contracts'){
     await expect(page.getByText('Consultando contratos…',{exact:true}))
      .toHaveCount(0,{timeout:60000});
     await expect(page.locator('section.worklist .empty[role="alert"]'))
      .toHaveCount(0,{timeout:10000});
     await expect(page.locator('section.worklist .table-footer'))
      .not.toContainText('Resultado indisponível',{timeout:10000});
    }else if(route.id==='orders'){
     await expect(page.getByRole('status').filter({hasText:'Carregando ordens de serviço'}))
      .toHaveCount(0,{timeout:60000});
     // The OS priority tower calls /api/enterprise/operations independently
     // after the main orders list is ready. In prior same-SHA captures this
     // produced a 7.36% pixel difference: one showed pending placeholder,
     // the other showed owner-scoped exception counts and business rows.
     const tower=page.locator('.os-tier1-exceptions');
     await expect(tower.locator('.os-tier1-exceptions-state[role="status"]'))
      .toHaveCount(0,{timeout:70000});
     await expect(tower.locator('.os-tier1-exceptions-state[role="alert"]'))
      .toHaveCount(0,{timeout:10000});
     await expect(tower.locator('.os-tier1-exceptions-stats'))
      .toBeVisible({timeout:70000});
    }else if(route.id==='accounting'){
     await expect(page.getByRole('status').filter({hasText:/Consultando diário|Consultando regra contábil|Consultando política de recebimentos|Consultando políticas de fornecedores/}))
      .toHaveCount(0,{timeout:60000});
     await expect(page.locator('.empty[role="alert"]')).toHaveCount(0,{timeout:10000});
    }else if(route.id==='close'){
     await expect(page.getByRole('status').filter({hasText:'Consultando períodos fechados'}))
      .toHaveCount(0,{timeout:60000});
     // The child accounting exceptions panel loads independently of the
     // close-period list. Waiting only on the parent captured a truncated
     // page (1174px) while the real result needed 2776px in portrait.
     // The approved candidate MUST include the settled historical facts.
     await expect(page.getByText('Conferindo fatos e bloqueios na mesma visão contábil…',{exact:true}))
      .toHaveCount(0,{timeout:70000});
     await expect(page.locator('#finance-legacy-exceptions').getByRole('status')
      .filter({hasText:/fato\(s\) com contabilização pendente ou inconsistente/}).first())
      .toBeVisible({timeout:70000});
     await expect(page.locator('#finance-legacy-exceptions [role="alert"]'))
      .toHaveCount(0,{timeout:10000});
    }else if(route.id==='finance'){
     await expect(page.getByRole('status').filter({hasText:'Consolidando títulos, lançamentos e extratos'}))
      .toHaveCount(0,{timeout:60000});
    }
    // Do not preserve an apparently green screenshot when the backing API
    // failed or the module is displaying an explicit load failure.
    const loadFailureAlerts=await page.locator('main.cisne-reference-main [role="alert"]')
     .allTextContents();
    expect(loadFailureAlerts.filter(value=>/falha ao carregar|erro ao carregar|erro interno|resultado indisponível|não foi possível (?:carregar|consultar)/i.test(value)),
     route.name+' displayed a load failure').toEqual([]);
    expect(serverErrors,route.name+' generated HTTP 5xx while capturing the workspace').toEqual([]);
    await page.evaluate(()=>document.fonts.ready);
    expect(new URL(page.url()).origin).toBe(base);
    expect(page.viewportSize()).toEqual({width:view.width,height:view.height});
    const file=view.name+'--'+route.id+'.png';
    await page.screenshot({path:join(root,file),fullPage:true,animations:'disabled',caret:'hide',timeout:30000});
    const image=await readFile(join(root,file));
    const layout=await page.evaluate(()=>({
      width:document.documentElement.scrollWidth,viewport:window.innerWidth,
      bodyWidth:document.body.scrollWidth}));
    manifest.screenshots.push({
     route:route.name,viewport:view.name,file,bytes:image.byteLength,
     sha256:createHash('sha256').update(image).digest('hex'),
     documentOverflowPx:Math.max(0,layout.width-layout.viewport,layout.bodyWidth-layout.viewport),
     source:'real HML browser; no mocked business payloads',
    });
   }
   expect(errors,'Uncaught exceptions on '+view.name).toEqual([]);
   expect(serverErrors,'HTTP 5xx responses on '+view.name).toEqual([]);
   manifest.viewports.push({name:view.name,width:view.width,height:view.height,
    uncaughtJsErrors:0,httpServerErrors:0});
  }finally{await ctx.close();}
 }
 expect(manifest.screenshots).toHaveLength(viewports.length*routes.length);
 manifest.state='CAPTURED_NOT_APPROVED';
});
