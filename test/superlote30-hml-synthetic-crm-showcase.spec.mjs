import {test, expect} from 'playwright/test';
import {randomUUID,createHash} from 'node:crypto';
import {mkdir, writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';

// ONLY the isolated CISNE HML hostname is permitted. No production endpoint,
// real customer records, banking provider or tax transmitter is ever used.
const base='https://cisne-erp-hml-homologation.up.railway.app';
const sha=process.env.CISNE_HML_APP_SHA||'';
const dir=process.env.CISNE_HML_EVIDENCE_DIR||'./evidence';
const evidence={suite:'HML-SYNTHETIC-CRM',status:'NOT_VERIFIED',
  environment:'homologation',runtimeSha:sha,fictional:true,records:[],checks:[],
  caveat:'Only CISNE ERP HML data for the authenticated owner. Does not prove all NextCRM native roles or enterprise acceptance.'};
const uid=()=>randomUUID();
const note=(check,details)=>evidence.checks.push({check,result:'PASS',details});
test.use({trace:'off',video:'off',screenshot:'off'});
test.afterAll(async()=>{
  await mkdir(dir,{recursive:true});
  await writeFile(join(dir,'evidence.json'),JSON.stringify(evidence,null,2));
});
const day=(days)=>new Date(Date.now()+days*86400000).toISOString().slice(0,10);

async function login(ctx,owner){
  expect(new URL(base).hostname).toBe('cisne-erp-hml-homologation.up.railway.app');
  expect(sha).toMatch(/^[a-f0-9]{40}$/);
  const health=await ctx.request.get(base+'/api/health/ready',{timeout:20000});
  expect(health.status()).toBe(200);
  const h=await health.json();
  expect(h.ready).toBe(true);
  expect(h.deploymentSha).toBe(sha);
  const pre=await ctx.request.get(base+'/api/auth/staging-login');
  expect(pre.status()).toBe(200);
  const auth=await pre.json();
  expect(auth.configured).toBe(true);
  const pass=process.env['CISNE_HML_OWNER_'+owner+'_PASSPHRASE']||
    process.env.CISNE_HML_LOGIN_PASSPHRASE||'';
  expect(pass.length).toBeGreaterThanOrEqual(auth.authMode==='individual'?32:24);
  const body=['individual','named_shared'].includes(auth.authMode)
    ?{login:process.env['CISNE_HML_OWNER_'+owner+'_LOGIN']||(owner==='A'?'abrahim':'rafael'),passphrase:pass}
    :{passphrase:pass};
  const signed=await ctx.request.post(base+'/api/auth/staging-login',{
    data:body,headers:{Origin:base},timeout:25000});
  expect(signed.status()).toBe(200);
  expect((await signed.json()).authenticated).toBe(true);
  const verified=await ctx.request.get(base+'/api/auth/staging-login');
  expect(verified.status()).toBe(200);
  expect((await verified.json()).authenticated).toBe(true);
  return auth.authMode;
}
async function post(ctx,path,data,expected){
  const r=await ctx.request.post(base+path,{data,headers:{Origin:base},timeout:30000});
  expect(r.status(),path+' '+JSON.stringify(await r.text().catch(()=>''))).toBe(expected);
  return r.json();
}
async function listing(ctx,view,q){
  const url=base+'/api/crm?'+new URLSearchParams({view,q,page:'1',pageSize:'25'});
  const r=await ctx.request.get(url,{timeout:25000});
  expect(r.status(),view+' query status').toBe(200);
  return r.json();
}

test('HML: real fictional CRM lead -> qualified -> opportunity -> ERP draft; independent owner isolation and visible UI',async({browser})=>{
  test.setTimeout(240000);
  const b=await browser.newContext({locale:'pt-BR',viewport:{width:1440,height:900}});
  const a=await browser.newContext({locale:'pt-BR'});
  try{
    const modeB=await login(b,'B');
    await login(a,'A');
    const tag=uid().replaceAll('-','').slice(0,12).toUpperCase();
    const clientId=uid(),leadId=uid(),freshLeadId=uid(),opportunityId=uid(),proposalId=uid();
    const prefix='HML FICTICIO '+tag;
    const client=await post(b,'/api/clients',{
      id:clientId,data:{legalName:prefix+' CLIENTE TESTE',tradeName:null,
        document:null,email:null,phone:null}},201);
    expect(client.resource.id).toBe(clientId);
    evidence.records.push({module:'Clientes',entityId:clientId,syntheticName:prefix+' CLIENTE TESTE'});
    const lead={action:'createLead',key:uid(),lead:{
      id:leadId,contactName:'Contato Ficticio HML',companyName:prefix+' LEAD QUALIFICADO',
      contactEmail:null,source:'manual'}};
    const created=await post(b,'/api/crm',lead,201);
    expect(created.result.id).toBe(leadId);
    const replay=await post(b,'/api/crm',lead,201);
    expect(replay.result.id).toBe(leadId);
    note('CRM-IDEMPOTENCY',{sameKey:true,entityId:leadId});
    const qualified=await post(b,'/api/crm',{
      action:'qualifyLead',key:uid(),leadId,expectedVersion:1,
      outcome:'qualified',clientId},200);
    expect(qualified.result).toMatchObject({id:leadId,state:'qualified',rowVersion:2});
    await post(b,'/api/crm',{action:'createLead',key:uid(),lead:{
      id:freshLeadId,contactName:'Contato Ficticio Novo',
      companyName:prefix+' LEAD NOVO',contactEmail:null,source:'manual'}},201);
    evidence.records.push({module:'CRM e Vendas',entityId:leadId,syntheticName:prefix+' LEAD QUALIFICADO'});
    evidence.records.push({module:'CRM e Vendas',entityId:freshLeadId,syntheticName:prefix+' LEAD NOVO'});
    const op=await post(b,'/api/crm',{action:'createOpportunity',key:uid(),
      opportunity:{id:opportunityId,leadId,title:prefix+' OPORTUNIDADE',
        amountCents:125000}},201);
    expect(op.result).toMatchObject({id:opportunityId,state:'discovery',rowVersion:1});
    const moved=await post(b,'/api/crm',{action:'changeStage',key:uid(),
      opportunityId,expectedVersion:1,stage:'proposal'},200);
    expect(moved.result.rowVersion).toBe(2);
    const proposal=await post(b,'/api/crm',{action:'createDraftProposal',key:uid(),
      opportunityId,proposalId,expectedVersion:2,
      scope:'Servico de campo inteiramente ficticio, demonstracao tecnica do CISNE HML',
      validUntil:day(45)},201);
    expect(proposal.result.id).toBe(proposalId);
    evidence.records.push({module:'Oportunidades',entityId:opportunityId,syntheticName:prefix+' OPORTUNIDADE'});
    evidence.records.push({module:'Propostas',entityId:proposalId,syntheticName:prefix+' OPORTUNIDADE'});
    const [leads,opps,clients]=await Promise.all([
      listing(b,'leads',tag),listing(b,'opportunities',tag),listing(b,'clients',tag)]);
    expect(leads.leads.map(x=>x.id)).toEqual(expect.arrayContaining([leadId,freshLeadId]));
    expect(opps.opportunities.some(x=>x.id===opportunityId&&x.proposalId===proposalId)).toBe(true);
    expect(clients.clients.some(x=>x.id===clientId)).toBe(true);
    note('CRM-OWNER-B-AUTHENTICATED-READS',{leads:2,opportunities:1,clients:1,proposalLinked:true});
    const foreignLeads=await listing(a,'leads',tag);
    const foreignOpps=await listing(a,'opportunities',tag);
    const foreignClients=await listing(a,'clients',tag);
    expect(foreignLeads.leads).toHaveLength(0);
    expect(foreignOpps.opportunities).toHaveLength(0);
    expect(foreignClients.clients).toHaveLength(0);
    const foreignDetail=await a.request.get(base+'/api/crm/opportunities/'+opportunityId);
    expect(foreignDetail.status()).toBe(404);
    note('CRM-OWNER-A-ISOLATED',{foreignLeads:0,foreignOpportunities:0,foreignClients:0,foreignDetailHttp:404});
    const anonymous=await browser.newContext();
    try{
      const denied=await anonymous.request.get(base+'/api/crm?view=leads');
      expect(denied.status()).toBe(403);
      note('CRM-ANONYMOUS-FAIL-CLOSED',{http:403});
    }finally{await anonymous.close();}
    const page=await b.newPage();
    const response=await page.goto(base+'/#'+encodeURIComponent('CRM e Vendas'),{waitUntil:'domcontentloaded',timeout:30000});
    expect(response?.status()).toBe(200);
    await expect(page.getByRole('heading',{name:'CRM e Vendas',exact:true}).first()).toBeVisible({timeout:35000});
    await expect(page.locator('.cisne-crm-alert[role="alert"]')).toHaveCount(0,{timeout:45000});
    await expect(page.getByText('Consultando registros comerciais…',{exact:true})).toHaveCount(0,{timeout:45000});
    // Counts validate authentic data presence, not a mocked or fake dashboard.
    await expect(page.getByText('Leads registrados',{exact:true})).toBeVisible();
    await page.getByRole('textbox',{name:'Buscar registros comerciais'}).fill(tag);
    await expect(page.getByText(prefix+' LEAD QUALIFICADO',{exact:true})).toBeVisible({timeout:30000});
    await expect(page.getByText(prefix+' LEAD NOVO',{exact:true})).toBeVisible({timeout:30000});
    await mkdir(dir,{recursive:true});
    const capture=join(dir,'crm-fictitious-filtered-leads.png');
    await page.screenshot({path:capture,fullPage:true,animations:'disabled',caret:'hide'});
    const bytes=await readFile(capture);
    note('CRM-AUTHENTICATED-UI',{route:'CRM e Vendas',alertCount:0,sessionMode:modeB,
      shownNames:[prefix+' LEAD QUALIFICADO',prefix+' LEAD NOVO'],
      screenshot:'crm-fictitious-filtered-leads.png',
      sha256:createHash('sha256').update(bytes).digest('hex')});
    await page.getByRole('tab',{name:/Oportunidades/}).click();
    await expect(page.getByText(prefix+' OPORTUNIDADE',{exact:true})).toBeVisible({timeout:30000});
    evidence.status='PASS';
  }finally{await b.close();await a.close();}
});
