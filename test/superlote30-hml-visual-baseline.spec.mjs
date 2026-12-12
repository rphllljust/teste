import {test,expect} from 'playwright/test';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const base='https://cisne-erp-hml-homologation.up.railway.app';
const sha=process.env.CISNE_HML_APP_SHA||'';
const root=process.env.CISNE_HML_VISUAL_DIR||'./visual-evidence';
const manifest={criterion:'UI-15',state:'CAPTURE_INCOMPLETE',
 environment:'homologation',runtimeSha:sha,viewports:[],screenshots:[],
 note:'Candidate screenshots only, including finance/accounting; pixel baselines require explicit design-owner approval and later comparison.'};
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
];
test('UI-15 candidate: reproducible real HML screenshots at three approved viewports',async({browser})=>{
 test.setTimeout(12*60*1000);
 expect(sha).toMatch(/^[a-f0-9]{40}$/);
 await mkdir(root,{recursive:true});
 for(const view of viewports){
  const ctx=await browser.newContext({viewport:{width:view.width,height:view.height},locale:'pt-BR',colorScheme:'light'});
  try{
   await login(ctx);
   const page=await ctx.newPage();
   const errors=[];
   page.on('pageerror',error=>errors.push(error.name+':'+error.message.slice(0,80)));
   for(const route of routes){
    const target=base+'/#'+encodeURIComponent(route.name);
    const response=await page.goto(target,{waitUntil:'domcontentloaded',timeout:30000});
    if(response)expect(response.status()).toBe(200);
    await expect(page.locator('.sidebar nav .nav-group button.active')).toContainText(route.name,{timeout:20000});
    // A selected navigation entry can render while the module is still
    // suspended. Never approve empty/loading screenshots as UI baselines.
    await expect(page.getByText('Carregando estação empresarial...', {exact:true}))
      .toBeHidden({timeout:45000});
    await expect(page.getByRole('heading',{name:route.heading||route.name,exact:true}).first())
      .toBeVisible({timeout:20000});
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
    }else if(route.id==='accounting'){
     await expect(page.getByRole('status').filter({hasText:/Consultando diário|Consultando regra contábil|Consultando política de recebimentos|Consultando políticas de fornecedores/}))
      .toHaveCount(0,{timeout:60000});
     await expect(page.locator('.empty[role="alert"]')).toHaveCount(0,{timeout:10000});
    }else if(route.id==='close'){
     await expect(page.getByRole('status').filter({hasText:'Consultando períodos fechados'}))
      .toHaveCount(0,{timeout:60000});
    }else if(route.id==='finance'){
     await expect(page.getByRole('status').filter({hasText:'Consolidando títulos, lançamentos e extratos'}))
      .toHaveCount(0,{timeout:60000});
    }
    await page.evaluate(()=>document.fonts.ready);
    expect(new URL(page.url()).origin).toBe(base);
    expect(page.viewportSize()).toEqual({width:view.width,height:view.height});
    const file=view.name+'--'+route.id+'.png';
    await page.screenshot({path:join(root,file),fullPage:true,animations:'disabled',caret:'hide',timeout:30000});
    const image=await readFile(join(root,file));
    manifest.screenshots.push({
     route:route.name,viewport:view.name,file,bytes:image.byteLength,
     sha256:createHash('sha256').update(image).digest('hex'),
     source:'real HML browser; no mocked business payloads',
    });
   }
   expect(errors,'Uncaught exceptions on '+view.name).toEqual([]);
   manifest.viewports.push({name:view.name,width:view.width,height:view.height,uncaughtJsErrors:0});
  }finally{await ctx.close();}
 }
 expect(manifest.screenshots).toHaveLength(viewports.length*routes.length);
 manifest.state='CAPTURED_NOT_APPROVED';
});
