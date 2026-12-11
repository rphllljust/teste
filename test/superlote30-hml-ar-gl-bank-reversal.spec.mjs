import {test,expect} from 'playwright/test';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const base='https://cisne-erp-hml-homologation.up.railway.app';
const expected=process.env.CISNE_HML_APP_SHA||'';
const dir=process.env.CISNE_HML_EVIDENCE_DIR||'./evidence';
const evidence=[];
test.use({trace:'off',video:'off',screenshot:'off'});
test.afterAll(async()=>{await mkdir(dir,{recursive:true});await writeFile(join(dir,'evidence.json'),JSON.stringify(evidence,null,2));});
const date=(days)=>new Date(Date.now()+days*86400000).toISOString().slice(0,10);
const mark=(step,status,details)=>evidence.push({step,status,details,sha:expected,environment:'homologation',at:new Date().toISOString()});
async function post(ctx,path,data,label,status=201){
 const r=await ctx.request.post(base+path,{headers:{Origin:base},data,timeout:35000});
 mark(label,r.status()===status?'PASS':'FAIL',{expectedHttp:status,actualHttp:r.status()});
 expect(r.status(),label+' failed').toBe(status);
 return r.json();
}
async function login(ctx,owner){
 const r=await ctx.request.get(base+'/api/health/ready',{timeout:20000});
 expect(r.status()).toBe(200);
 const h=await r.json();expect(h.ready).toBe(true);expect(h.deploymentSha).toBe(expected);
 const info=await ctx.request.get(base+'/api/auth/staging-login');expect(info.status()).toBe(200);
 const auth=await info.json();
 const pass=process.env['CISNE_HML_OWNER_'+owner+'_PASSPHRASE']||process.env.CISNE_HML_LOGIN_PASSPHRASE||'';
 expect(pass.length).toBeGreaterThanOrEqual(auth.authMode==='individual'?32:24);
 const body=['individual','named_shared'].includes(auth.authMode)?{login:process.env['CISNE_HML_OWNER_'+owner+'_LOGIN']||(owner==='A'?'abrahim':'rafael'),passphrase:pass}:{passphrase:pass};
 const s=await ctx.request.post(base+'/api/auth/staging-login',{headers:{Origin:base},data:body});
 expect(s.status()).toBe(200);expect((await s.json()).authenticated).toBe(true);
 mark('HML-RUNTIME-SESSION','PASS',{deploymentSha:expected,authMode:auth.authMode});
}
test('FIN-AR-HML | two owners full OS-to-invoice with native double-entry cash, bank match and source reversal',async({browser})=>{
 test.setTimeout(9*60*1000);
 for(const owner of ['A','B']){
 const ctx=await browser.newContext();
 try{
  await login(ctx,owner);
  const gl=await ensureArPosting(ctx,owner);
  const clientId=randomUUID(),proposalId=randomUUID(),contractId=randomUUID(),orderId=randomUUID(),tag=orderId.slice(0,8);
  const create=await post(ctx,'/api/clients',{id:clientId,data:{legalName:'CISNE S30 OPERACIONAL '+tag,tradeName:null,document:null,email:null,phone:null}},'PRECONDITION-CLIENT');
  expect(create.resource.id).toBe(clientId);
  await post(ctx,'/api/proposals',{id:proposalId,clientId,clientVersion:1,data:{title:'PROPOSTA S30 '+tag,scope:'Execucao sintetica de servico de campo',validUntil:date(50),lines:[{description:'Servicos de campo',unit:'un',quantity:'1',unitPrice:'125.00'}]}},'PRECONDITION-PROPOSAL');
  const issued=await post(ctx,'/api/proposals/'+proposalId+'/commands',{key:randomUUID(),version:1,command:'issue'},'PRECONDITION-ISSUED',200);expect(issued.state).toBe('issued');
  const accepted=await post(ctx,'/api/proposals/'+proposalId+'/commands',{key:randomUUID(),version:2,command:'accept',reference:'ACEITE S30 '+tag},'PRECONDITION-ACCEPTED',200);expect(accepted.state).toBe('accepted');
  await post(ctx,'/api/contracts',{id:contractId,proposalId,proposalVersion:3,purchaseOrderId:null,reference:'CONTRATO S30 '+tag,terms:{scope:'Servico sintetico',startsOn:date(-1),endsOn:null}},'PRECONDITION-CONTRACT');
  const contract=await post(ctx,'/api/contracts/'+contractId+'/commands',{key:randomUUID(),version:1,command:'activate',signedReference:'ACEITE FORMAL S30 '+tag},'PRECONDITION-ACTIVATE',200);expect(contract.state).toBe('active');
  await post(ctx,'/api/orders',{id:orderId,title:'OS S30 EXECUCAO '+tag,category:'Serviços',description:'Jornada operacional sintetica',dueDate:null,clientId,clientVersion:1,contractId,contractVersion:2},'PRECONDITION-ORDER');
  let version=1;
  for(const command of ['authorize','start']){
   const r=await post(ctx,'/api/commands',{id:orderId,version,key:randomUUID(),command},'REL-06-OS-'+command.toUpperCase());
   expect(r.resource.rowVersion).toBe(version+1);version++;
  }
  const executionId=randomUUID();
  const execution=await post(ctx,'/api/orders/'+orderId+'/execution',{command:'report',key:executionId,version,resourceKind:'labor',description:'Execucao sintetica real de campo',quantity:'2',unit:'h',resourceReference:'S30-HML-HOURS',effectiveDate:date(0),reference:'S30 E2E '+tag},'REL-06-EXECUTION-POST');
  expect(execution.resource.id).toBe(executionId);
  const complete=await post(ctx,'/api/commands',{id:orderId,version,key:randomUUID(),command:'complete'},'REL-06-OS-COMPLETE');
  version++;expect(complete.resource.rowVersion).toBe(version);
  const measurement=await post(ctx,'/api/commands',{id:orderId,version,key:randomUUID(),command:'measure',description:'Medicao sintetica vinculada ao apontamento',amount:'125,00',evidenceIds:[executionId]},'REL-06-MEASUREMENT-POST');
  const measurementId=measurement.resource.id;expect(measurement.resource.rowVersion).toBe(1);
  const approved=await post(ctx,'/api/commands',{id:measurementId,version:1,key:randomUUID(),command:'approve_measurement'},'REL-06-MEASUREMENT-APPROVE');
  expect(approved.resource.rowVersion).toBe(2);
  const billKey=randomUUID();
  const billed=await post(ctx,'/api/finance/billing',{measurementId,dueDate:date(30),commandKey:billKey,expectedVersion:2},'REL-06-INVOICE-AND-RECEIVABLE');
  const {invoiceId,receivableId,amount}=billed.resource;
  expect(invoiceId).toMatch(/^[0-9a-f-]{36}$/i);expect(receivableId).toMatch(/^[0-9a-f-]{36}$/i);
  const lookup=await ctx.request.get(base+'/api/finance/billing?commandKey='+billKey);
  expect(lookup.status()).toBe(200);expect((await lookup.json()).resource.invoiceId).toBe(invoiceId);
  const settlementKey=randomUUID();
  const settle=await post(ctx,'/api/finance/receivables/settlements',{receivableId,amount:String(amount),effectiveDate:date(0),reference:'RECEBIMENTO SINTETICO S30 '+tag,commandKey:settlementKey},'REL-06-RECEIVABLE-SETTLEMENT');
  expect(settle.ok).toBe(true);

  expect(settle.resource.accounting.status).toBe('auto_posted');
  const before=await findJournals(ctx,['invoice:'+invoiceId,'settlement:'+settlementKey]);
  expect(before.get('invoice:'+invoiceId).debitScaled).toBe(String(amount));
  expect(before.get('settlement:'+settlementKey).creditScaled).toBe(String(amount));
  const cash=await ctx.request.get(base+'/api/accounting/ledger?accountId='+gl.cashId+'&from='+date(0)+'&to='+date(0));
  expect(cash.status()).toBe(200);
  expect((await cash.json()).items.some(x=>x.sourceReference==='settlement:'+settlementKey)).toBe(true);
  const amountHuman=(Number(amount)/10000).toFixed(2);
  const statementId=randomUUID(),lineId=randomUUID(),matchKey=randomUUID();
  const bank=await post(ctx,'/api/bank/statements',{
   id:statementId,accountReference:'HML-AR-CASH-'+tag,sourceReference:'HML-AR-RECEIPT-'+tag,
   periodStart:date(0),periodEnd:date(0),openingBalance:'0',closingBalance:amountHuman,
   lines:[{id:lineId,externalKey:'HML-AR-LINE-'+tag,bookedDate:date(0),amount:amountHuman,
    description:'Recebimento sintético vinculado ao contrato e OS'}]
  },'AR-BANK-IMPORT');
  expect(bank.id).toBe(statementId);
  const match={key:matchKey,statementId,lineId,command:'match',version:1,targetType:'receipt',targetId:settlementKey};
  await post(ctx,'/api/bank/commands',match,'AR-BANK-MATCH');
  const bankReplay=await post(ctx,'/api/bank/commands',match,'AR-BANK-REPLAY',200);
  expect(bankReplay.replayed).toBe(true);
  const matched=await ctx.request.get(base+'/api/bank/statements/'+statementId+'?state=all');
  expect(matched.status()).toBe(200);
  expect((await matched.json()).summary).toMatchObject({total:1,matched:1,unmatched:0});
  // Real HML negative: never reverse an AR receipt while its bank match is active.
  // Use a fresh key: this rejected command must leave no financial side effect.
  const prematureReverse=await ctx.request.post(
   base+'/api/finance/receivables/settlements/'+settlementKey+'/reverse',{
    headers:{Origin:base},data:{commandKey:randomUUID(),effectiveDate:date(0),
     reference:'BLOCKED WHILE RECONCILED '+tag}
   });
  expect(prematureReverse.status()).toBe(409);
  expect((await prematureReverse.json()).code).toBe('BANK_RECONCILIATION_ACTIVE');
  const stillMatched=await ctx.request.get(base+'/api/bank/statements/'+statementId+'?state=all');
  expect(stillMatched.status()).toBe(200);
  expect((await stillMatched.json()).summary).toMatchObject({total:1,matched:1,unmatched:0});
  mark('FIN-AR-HML-RECONCILED-REVERSAL-DENIED-'+owner,'PASS',{
    activeBankMatch:true,reverseDenied:409,code:'BANK_RECONCILIATION_ACTIVE',
    unchangedBankMatch:true
  });
  await post(ctx,'/api/bank/commands',{key:randomUUID(),statementId,lineId,command:'unmatch',
   version:1,matchId:matchKey},'AR-BANK-UNMATCH');
  const unpaid=await ctx.request.get(base+'/api/bank/statements/'+statementId+'?state=all');
  expect(unpaid.status()).toBe(200);
  expect((await unpaid.json()).summary).toMatchObject({total:1,matched:0,unmatched:1});
  const reverseKey=randomUUID(),reversalBody={commandKey:reverseKey,effectiveDate:date(0),
   reference:'HML AR RECEIPT REVERSAL '+tag};
  const reversed=await post(ctx,'/api/finance/receivables/settlements/'+settlementKey+'/reverse',
   reversalBody,'AR-SOURCE-REVERSAL');
  expect(reversed.resource.accounting.status).toBe('auto_reversed');
  const reversedReplay=await post(ctx,'/api/finance/receivables/settlements/'+settlementKey+'/reverse',
   reversalBody,'AR-SOURCE-REVERSAL-IDEMPOTENT',200);
  expect(reversedReplay.replayed).toBe(true);
  const journalAfter=await findJournals(ctx,['invoice:'+invoiceId,'settlement:'+settlementKey,
   'settlement-reversal:'+reverseKey]);
  expect(journalAfter.get('settlement-reversal:'+reverseKey).reversalOf)
   .toBe(before.get('settlement:'+settlementKey).id);
  expect(journalAfter.get('settlement-reversal:'+reverseKey).debitScaled).toBe(String(amount));
  const preflight=await ctx.request.get(base+'/api/finance/periods/preflight?periodStart='+date(0)+'&periodEnd='+date(0));
  expect(preflight.status()).toBe(200);
  const prep=await preflight.json();
  mark('FIN-AR-HML-DOUBLE-ENTRY-RECONCILIATION-'+owner,'PASS',{
   invoiceId,receivableId,settlementKey,statementId,amountScaled:String(amount),
   journalsBalanced:3,bankMatched:201,bankUnmatched:201,sourceReversalLinked:true,
   periodReady:prep.tier1Readiness?.ready===true,
   periodBlockers:(prep.tier1Readiness?.blockers||[]).map(x=>x.code),
   limitations:'Period close not executed; fiscal issuance and external bank transmission not asserted'
  });

  const foreign=await browser.newContext();
  try{
   await login(foreign,owner==='A'?'B':'A');
   const inaccessibleOrder=await foreign.request.get(base+'/api/orders/'+orderId);
   expect(inaccessibleOrder.status()).toBe(404);
   const inaccessibleStatement=await foreign.request.get(base+'/api/bank/statements/'+statementId+'?state=all');
   expect(inaccessibleStatement.status()).toBe(404);
   const inaccessibleLedger=await foreign.request.get(base+'/api/accounting/ledger?accountId='+gl.cashId);
   expect(inaccessibleLedger.status()).toBe(200);
   expect((await inaccessibleLedger.json()).items).toHaveLength(0);
   mark('FIN-AR-FOREIGN-OWNER-'+owner,'PASS',{orderDenied:404,bankDenied:404,foreignLedgerRows:0});
  }finally{await foreign.close();}
  const order=await ctx.request.get(base+'/api/orders/'+orderId);expect(order.status()).toBe(200);
  const dto=(await order.json()).order;
  expect(dto.relations.clientId).toBe(clientId);expect(dto.relations.contractId).toBe(contractId);
  expect(dto.relations.measurements).toBeGreaterThanOrEqual(1);
  expect(dto.relations.invoices).toBeGreaterThanOrEqual(1);
  expect(dto.relations.receivables).toBeGreaterThanOrEqual(1);
  mark('REL-06-PARTIAL-CHAIN','PASS',{clientId,proposalId,contractId,orderId,executionId,measurementId,invoiceId,receivableId,amountScaled:String(amount),realPostgresql:true,scope:'field execution → measurement → invoicing → receivable settlement',remaining:'REL-06 full business journey still needs solicitation, all modules and external fiscal verification'});
 }finally{await ctx.close();}
 }
});


async function ensureArPosting(ctx,owner){
 let accounts=(await (await ctx.request.get(base+'/api/accounting/accounts')).json()).items;
 const existing=id=>accounts.find(a=>a.id===id&&Boolean(a.active));
 async function account(code,type){
  const current=accounts.find(a=>a.code===code);
  if(current){expect(current.type).toBe(type);expect(Boolean(current.active)).toBe(true);return current.id;}
  const id=randomUUID();
  const created=await post(ctx,'/api/accounting/accounts',{id,code,name:'HML AR NATIVO '+code,type,active:true},
   'AR-CHART-ACCOUNT-'+owner);
  expect(created.resource.account.type).toBe(type);
  accounts=(await (await ctx.request.get(base+'/api/accounting/accounts')).json()).items;
  return id;
 }
 async function rule(type){
  const r=await ctx.request.get(base+'/api/accounting/posting-rules?sourceType='+type);
  expect(r.status()).toBe(200);return (await r.json()).rule;
 }
 let invoice=await rule('invoice_billing'),receipt=await rule('receivable_receipt');
 for(const r of [invoice,receipt]){
  if(r&&!Boolean(r.active))throw new Error('NO_GO:HML_AR_POLICY_INTENTIONALLY_INACTIVE owner='+owner);
 }
 const arId=invoice?invoice.debitAccountId:receipt?receipt.creditAccountId:await account('HML-S30-AR','asset');
 const revenueId=invoice?invoice.creditAccountId:await account('HML-S30-AR-REV','revenue');
 const cashId=receipt?receipt.debitAccountId:await account('HML-S30-AR-CASH','asset');
 expect(existing(arId)?.type).toBe('asset');
 expect(existing(revenueId)?.type).toBe('revenue');
 expect(existing(cashId)?.type).toBe('asset');
 if(!invoice)await post(ctx,'/api/accounting/posting-rules',{
  sourceType:'invoice_billing',commandKey:randomUUID(),expectedVersion:0,
  debitAccountId:arId,creditAccountId:revenueId,active:true},'AR-INVOICE-RULE-'+owner);
 if(!receipt)await post(ctx,'/api/accounting/posting-rules',{
  sourceType:'receivable_receipt',commandKey:randomUUID(),expectedVersion:0,
  debitAccountId:cashId,creditAccountId:arId,active:true},'AR-RECEIPT-RULE-'+owner);
 invoice=await rule('invoice_billing');receipt=await rule('receivable_receipt');
 expect(Boolean(invoice.active&&receipt.active)).toBe(true);
 expect(invoice.debitAccountId).toBe(receipt.creditAccountId);
 mark('AR-POSTING-POLICIES-'+owner,'PASS',{invoiceBillingActive:true,receiptPostingActive:true,
  arOriginAccountMatchesReceipt:true,noExistingPolicyOverwritten:true});
 return{arId,revenueId,cashId};
}
async function findJournals(ctx,refs){
 const found=new Map();
 for(let page=1;page<=45&&found.size<refs.length;page++){
  const r=await ctx.request.get(base+'/api/accounting/journals?page='+page);
  expect(r.status()).toBe(200);const data=await r.json();
  for(const item of data.items)if(refs.includes(item.sourceReference))found.set(item.sourceReference,item);
  if(!data.pageInfo.hasMore)break;
 }
 expect(found.size,'Missing real origin-linked GL journals').toBe(refs.length);
 for(const ref of refs){
  const j=found.get(ref);expect(j.status).toBe('posted');
  expect(BigInt(j.debitScaled)).toBeGreaterThan(0n);
  expect(j.debitScaled).toBe(j.creditScaled);
 }
 return found;
}
