import { test, expect } from 'playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const base='https://cisne-erp-hml-homologation.up.railway.app';
const sha=process.env.CISNE_HML_APP_SHA||'';
const dir=process.env.CISNE_HML_EVIDENCE_DIR||'./evidence';
const observations=[];
const uid=()=>randomUUID(),today=()=>new Date().toISOString().slice(0,10);
const date=()=>{
  // One far-future day per run/tenant, avoids collisions and any current
  // financial periods. Real dates, no fake DB statements or clock stubs.
  const offset=parseInt(uid().replaceAll('-','').slice(0,8),16)%5000;
  return new Date(Date.UTC(2100,0,1+offset)).toISOString().slice(0,10);
};
const mark=(step,result)=>observations.push({step,result,sha,environment:'homologation',at:new Date().toISOString()});
test.use({trace:'off',video:'off',screenshot:'off'});
test.afterAll(async()=>{
 await mkdir(dir,{recursive:true});
 await writeFile(join(dir,'evidence.json'),JSON.stringify(observations,null,2));
});
async function signin(ctx,owner){
 const healthy=await ctx.request.get(base+'/api/health/ready',{timeout:20000});
 expect(healthy.status()).toBe(200);
 expect((await healthy.json()).deploymentSha).toBe(sha);
 const auth=await ctx.request.get(base+'/api/auth/staging-login');
 expect(auth.status()).toBe(200);const mode=(await auth.json()).authMode;
 const pass=process.env['CISNE_HML_OWNER_'+owner+'_PASSPHRASE']||process.env.CISNE_HML_LOGIN_PASSPHRASE||'';
 expect(pass.length).toBeGreaterThanOrEqual(mode==='individual'?32:24);
 const payload=['individual','named_shared'].includes(mode)
  ?{login:process.env['CISNE_HML_OWNER_'+owner+'_LOGIN']||(owner==='A'?'abrahim':'rafael'),passphrase:pass}
  :{passphrase:pass};
 const r=await ctx.request.post(base+'/api/auth/staging-login',{data:payload,headers:{Origin:base}});
 expect(r.status()).toBe(200);
 expect((await r.json()).authenticated).toBe(true);
}
async function post(ctx,path,data,code){
 const r=await ctx.request.post(base+path,{data,headers:{Origin:base},timeout:35000});
 expect(r.status(),path+' '+r.status()).toBe(code);
 return r.json();
}
async function get(ctx,path,code=200){
 const r=await ctx.request.get(base+path,{timeout:30000});
 expect(r.status(),path).toBe(code);
 return code===200?r.json():null;
}
async function checkClosedPeriod(ctx,day){
 const ready=await get(ctx,'/api/finance/periods/preflight?periodStart='+day+'&periodEnd='+day);
 expect(ready.tier1Readiness.ready).toBe(true);
 expect(ready.tier1Readiness.blockers).toHaveLength(0);
 const closes=await get(ctx,'/api/finance/periods/close');
 for(const prior of closes.items){
  expect(prior.status==='closed'&&prior.periodStart<=day&&prior.periodEnd>=day).toBe(false);
 }
}
test('FIN-CLOSE-HML | two signed owners close isolated synthetic periods, linked GL, replay and permanent source guards',async({browser})=>{
 test.setTimeout(8*60*1000);
 const ctxA=await browser.newContext(),ctxB=await browser.newContext();
 try{
  await signin(ctxA,'A');await signin(ctxB,'B');
  for(const [owner,ctx,other] of [['A',ctxA,ctxB],['B',ctxB,ctxA]]){
   const periodDate=date();
   await checkClosedPeriod(ctx,periodDate);
   const accrual=await get(ctx,'/api/accounting/posting-rules?sourceType=payable_accrual');
   const payment=await get(ctx,'/api/accounting/posting-rules?sourceType=payable_payment');
   expect(Boolean(accrual.rule?.active&&payment.rule?.active)).toBe(true);
   expect(accrual.rule.creditAccountId).toBe(payment.rule.debitAccountId);
   const payableId=uid(),runId=uid(),payKey=uid(),periodId=uid(),tag=payableId.slice(0,8);
   const payable=await post(ctx,'/api/payables',{
    id:payableId,supplier:'CISNE HML FUTURE CLOSE '+tag,
    sourceReference:'HML-S30-PERIOD-'+tag,
    description:'Obrigacao sintetica de teste de fechamento de periodo',
    amount:'3.50',dueDate:periodDate
   },201);
   expect(payable.accounting?.status).toBe('auto_posted');
   const prepared=await post(ctx,'/api/finance/payment-runs',{
    id:runId,reference:'HML-CLOSE-'+tag,effectiveDate:periodDate,
    items:[{payableId,amount:'3.50'}]
   },201);
   expect(prepared.status).toBe('prepared');
   const executed=await post(ctx,'/api/finance/payment-runs/'+runId+'/commands',
    {key:payKey,action:'execute',expectedVersion:1},201);
   expect(executed.payments).toHaveLength(1);
   expect(executed.payments[0].accounting.status).toBe('auto_posted');
   const paymentId=executed.payments[0].id;
   const preflight=await get(ctx,'/api/finance/periods/preflight?periodStart='+periodDate+'&periodEnd='+periodDate);
   expect(preflight.tier1Readiness.ready).toBe(true);
   expect(preflight.tier1Readiness.blockers).toHaveLength(0);
   const closeInput={
    id:periodId,periodStart:periodDate,periodEnd:periodDate,
    reference:'HML-CLOSE-ISOLATED-'+tag
   };
   const close=await post(ctx,'/api/finance/periods/close',closeInput,201);
   expect(close).toMatchObject({id:periodId,status:'closed',replayed:false});
   const replay=await post(ctx,'/api/finance/periods/close',closeInput,200);
   expect(replay.replayed).toBe(true);
   const overlap=await ctx.request.post(base+'/api/finance/periods/close',{
    headers:{Origin:base},
    data:{...closeInput,id:uid(),reference:'Overlapping close '+tag}
   });
   expect(overlap.status()).toBe(409);
   expect((await overlap.json()).code).toBe('FINANCE_PERIOD_OVERLAP');
   const forbidden=await ctx.request.post(base+'/api/finance/transfers',{
    headers:{Origin:base},data:{
     id:uid(),fromAccountReference:'HML-FROM-'+tag,
     toAccountReference:'HML-TO-'+tag,amount:'1.00',
     effectiveDate:periodDate,reference:'Blocked transfer after closed period'
    }
   });
   expect(forbidden.status()).toBe(409);
   expect((await forbidden.json()).code).toBe('FINANCE_PERIOD_CLOSED');
   const attemptedReverse=await ctx.request.post(base+'/api/finance/payables/payments/'+paymentId+'/reverse',{
    headers:{Origin:base},data:{
     commandKey:uid(),effectiveDate:periodDate,
     reference:'Blocked source reversal after close'
    }
   });
   expect(attemptedReverse.status()).toBe(409);
   const code=(await attemptedReverse.json()).code;
   expect(['ACCOUNTING_CLOSED_ORIGIN','FINANCE_PERIOD_CLOSED']).toContain(code);
   await get(other,'/api/payables/'+payableId,404);
   await get(other,'/api/finance/payment-runs/'+runId,404);
   mark('HML-ISOLATED-CLOSE-'+owner,{
    owner,periodDate,periodId,payableId,runId,paymentId,postedAccrual:true,
    postedPayment:true,preflightReady:true,closeHttp:201,replayHttp:200,
    overlapHttp:409,newTransactionAfterClose:409,sourceReversalAfterClose:409,
    foreignRead:404,limitations:'An isolated future day was closed; current live period remained unclosed'
   });
  }
 }finally{await ctxA.close();await ctxB.close();}
});
