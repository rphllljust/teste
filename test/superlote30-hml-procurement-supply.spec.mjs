import {test,expect} from 'playwright/test';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const base='https://cisne-erp-hml-homologation.up.railway.app';
const sha=process.env.CISNE_HML_APP_SHA||'';
const dir=process.env.CISNE_HML_EVIDENCE_DIR||'./evidence',observations=[];
const uid=()=>randomUUID(), mark=(id,v)=>observations.push({id,v,sha,environment:'homologation',at:new Date().toISOString()});
const post=(ctx,path,data)=>ctx.request.post(base+path,{headers:{Origin:base},data,timeout:30000});
test.use({trace:'off',video:'off',screenshot:'off'});
test.afterAll(async()=>{await mkdir(dir,{recursive:true});await writeFile(join(dir,'evidence.json'),JSON.stringify(observations,null,2));});
async function login(ctx,owner){
 const ready=await ctx.request.get(base+'/api/health/ready',{timeout:20000});
 expect(ready.status()).toBe(200);
 expect((await ready.json()).deploymentSha).toBe(sha);
 const r=await ctx.request.get(base+'/api/auth/staging-login');
 expect(r.status()).toBe(200);
 const mode=(await r.json()).authMode;
 const pass=process.env['CISNE_HML_OWNER_'+owner+'_PASSPHRASE']||process.env.CISNE_HML_LOGIN_PASSPHRASE||'';
 expect(pass.length).toBeGreaterThanOrEqual(mode==='individual'?32:24);
 const payload=['individual','named_shared'].includes(mode)?{
  login:process.env['CISNE_HML_OWNER_'+owner+'_LOGIN']||(owner==='B'?'rafael':'abrahim'),passphrase:pass
 }:{passphrase:pass};
 const response=await post(ctx,'/api/auth/staging-login',payload);
 expect(response.status()).toBe(200);
 expect((await response.json()).authenticated).toBe(true);
}

async function readHml(ctx,path,status=200){
 const r=await ctx.request.get(base+path,{timeout:35000});
 expect(r.status(),path).toBe(status);
 return status===200?r.json():null;
}
async function postedJournals(ctx,refs){
 const found=new Map();
 for(let page=1;page<=120&&found.size<refs.length;page++){
  const result=await readHml(ctx,'/api/accounting/journals?page='+page);
  for(const entry of result.items)
   if(refs.includes(entry.sourceReference))found.set(entry.sourceReference,entry);
  if(!result.pageInfo.hasMore)break;
 }
 for(const ref of refs){
  expect(found.has(ref),'Expected origin-linked journal '+ref).toBe(true);
  const j=found.get(ref);
  expect(j.status).toBe('posted');
  expect(BigInt(j.debitScaled)).toBeGreaterThan(0n);
  expect(j.debitScaled).toBe(j.creditScaled);
 }
 return found;
}

test('REL-06 directed: HML requisition approval conversion PO receipt stock, idempotency and denied foreign owner',async({browser})=>{
 test.setTimeout(8*60*1000);
 const b=await browser.newContext(),a=await browser.newContext();
 const ids={item:uid(),supplier:uid(),req:uid(),line:uid(),po:uid(),receipt:uid()};
 const tag=uid().replaceAll('-','').slice(0,12);
 try{
  await login(b,'B');await login(a,'A');
  const item=await post(b,'/api/inventory',{type:'create',id:ids.item,sku:'S30HML'+tag,name:'S30 SYNTHETIC MATERIAL '+tag,unit:'un',minimum:'0'});
  expect(item.status()).toBe(201);
  const supplier=await post(b,'/api/procurement',{type:'supplier',id:ids.supplier,legalName:'S30 SYNTHETIC SUPPLIER '+tag,document:'S30SUP'+tag,email:''});
  expect(supplier.status()).toBe(201);
  const created=await post(b,'/api/procurement/requisitions',{
   action:'create',key:uid(),id:ids.req,orderId:null,supplierId:ids.supplier,
   reference:'S30REQ-'+tag,justification:'Teste sintetico de compra auditavel S30',
   expectedOn:new Date().toISOString().slice(0,10),freightScaled:0,additionalCostsScaled:0,
   lines:[{id:ids.line,itemId:ids.item,quantityMilli:3000,unitPriceScaled:125000,discountScaled:0,taxScaled:0}]
  });
  expect(created.status()).toBe(201);
  expect((await created.json()).resource).toMatchObject({id:ids.req,rowVersion:1,status:'draft'});
  const approved=await post(b,'/api/procurement/requisitions',{action:'approve',key:uid(),id:ids.req,expectedVersion:1});
  expect(approved.status()).toBe(200);
  expect((await approved.json()).resource).toMatchObject({id:ids.req,rowVersion:2,status:'approved'});
  const conversion=await post(b,'/api/procurement/requisitions',{action:'convert',key:uid(),id:ids.req,expectedVersion:2,purchaseOrderId:ids.po});
  expect(conversion.status()).toBe(200);
  expect((await conversion.json()).purchaseOrderId).toBe(ids.po);
  const get=await b.request.get(base+'/api/procurement/'+ids.po);
  expect(get.status()).toBe(200);
  const po=await get.json();
  expect(po.order.status).toBe('draft');
  expect(po.lines).toHaveLength(1);
  expect(po.lines[0].itemId).toBe(ids.item);
  const foreignPO=await a.request.get(base+'/api/procurement/'+ids.po);
  expect(foreignPO.status()).toBe(404);
  const foreignInventory=await a.request.get(base+'/api/inventory?item='+ids.item);
  expect(foreignInventory.status()).toBe(404);
  const crossMutation=await post(a,'/api/procurement/'+ids.po+'/commands',{key:uid(),version:1,command:'approve'});
  expect(crossMutation.status()).toBe(404);
  const poApprove=await post(b,'/api/procurement/'+ids.po+'/commands',{key:uid(),version:1,command:'approve'});
  expect(poApprove.status()).toBe(200);
  const receiptBody={key:ids.receipt,version:2,reference:'S30REC-'+tag,lines:[{lineId:po.lines[0].id,accepted:'3',rejected:'0'}]};
  const receipt=await post(b,'/api/procurement/'+ids.po+'/receipts',receiptBody);
  expect(receipt.status()).toBe(201);
  expect((await receipt.json()).resource).toMatchObject({id:ids.receipt,orderId:ids.po});
  const replay=await post(b,'/api/procurement/'+ids.po+'/receipts',receiptBody);
  expect(replay.status()).toBe(200);
  expect((await replay.json()).replayed).toBe(true);
  const detail=await b.request.get(base+'/api/procurement/'+ids.po);
  expect(detail.status()).toBe(200);
  const after=await detail.json();
  expect(after.order.status).toBe('received');
  expect(after.receipts).toHaveLength(1);
  expect(Number(after.lines[0].receivedQuantity)).toBe(3000);
  expect(Number(after.lines[0].movementCount)).toBe(1);
  expect(after.reconciled).toBe(true);
  const inventory=await b.request.get(base+'/api/inventory?item='+ids.item);
  expect(inventory.status()).toBe(200);
  const stock=await inventory.json();
  expect(Number(stock.item.balance)).toBe(3000);
  expect(Number(stock.pageInfo.movementsTotal)).toBe(1);
  // Same immutable PO/receipt -> supplier invoice -> actual payable -> payment ->
  // balanced accrual/payment GL -> manual bank reconciliation.
  const invoiceKey=uid(),paymentRunId=uid(),executionKey=uid(),bankId=uid(),lineId=uid(),bankMatchId=uid();
  const day=new Date().toISOString().slice(0,10);
  const due=new Date(Date.now()+30*86400000).toISOString().slice(0,10);
  const supplierInvoice={key:invoiceKey,supplierId:ids.supplier,documentNumber:'HMLREL06NF'+tag,
   issueDate:day,dueDate:due,amount:'37.50'};
  const invoiceResponse=await post(b,'/api/procurement/'+ids.po+'/supplier-invoice',supplierInvoice);
  expect(invoiceResponse.status(),'Real three-way matched invoice').toBe(201);
  const matchedInvoice=await invoiceResponse.json();
  expect(matchedInvoice.resource.payableId).toBe(invoiceKey);
  expect(matchedInvoice.resource.amountScaled).toBe('375000');
  expect(matchedInvoice.resource.accounting?.status,'PO invoice must create accrual GL').toBe('auto_posted');
  const invoiceJournalId=matchedInvoice.resource.accounting.journalId;
  expect(invoiceJournalId).toMatch(/^[0-9a-f-]{36}$/i);
  const supplierReplay=await post(b,'/api/procurement/'+ids.po+'/supplier-invoice',supplierInvoice);
  expect(supplierReplay.status()).toBe(200);
  expect((await supplierReplay.json()).resource.payableId).toBe(invoiceKey);
  const supplierInvoiceDetail=await readHml(b,'/api/procurement/'+ids.po+'/supplier-invoice');
  expect(supplierInvoiceDetail.invoice.payableId).toBe(invoiceKey);
  await readHml(a,'/api/procurement/'+ids.po+'/supplier-invoice',404);
  const batch={id:paymentRunId,reference:'HML-REL06-P2P-'+tag,
   effectiveDate:day,items:[{payableId:invoiceKey,amount:'37.50'}]};
  const run=await post(b,'/api/finance/payment-runs',batch);
  expect(run.status()).toBe(201);
  const execute={key:executionKey,action:'execute',expectedVersion:1};
  const executed=await post(b,'/api/finance/payment-runs/'+paymentRunId+'/commands',execute);
  expect(executed.status()).toBe(201);
  const executedBody=await executed.json();
  expect(executedBody.payments).toHaveLength(1);
  const payment=executedBody.payments[0];
  expect(payment.accounting?.status,'Payable payment must create cash GL').toBe('auto_posted');
  expect(payment.accounting.journalId).toMatch(/^[0-9a-f-]{36}$/i);
  const replayBatch=await post(b,'/api/finance/payment-runs/'+paymentRunId+'/commands',execute);
  expect(replayBatch.status()).toBe(200);
  expect((await replayBatch.json()).paymentIds).toEqual([payment.id]);
  const payable=await readHml(b,'/api/payables/'+invoiceKey);
  expect(payable.projection.facts.outstandingScaled).toBe('0');
  const refs=['payable:'+invoiceKey,'payable-payment:'+payment.id];
  const journals=await postedJournals(b,refs);
  expect(journals.get(refs[0]).id).toBe(invoiceJournalId);
  expect(journals.get(refs[1]).id).toBe(payment.accounting.journalId);
  for(const ref of refs){
   expect(journals.get(ref).debitScaled).toBe('375000');
   expect(journals.get(ref).creditScaled).toBe('375000');
  }
  await post(b,'/api/bank/statements',{
   id:bankId,accountReference:'HML-REL06-P2P-'+tag,
   sourceReference:'HML-REL06-P2P-STMT-'+tag,
   periodStart:day,periodEnd:day,openingBalance:'0',closingBalance:'-37.50',
   lines:[{id:lineId,externalKey:'HML-REL06-P2P-LINE-'+tag,
    bookedDate:day,amount:'-37.50',description:'Synthetic purchase payment, not external bank transfer'}]
  }).then(async r=>expect(r.status()).toBe(201));
  const match={key:bankMatchId,statementId:bankId,lineId,command:'match',version:1,
   targetType:'payment',targetId:payment.id};
  const reconciled=await post(b,'/api/bank/commands',match);
  expect(reconciled.status()).toBe(201);
  const bankReplay=await post(b,'/api/bank/commands',match);
  expect(bankReplay.status()).toBe(200);expect((await bankReplay.json()).replayed).toBe(true);
  const statement=await readHml(b,'/api/bank/statements/'+bankId+'?state=matched');
  expect(statement.summary).toMatchObject({total:1,matched:1,unmatched:0});
  expect(statement.items[0].paymentId).toBe(payment.id);
  await readHml(a,'/api/payables/'+invoiceKey,404);
  await readHml(a,'/api/finance/payment-runs/'+paymentRunId,404);
  await readHml(a,'/api/bank/statements/'+bankId,404);
  const period=await readHml(b,'/api/finance/periods/preflight?periodStart='+day+'&periodEnd='+day);
  mark('REL-06-TRUE-P2P-GL-BANK-CHAIN',{
   ids,invoiceId:invoiceKey,payableId:invoiceKey,paymentRunId,paymentId:payment.id,
   accrualJournalId:invoiceJournalId,paymentJournalId:payment.accounting.journalId,
   bankStatementId:bankId,bankMatchId,
   state:'ONE_PERSISTED_CHAIN',amountScaled:'375000',threeWayMatch:true,
   stockReceivedMilli:3000,payableOutstandingScaled:'0',originLinkedDoubleEntry:true,
   bankMatched:true,tenantDenials:3,periodClosePerformed:false,
   monthPreflightStatus:period.tier1Readiness?.status,
   monthPreflightBlockers:period.tier1Readiness?.blockers,
   limitation:'No external bank transmission or closing a shared HML accounting period.'
  });

  const forbiddenCancel=await post(b,'/api/procurement/'+ids.po+'/commands',{key:uid(),version:3,command:'cancel'});
  expect(forbiddenCancel.status()).toBe(409);
  mark('REL-06-PROCUREMENT-DIRECTED',{
   ids,status:'PASS',http:{item:201,supplier:201,requisition:201,approve:200,convert:200,
    poApprove:200,receipt:201,replay:200,foreignPO:404,foreignInventory:404,
    crossMutation:404,forbiddenCancel:409},
   orderStatus:after.order.status,receiptCount:after.receipts.length,
   movementCount:stock.pageInfo.movementsTotal,closingBalanceMilli:stock.item.balance,
   caveat:'Directed procurement route only: not complete REL-06; different ERP owners are NOT separate NextCRM tenants'});
 }finally{await b.close();await a.close();}
});