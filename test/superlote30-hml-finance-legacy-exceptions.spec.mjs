import {test,expect} from 'playwright/test';
import {createHash} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const base='https://cisne-erp-hml-homologation.up.railway.app';
const sha=process.env.CISNE_HML_APP_SHA||'';
const dir=process.env.CISNE_HML_EVIDENCE_DIR||'./evidence';
const proof=[];
const date=new Date().toISOString().slice(0,10);
const start='2020-01-01';
test.use({trace:'off',video:'off',screenshot:'off'});
test.afterAll(async()=>{
 await mkdir(dir,{recursive:true});
 await writeFile(join(dir,'summary.json'),JSON.stringify(proof,null,2));
});
async function get(ctx,path,code=200){
 const r=await ctx.request.get(base+path,{timeout:35000});
 expect(r.status(),path).toBe(code);
 return code===200?r.json():null;
}
async function login(ctx,owner){
 const health=await get(ctx,'/api/health/ready');
 expect(health.deploymentSha).toBe(sha);
 const auth=await get(ctx,'/api/auth/staging-login');
 const pass=process.env['CISNE_HML_OWNER_'+owner+'_PASSPHRASE']||process.env.CISNE_HML_LOGIN_PASSPHRASE||'';
 expect(pass.length).toBeGreaterThanOrEqual(auth.authMode==='individual'?32:24);
 const data=['individual','named_shared'].includes(auth.authMode)
  ?{login:process.env['CISNE_HML_OWNER_'+owner+'_LOGIN']||(owner==='A'?'abrahim':'rafael'),passphrase:pass}
  :{passphrase:pass};
 const result=await ctx.request.post(base+'/api/auth/staging-login',
  {data,headers:{Origin:base}});
 expect(result.status()).toBe(200);
 expect((await result.json()).authenticated).toBe(true);
}
const basePath='/api/finance/periods/exceptions?periodStart='+start+'&periodEnd='+date;
test('FIN-HIST-HML | two signed owners exhaust every individual historical source and reconcile exact close blockers without writing',async({browser})=>{
 test.setTimeout(5*60*1000);
 const a=await browser.newContext(),b=await browser.newContext();
 const seen=[];
 try{
  await login(a,'A');await login(b,'B');
  for(const [owner,ctx] of [['A',a],['B',b]]){
   const preflight=await get(ctx,'/api/finance/periods/preflight?periodStart='+start+'&periodEnd='+date);
   // Entire existing owner-scoped PostgreSQL population, not merely a handful
   // of positive synthetic transactions or a green accounting workflow.
   const integrity=await get(ctx,
    '/api/finance/periods/integrity?periodStart='+start+'&periodEnd='+date);
   expect(integrity).toMatchObject({
    advisoryOnly:true,policy:'OBSERVATION_ONLY_NO_HISTORICAL_MUTATIONS',
    scope:{periodStart:start,periodEnd:date,ownerScoped:true,readOnly:true,
     isolation:'REPEATABLE READ READ ONLY'}});
   const pop=integrity.population,j=integrity.journals;
   expect(pop.totalFinancialSourceFacts).toBe(
    pop.invoices+pop.settlements+pop.payables+pop.payablePayments);
   expect(pop.journalEntries).toBe(j.total);
   expect(pop.totalFinancialSourceFacts,'HML historical source population must be nonempty').toBeGreaterThan(0);
   expect(pop.journalEntries,'HML journal population must be nonempty').toBeGreaterThan(0);
   expect(j.posted).toBeLessThanOrEqual(j.total);
   for(const [key,value] of Object.entries(j)){
    expect(Number.isSafeInteger(value)&&value>=0,key+' must be a safe non-negative count').toBe(true);
   }
   expect(integrity.missingOrInvalidSourceJournals).toBe(
    preflight.blockingInvoices+preflight.invalidCashLinks+
    preflight.unpostedCashEvents+preflight.invalidPayableLinks+
    preflight.unpostedPayables+preflight.invalidPayablePaymentLinks+
    preflight.unpostedPayablePayments);
   expect(integrity.ready).toBe(
    integrity.journalAnomalies===0&&integrity.missingOrInvalidSourceJournals===0);
   expect(integrity.sums.debitScaled).toMatch(/^[0-9]+$/);
   expect(integrity.sums.creditScaled).toMatch(/^[0-9]+$/);
   // A foreign company cannot be requested via forged query parameters.
   await get(ctx,
    '/api/finance/periods/integrity?periodStart='+start+'&periodEnd='+date+'&actorId=foreign',400);
   await get(ctx,
    '/api/finance/periods/integrity?periodStart='+start+'&periodStart='+start+'&periodEnd='+date,400);
   proof.push({owner,sha,financeIntegrity:true,periodStart:start,periodEnd:date,
    population:pop,journalAnomalies:integrity.journalAnomalies,
    missingOrInvalidSourceJournals:integrity.missingOrInvalidSourceJournals,
    journals:j,sums:integrity.sums,ready:integrity.ready,
    noBusinessWrites:true,unresolvedDefectsRequireSeparateCorrection:!integrity.ready});
   const ids=new Set(),evidence=[];
   let total=-1,groups=[];
   for(let page=1;page<=1000;page++){
    const body=await get(ctx,basePath+'&page='+page);
    expect(body.advisoryOnly).toBe(true);
    expect(body.summary.policy).toBe('read_only_no_automatic_legacy_journal_posting');
    if(total<0){total=body.pageInfo.total;groups=body.summary.groups;}
    expect(body.pageInfo.total).toBe(total);
    for(const item of body.items){
     expect(item.canAutoRegularize).toBe(false);
     expect(item.sourceId).toMatch(/^[0-9a-f-]{36}$/i);
     expect(item.competenceDate>=start&&item.competenceDate<=date).toBe(true);
     expect(item.amountScaled).toMatch(/^[0-9]+$/);
     expect(['missing_source_journal','invalid_source_journal']).toContain(item.exception);
     expect(['invoice','receivable_settlement','payable','payable_payment']).toContain(item.sourceType);
     expect(item.requiredAction.length).toBeGreaterThan(12);
     const key=item.sourceType+':'+item.sourceId;
     expect(ids.has(key)).toBe(false);
     ids.add(key);
     evidence.push([key,item.amountScaled,item.competenceDate,item.exception,item.journalId]);
    }
    if(!body.pageInfo.hasMore)break;
    if(page===1000)throw new Error('NO_GO:HML_EXCEPTION_INVENTORY_EXCEEDS_BOUNDED_PAGES');
   }
   expect(ids.size).toBe(total);
   expect(total).toBe(groups.reduce((sum,g)=>sum+g.count,0));
   expect(total).toBe(preflight.blockingInvoices+preflight.invalidCashLinks+
    preflight.unpostedCashEvents+preflight.invalidPayableLinks+preflight.unpostedPayables+
    preflight.invalidPayablePaymentLinks+preflight.unpostedPayablePayments);
   const response=await get(ctx,basePath+'&sourceType=invoice');
   expect(response.pageInfo.total).toBe(preflight.blockingInvoices);
   await get(ctx,basePath+'&page=0',400);
   await get(ctx,basePath+'&sourceType=unsupported',400);
   // Exact source IDs / amounts stay private to authenticated ERP users.
   // The GitHub evidence holds only grouped counts and a one-way digest.
   proof.push({owner,sha,periodStart:start,periodEnd:date,
    totalIndividualSourcesEnumerated:ids.size,
    grouped:groups.map(g=>({type:g.sourceType,classification:g.exception,count:g.count})),
    stableDigest:createHash('sha256').update(JSON.stringify(evidence)).digest('hex'),
    preflightBlocked:preflight.tier1Readiness.status==='blocked',
    noManualPostingAttempted:true,readOnly:true});
   seen.push(ids);
  }
  const unauthenticated=await browser.newContext();
  try{
   const denied=await unauthenticated.request.get(base+
    '/api/finance/periods/integrity?periodStart='+start+'&periodEnd='+date);
   expect([401,403]).toContain(denied.status());
  }finally{await unauthenticated.close();}
  for(const id of seen[0])expect(seen[1].has(id)).toBe(false);
  proof.push({verifiedTwoTenants:true,crossTenantSourceCollision:false,
   noSyntheticLedgerEntries:true,sourcePredicateMatchesClose:true});
 }finally{await a.close();await b.close();}
});
