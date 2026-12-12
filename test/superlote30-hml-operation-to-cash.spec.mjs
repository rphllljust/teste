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
async function login(ctx,owner='B'){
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

async function read(ctx,path,status=200){
 const r=await ctx.request.get(base+path,{timeout:35000});
 expect(r.status(),path+' must return '+status).toBe(status);
 return status===200?r.json():null;
}
async function ensureFullReceiptAccounting(ctx){
 const accounts=(await read(ctx,'/api/accounting/accounts')).items;
 let bill=(await read(ctx,'/api/accounting/posting-rules?sourceType=invoice_billing')).rule;
 let receipt=(await read(ctx,'/api/accounting/posting-rules?sourceType=receivable_receipt')).rule;
 for(const [name,rule] of [['invoice_billing',bill],['receivable_receipt',receipt]])
  if(rule&&!Boolean(rule.active))throw Error('NO_GO:HML_POSTING_RULE_DISABLED_'+name);
 const byId=id=>accounts.find(a=>a.id===id);
 async function requiredAccount(id,type,code){
  if(id){
   const a=byId(id);expect(a,'Existing '+type+' account must exist').toBeTruthy();
   expect(a.type).toBe(type);expect(Boolean(a.active)).toBe(true);return id;
  }
  const a=accounts.find(x=>x.code===code);
  if(a){expect(a.type).toBe(type);expect(Boolean(a.active)).toBe(true);return a.id;}
  const newId=randomUUID();
  await post(ctx,'/api/accounting/accounts',{
   id:newId,code,name:'HML REL06 SYNTHETIC '+code,type,active:true
  },'REL-06-SETUP-ACCOUNT-'+code);
  accounts.push({id:newId,code,name:code,type,active:true});
  return newId;
 }
 const arId=await requiredAccount(bill?.debitAccountId||receipt?.creditAccountId,'asset','HML-REL06-AR');
 const revId=await requiredAccount(bill?.creditAccountId,'revenue','HML-REL06-REVENUE');
 const cashId=await requiredAccount(receipt?.debitAccountId,'asset','HML-REL06-CASH');
 expect(cashId,'Cash and A/R must be different').not.toBe(arId);
 if(bill)expect(bill.debitAccountId,'Same A/R account for billing and receipt').toBe(arId);
 if(receipt)expect(receipt.creditAccountId,'Receipt must credit the invoiced A/R account').toBe(arId);
 if(!bill)await post(ctx,'/api/accounting/posting-rules',{
  sourceType:'invoice_billing',commandKey:randomUUID(),expectedVersion:0,
  debitAccountId:arId,creditAccountId:revId,active:true
 },'REL-06-ENABLE-INVOICE-POSTING');
 if(!receipt)await post(ctx,'/api/accounting/posting-rules',{
  sourceType:'receivable_receipt',commandKey:randomUUID(),expectedVersion:0,
  debitAccountId:cashId,creditAccountId:arId,active:true
 },'REL-06-ENABLE-RECEIPT-POSTING');
 bill=(await read(ctx,'/api/accounting/posting-rules?sourceType=invoice_billing')).rule;
 receipt=(await read(ctx,'/api/accounting/posting-rules?sourceType=receivable_receipt')).rule;
 expect(bill.debitAccountId).toBe(receipt.creditAccountId);
 expect(Boolean(bill.active&&receipt.active)).toBe(true);
 mark('REL-06-ACCOUNTING-POLICY','PASS',{
  arId,revId,cashId,verifiedSameReceivableAccount:true,existingRulesPreserved:true
 });
 return {arId,revId,cashId};
}
async function findLedgerEntries(ctx,accountId,sourceReferences){
 const matches=new Map();
 for(let page=1;page<=120&&matches.size<sourceReferences.length;page++){
  const data=await read(ctx,'/api/accounting/ledger?accountId='+accountId+'&page='+page);
  for(const entry of data.items||[])
   if(sourceReferences.includes(entry.sourceReference))matches.set(entry.sourceReference,entry);
  if(!data.pageInfo?.hasMore)break;
 }
 for(const ref of sourceReferences)expect(matches.has(ref),'Missing persisted owner GL entry: '+ref).toBe(true);
 return matches;
}
const scaledMoney=value=>{
 const n=BigInt(String(value));return (n/10000n).toString()+'.'+(n%10000n).toString().padStart(4,'0');
};

test('REL-06 gap | real OS execution, measurement, invoice, receivable and settlement',async({browser})=>{
 test.setTimeout(9*60*1000);
 const ctx=await browser.newContext(),foreign=await browser.newContext();
 try{
  await login(ctx);await login(foreign,'A');
  const gl=await ensureFullReceiptAccounting(ctx);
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
  expect(billed.resource.accounting?.status,'Invoice must post A/R and revenue').toBe('auto_posted');
  const invoiceJournalId=billed.resource.accounting.journalId;
  expect(invoiceJournalId).toMatch(/^[0-9a-f-]{36}$/i);
  expect(invoiceId).toMatch(/^[0-9a-f-]{36}$/i);expect(receivableId).toMatch(/^[0-9a-f-]{36}$/i);
  const lookup=await ctx.request.get(base+'/api/finance/billing?commandKey='+billKey);
  expect(lookup.status()).toBe(200);expect((await lookup.json()).resource.invoiceId).toBe(invoiceId);
  const settlementKey=randomUUID();
  const settlementInput={receivableId,amount:String(amount),effectiveDate:date(0),
   reference:'RECEBIMENTO SINTETICO S30 '+tag,commandKey:settlementKey};
  const settle=await post(ctx,'/api/finance/receivables/settlements',settlementInput,'REL-06-RECEIVABLE-SETTLEMENT');
  expect(settle.ok).toBe(true);
  expect(settle.resource.id).toBe(settlementKey);
  expect(settle.resource.balance).toBe('0');
  expect(settle.resource.accounting?.status,'Receipt must post cash debit and A/R credit').toBe('auto_posted');
  const receiptJournalId=settle.resource.accounting.journalId;
  expect(receiptJournalId).toMatch(/^[0-9a-f-]{36}$/i);
  expect(receiptJournalId).not.toBe(invoiceJournalId);
  const duplicate=await post(ctx,'/api/finance/receivables/settlements',settlementInput,'REL-06-IDEMPOTENT-RECEIPT',200);
  expect(duplicate.replayed).toBe(true);
  expect(duplicate.resource.accounting.journalId).toBe(receiptJournalId);
  const concurrent=await Promise.all(Array.from({length:3},()=>ctx.request.post(
   base+'/api/finance/receivables/settlements',{headers:{Origin:base},data:settlementInput,timeout:35000})));
  for(const r of concurrent){
   expect(r.status(),'Concurrent receipt replay must be 200').toBe(200);
   const body=await r.json();expect(body.replayed).toBe(true);
   expect(body.resource.id).toBe(settlementKey);
   expect(body.resource.accounting.journalId).toBe(receiptJournalId);
  }
  const refs=['invoice:'+invoiceId,'settlement:'+settlementKey];
  const ar=await findLedgerEntries(ctx,gl.arId,refs);
  const bankCash=await findLedgerEntries(ctx,gl.cashId,[refs[1]]);
  const revenue=await findLedgerEntries(ctx,gl.revId,[refs[0]]);
  expect(ar.get(refs[0]).journalId).toBe(invoiceJournalId);
  expect(ar.get(refs[1]).journalId).toBe(receiptJournalId);
  expect(bankCash.get(refs[1]).journalId).toBe(receiptJournalId);
  expect(revenue.get(refs[0]).journalId).toBe(invoiceJournalId);
  const statementId=randomUUID(),lineId=randomUUID(),bankMatchKey=randomUUID();
  const money=scaledMoney(amount),today=date(0),firstDay=today.slice(0,8)+'01';
  await post(ctx,'/api/bank/statements',{
   id:statementId,accountReference:'HML-REL06-BANK-'+tag,
   sourceReference:'HML-REL06-RECEIPT-'+tag,periodStart:firstDay,
   periodEnd:today,openingBalance:'0',closingBalance:money,
   lines:[{id:lineId,externalKey:'HML-REL06-BANK-LINE-'+tag,bookedDate:today,
    amount:money,description:'Synthetic receipt only; no actual transfer'}]
  },'REL-06-REAL-BANK-STATEMENT');
  const matchBody={key:bankMatchKey,statementId,lineId,command:'match',version:1,
   targetType:'receipt',targetId:settlementKey};
  await post(ctx,'/api/bank/commands',matchBody,'REL-06-BANK-MATCH');
  const matchReplay=await post(ctx,'/api/bank/commands',matchBody,'REL-06-BANK-MATCH-REPLAY',200);
  expect(matchReplay.replayed).toBe(true);
  const statement=await read(ctx,'/api/bank/statements/'+statementId+'?state=matched');
  expect(statement.summary).toMatchObject({total:1,matched:1,unmatched:0});
  expect(statement.items[0].receiptId).toBe(settlementKey);
  await read(foreign,'/api/orders/'+orderId,404);
  await read(foreign,'/api/bank/statements/'+statementId,404);
  const foreignLedger=await read(foreign,'/api/accounting/ledger?accountId='+gl.arId);
  expect(foreignLedger.items).toHaveLength(0);
  const preflight=await read(ctx,'/api/finance/periods/preflight?periodStart='+firstDay+'&periodEnd='+today);
  expect(preflight.tier1Readiness?.status).toMatch(/^(ready|blocked)$/);
  mark('REL-06-SAME-CHAIN-INVOICE-CASH-BANK-GL','PASS',{
   clientId,proposalId,contractId,orderId,executionId,measurementId,invoiceId,receivableId,
   invoiceJournalId,receiptJournalId,settlementId:settlementKey,statementId,bankMatchId:bankMatchKey,
   amountScaled:String(amount),duplicateReceipts:0,
   originLinked:true,balancedFinancialPolicies:true,crossOwnerOrder:404,crossOwnerStatement:404,
   monthPreflightStatus:preflight.tier1Readiness.status,
   monthPreflightBlockers:preflight.tier1Readiness.blockers,
   periodClosePerformed:false,
   limitation:'Do not close a shared HML owner accounting period; exact isolated PostgreSQL test covers final period close.'
  });
  const order=await ctx.request.get(base+'/api/orders/'+orderId);expect(order.status()).toBe(200);
  const dto=(await order.json()).order;
  expect(dto.relations.clientId).toBe(clientId);expect(dto.relations.contractId).toBe(contractId);
  expect(dto.relations.measurements).toBeGreaterThanOrEqual(1);
  expect(dto.relations.invoices).toBeGreaterThanOrEqual(1);
  expect(dto.relations.receivables).toBeGreaterThanOrEqual(1);
  mark('REL-06-PARTIAL-CHAIN','PASS',{clientId,proposalId,contractId,orderId,executionId,measurementId,invoiceId,receivableId,amountScaled:String(amount),realPostgresql:true,scope:'field execution → measurement → invoicing → receivable settlement',remaining:'REL-06 full business journey still needs solicitation, all modules and external fiscal verification'});
 }finally{await ctx.close();await foreign.close();}
});
