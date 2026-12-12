import {test,expect} from 'playwright/test';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const base='https://cisne-erp-hml-homologation.up.railway.app';
const sha=process.env.CISNE_HML_APP_SHA||'';
const root=process.env.CISNE_HML_VISUAL_DIR||'./visual-evidence';
const evidence={kind:'HML_AUTHENTICATED_NAVIGATION_ONLY',status:'INCOMPLETE',
  environment:'homologation',runtimeSha:sha,routes:[],
  limitation:'Successful navigation and screenshots do not establish CRUD, financial correctness, visual baseline approval or 60/60 business acceptance.'};
const routes=[
  'Visão operacional','Dossiês empresariais','Field Service Cockpit',
  'Resource Planning Board','Ordens de serviço','Necessidades de serviço',
  'Minha caixa de OS','Execução','Medições','CRM e Vendas',
  'Clientes e propostas','Propostas e PO','Contratos','Compras',
  'Estoque e compras','Frota e ativos','Profissionais','Faturamento',
  'Visão financeira','Financeiro','Fluxo de caixa','Tesouraria',
  'Contas a pagar','Lotes de pagamentos','Cobrança e inadimplência',
  'Caixa e conciliação','Fiscal e tributos','Contabilidade',
  'Razão contábil','Fechamentos','Governança empresarial',
];
test.use({trace:'off',video:'off',screenshot:'off'});
test.afterAll(async()=>{
  await mkdir(root,{recursive:true});
  await writeFile(join(root,'synthetic-all-navigation-manifest.json'),JSON.stringify(evidence,null,2));
});
async function authenticatedContext(browser){
  expect(sha).toMatch(/^[a-f0-9]{40}$/);
  const ctx=await browser.newContext({viewport:{width:1440,height:900},locale:'pt-BR',colorScheme:'light'});
  const h=await ctx.request.get(base+'/api/health/ready',{timeout:25000});
  expect(h.status()).toBe(200);
  const health=await h.json();
  expect(health.ready).toBe(true);expect(health.deploymentSha).toBe(sha);
  const info=await ctx.request.get(base+'/api/auth/staging-login');
  expect(info.status()).toBe(200);
  const mode=(await info.json()).authMode;
  const pass=process.env.CISNE_HML_OWNER_B_PASSPHRASE||process.env.CISNE_HML_LOGIN_PASSPHRASE||'';
  expect(pass.length).toBeGreaterThanOrEqual(mode==='individual'?32:24);
  const body=['individual','named_shared'].includes(mode)
    ?{login:process.env.CISNE_HML_OWNER_B_LOGIN||'rafael',passphrase:pass}
    :{passphrase:pass};
  const login=await ctx.request.post(base+'/api/auth/staging-login',{data:body,headers:{Origin:base}});
  expect(login.status()).toBe(200);expect((await login.json()).authenticated).toBe(true);
  return ctx;
}
test('Every catalogued CISNE workspace opens in a signed real HML browser; screenshot evidence is explicitly navigation-only',async({browser})=>{
  test.setTimeout(20*60*1000);
  const ctx=await authenticatedContext(browser);
  try{
    await mkdir(root,{recursive:true});
    const page=await ctx.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(String(e.message).slice(0,120)));
    for(let i=0;i<routes.length;i++){
      const label=routes[i];
      const path=base+'/#'+encodeURIComponent(label);
      const response=await page.goto(path,{waitUntil:'domcontentloaded',timeout:35000});
      // Navigating between modules changes only the URL hash. Playwright
      // correctly returns null when no HTTP navigation occurred.
      if(response)expect(response.status(),label).toBe(200);
      expect(new URL(page.url()).origin).toBe(base);
      expect(decodeURIComponent(new URL(page.url()).hash.slice(1)),label).toBe(label);
      await expect(page.locator('.sidebar nav .nav-group button.active'),label)
        .toContainText(label,{timeout:30000});
      // Match the actual lazy-loading component class, not a guessed text.
      // Its source uses a Unicode ellipsis (…), whereas earlier test text
      // used three dots (...) and silently passed before the dynamic module
      // mounted. A screenshot of a loader is NEVER a rendered-module proof.
      const main=page.locator('main.cisne-reference-main');
      await expect.poll(async()=>{
        return main.evaluate(el=>{
          const busy=el.querySelector('.enterprise-loading-state')!==null;
          const content=(el.textContent||'').replace(/\\s+/g,' ').trim();
          const headings=el.querySelectorAll('h1,h2,h3').length;
          return !busy&&content.length>=80&&headings>0;
        });
      },{message:label+' must render real workspace content, not the lazy-loading placeholder',
         timeout:60000,intervals:[250,750,1500]}).toBe(true);
      await expect(main.locator('.enterprise-loading-state')).toHaveCount(0);
      await page.evaluate(()=>document.fonts.ready);
      const file=String(i+1).padStart(2,'0')+'-workspace.png';
      await page.screenshot({path:join(root,file),fullPage:true,
        animations:'disabled',caret:'hide',timeout:35000});
      const bytes=await readFile(join(root,file));
      const hasAlert=await page.locator('[role="alert"]').count();
      evidence.routes.push({name:label,result:'NAVIGATION_RENDERED',
        screenshot:file,bytes:bytes.length,
        sha256:createHash('sha256').update(bytes).digest('hex'),
        visibleAlerts:hasAlert,loadingNotBusinessValidated:true,
        dynamicLoadingPlaceholderAbsent:true});
    }
    expect(evidence.routes).toHaveLength(31);
    expect(errors,'Uncaught browser errors across 31 workspaces').toEqual([]);
    evidence.status='NAVIGATION_VERIFIED_BUSINESS_PENDING';
  }finally{await ctx.close();}
});
