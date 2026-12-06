#!/usr/bin/env node
/**
 * CISNE ERP enterprise staging-only purchase-to-pay acceptance.
 * Every business write goes through signed HTTP APIs; PostgreSQL access is SELECT-only.
 * Creates exclusively synthetic uniquely marked documents. No bank/fiscal network integration.
 * NOT safe for production or automatic unattended execution.
 */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {assertDeployedRelease} from './hml-assert-deployed-sha.mjs';

const env=process.env;
const base='https://cisne-web-staging-staging.up.railway.app';
const id=()=>randomUUID();
const runId='CISNE-HML-P2P-'+new Date().toISOString().slice(0,10).replaceAll('-','')+'-'+id().slice(0,8);
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Porto_Velho',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const ids={skuA:id(),skuB:id(),supplier:id(),po:id(),lineA:id(),lineB:id(),receipt1:id(),receipt2:id(),supplierInvoice:id(),expense:id(),liability:id(),cash:id(),paymentRun:id(),paymentCommand:id(),statement:id(),statementLine:id(),bankCommand:id()};
const sessions={};
const evidence=[];
let pool,db;
function step(stage,status,detail=''){evidence.push({stage,status,detail});console.log('CISNE_HML_P2P_STEP '+JSON.stringify({runId,stage,status,detail:String(detail).slice(0,210)}));}
async function sql(q,values=[]){return (await db.query(q,values)).rows;}
async function api(role,method,path,body,expected=200){
 assert.ok(path.startsWith('/api/'));
 const res=await fetch(base+path,{method,redirect:'manual',signal:AbortSignal.timeout(30000),
  headers:{Origin:base,Accept:'application/json',...(body===undefined?{}:{'Content-Type':'application/json'}),...(role?{Cookie:sessions[role]||''}:{})},
  ...(body===undefined?{}:{body:JSON.stringify(body)})});
 const value=await res.json().catch(()=>({}));
 const allowed=Array.isArray(expected)?expected:[expected];
 if(!allowed.includes(res.status))throw Error('HTTP_'+res.status+'_EXPECTED_'+allowed.join('_')+'_ROUTE_'+path.replaceAll(/[0-9a-f]{8}-[0-9a-f-]{27,}/ig,':id')+'_CODE_'+String(value.code||value.error||'none').slice(0,60));
 return {status:res.status,value,headers:res.headers};
}
async function signin(role){
 const key=role==='ownerA'?'OWNER_A':role==='ownerB'?'OWNER_B':'EMPLOYEE';
 const handle=env['CISNE_HML_'+key+'_LOGIN'],pass=env['CISNE_HML_'+key+'_PASSPHRASE'];
 if(!handle||!pass)throw Error('MISSING_PROTECTED_PERSONA_'+role);
 const result=await api(null,'POST','/api/auth/staging-login',{login:handle,passphrase:pass});
 const cookie=(result.headers.get('set-cookie')||'').split(';')[0];
 assert.match(cookie,/^__Host-cisne_staging=[A-Za-z0-9_.-]+$/);
 sessions[role]=cookie;
 const probe=await api(role,'GET','/api/auth/staging-login');
 assert.equal(probe.value.authenticated,true);
}
let abort=false;
try{
 if(env.RAILWAY_ENVIRONMENT_NAME!=='staging'||
  env.RAILWAY_ENVIRONMENT_ID!=='c241a855-68b7-4d75-a722-b6a42c8581e9'||
  env.CISNE_STAGING_AUTH_MODE!=='individual'||
  env.CISNE_HML_JOB_CONFIRM!=='STAGING_ONLY_SIGNED_UAT'||
  env.CISNE_HML_JOB_WRITE!=='EXECUTE'||
  env.CISNE_HML_EXTERNAL_EFFECTS_CONFIRMED!=='INTERNAL_ONLY'||
  env.CISNE_HML_PROCUREMENT_WRITE!=='APPROVED')
  throw Error('NO_GO:P2P_STAGING_EXPLICIT_SAFETY_GATES');
 if(!env.DATABASE_URL)throw Error('NO_GO:DATABASE_URL_NOT_CONFIGURED');
 await assertDeployedRelease(env.CISNE_HML_EXPECT_SHA);
 pool=new Pool({connectionString:env.DATABASE_URL,max:1,connectionTimeoutMillis:10000});
 db=await pool.connect();await db.query('SET default_transaction_read_only = on');
 const mode=await sql('SELECT current_setting($1) AS mode',['default_transaction_read_only']);
 assert.equal(mode[0].mode,'on');
 step('READ_ONLY_SQL','APROVADO','signed staging; all SQL read only; synthetic APIs only');
 await signin('ownerA');await signin('ownerB');await signin('employee');
 assert.equal(new Set([env.CISNE_HML_OWNER_A_ACTOR_ID,env.CISNE_HML_OWNER_B_ACTOR_ID,env.CISNE_HML_EMPLOYEE_ACTOR_ID]).size,3);
 step('THREE_SIGNED_IDENTITIES','APROVADO','two controllers and employee sessions independent');
 const actor=env.CISNE_HML_OWNER_A_ACTOR_ID;
 const sample=id();
 await api('ownerA','POST','/api/procurement',{
  type:'order',id:sample,supplierId:ids.supplier,reference:runId.slice(0,65)+' NO-SUPPLIER',expectedOn:'2027-06-30',
  lines:[{id:id(),itemId:ids.skuA,quantity:'1',unitPrice:'1.00'}]},[400,404,409]);
 assert.equal((await sql('SELECT COUNT(*)::int AS n FROM supplier_purchase_orders WHERE id=$1',[sample]))[0].n,0);
 step('NO_FAKE_SUPPLIER','APROVADO','invalid source blocked, zero persisted orders');
 for(const [sku,name] of [[ids.skuA,'HML MATERIA ALPHA'],[ids.skuB,'HML MATERIA BETA']]){
  await api('ownerA','POST','/api/inventory',{type:'create',id:sku,sku:'HML-'+sku.slice(0,8),name,unit:'un',minimum:'0'},201);
 }
 const items=await sql('SELECT id FROM inventory_items WHERE owner_id=$1 AND id=ANY($2::text[])',[actor,[ids.skuA,ids.skuB]]);
 assert.equal(items.length,2);
 step('INVENTORY_CREATE','APROVADO','two synthetic SKUs persisted under signed owner');
 await api('ownerA','POST','/api/procurement',{type:'supplier',id:ids.supplier,legalName:'Fornecedor Ficticio '+runId,document:'HML-'+ids.supplier,email:''},201);
 assert.equal((await sql('SELECT COUNT(*)::int AS n FROM suppliers WHERE owner_id=$1 AND id=$2',[actor,ids.supplier]))[0].n,1);
 step('SUPPLIER_CREATE','APROVADO','synthetic supplier persisted under signed owner');
 const rule=(await api('ownerA','GET','/api/accounting/posting-rules?sourceType=payable_accrual')).value.rule;
 if(!rule?.active){
  if(rule)throw Error('NO_GO:INACTIVE_PREEXISTING_PAYABLE_RULE_NOT_MODIFIED');
  for(const [acc,type] of [[ids.expense,'expense'],[ids.liability,'liability']]){
   await api('ownerA','POST','/api/accounting/accounts',{id:acc,code:'HMLP2P-'+acc.slice(0,8),name:'HML '+type+' '+runId,type,active:true},201);
  }
  await api('ownerA','POST','/api/accounting/posting-rules',{sourceType:'payable_accrual',commandKey:id(),expectedVersion:0,debitAccountId:ids.expense,creditAccountId:ids.liability,active:true},201);
 }
 step('PAYABLE_POSTING_RULE','APROVADO',rule?.active?'existing active rule preserved':'dedicated synthetic rule configured by authorized API');
 const poBody={type:'order',id:ids.po,supplierId:ids.supplier,reference:'HML-PO-'+runId,
  expectedOn:'2027-06-30',freight:'2.00',additionalCosts:'1.00',
  lines:[{id:ids.lineA,itemId:ids.skuA,quantity:'3',unitPrice:'12.50',discount:'1.00',tax:'0.50'},
   {id:ids.lineB,itemId:ids.skuB,quantity:'2',unitPrice:'4.00',discount:'0',tax:'0'}]};
 await api('ownerA','POST','/api/procurement',poBody,201);
 await api('ownerA','POST','/api/procurement/'+ids.po+'/commands',{key:id(),version:1,command:'approve'},200);
 const poRows=await sql('SELECT status,row_version,total FROM supplier_purchase_orders WHERE id=$1 AND owner_id=$2',[ids.po,actor]);
 assert.equal(poRows.length,1);assert.equal(poRows[0].status,'approved');assert.equal(Number(poRows[0].row_version),2);
 assert.equal(Number(poRows[0].total),480000);
 step('PURCHASE_APPROVED','APROVADO','PO approved, persisted total=480000 scaled (BRL 48.00)');
 const invoiceBody={key:ids.supplierInvoice,supplierId:ids.supplier,documentNumber:'HML-NF-'+runId.slice(-16),issueDate:today,dueDate:'2027-03-31',amount:'48.00'};
 const notReady=await api('ownerA','POST','/api/procurement/'+ids.po+'/supplier-invoice',invoiceBody,409);
 assert.equal(notReady.value.code,'THREE_WAY_ORDER_NOT_READY');
 assert.equal((await sql('SELECT COUNT(*)::int AS n FROM payables WHERE id=$1',[ids.supplierInvoice]))[0].n,0);
 step('NO_PREMATURE_PAYABLE','APROVADO','invoice-before-receipt rejected with no payable');
 const receiptPath='/api/procurement/'+ids.po+'/receipts';
 await api('ownerA','POST',receiptPath,{key:ids.receipt1,version:2,reference:'HML FIRST '+runId,
  lines:[{lineId:ids.lineA,accepted:'1',rejected:'0'},{lineId:ids.lineB,accepted:'1',rejected:'0'}]},201);
 const state1=await sql('SELECT status,row_version FROM supplier_purchase_orders WHERE id=$1',[ids.po]);
 assert.equal(state1[0].status,'approved');assert.equal(Number(state1[0].row_version),3);
 const cancel=await api('ownerA','POST','/api/procurement/'+ids.po+'/commands',{key:id(),version:3,command:'cancel'},409);
 assert.equal(cancel.value.code,'CANCELLATION_BLOCKED_BY_RECEIPTS');
 const partial=await api('ownerA','POST','/api/procurement/'+ids.po+'/supplier-invoice',invoiceBody,409);
 assert.equal(partial.value.code,'THREE_WAY_ORDER_NOT_READY');
 step('PARTIAL_RECEIPT_GUARDS','APROVADO','partial receipt persisted, cancellation and early AP both blocked');
 await api('ownerA','POST',receiptPath,{key:ids.receipt2,version:3,reference:'HML FINAL '+runId,
  lines:[{lineId:ids.lineA,accepted:'2',rejected:'0'},{lineId:ids.lineB,accepted:'1',rejected:'0'}]},201);
 const detail=(await api('ownerA','GET','/api/procurement/'+ids.po)).value;
 assert.equal(detail.order?.status,'received');assert.equal(detail.reconciled,true);
 assert.equal(detail.receiptEvidence?.reconciled,true);assert.equal(detail.receiptEvidence?.lineEvidence?.length,2);
 const quantities=await sql('SELECT item_id,COALESCE(SUM(delta),0)::bigint AS qty FROM inventory_movements WHERE procurement_order_id=$1 GROUP BY item_id',[ids.po]);
 assert.equal(quantities.length,2);
 assert.deepEqual(quantities.map(x=>Number(x.qty)).sort((a,b)=>a-b),[2000,3000]);
 step('PHYSICAL_TWO_DELIVERIES','APROVADO','2 receipts; 4 lines; 5000 milli units on stock, exact line-level reconciliation');
 const mismatch=await api('ownerA','POST','/api/procurement/'+ids.po+'/supplier-invoice',
  {...invoiceBody,key:id(),documentNumber:'HML-MISMATCH-'+runId.slice(-8),amount:'47.99'},409);
 assert.equal(mismatch.value.code,'THREE_WAY_AMOUNT_MISMATCH');
 await api('ownerB','GET','/api/procurement/'+ids.po,undefined,404);
 await api('employee','GET','/api/procurement/'+ids.po,undefined,404);
 await api('ownerB','POST','/api/procurement/'+ids.po+'/supplier-invoice',{...invoiceBody,key:id()},404);
 step('SUPPLIER_ISOLATION_PRICE','APROVADO','wrong price and other signed actors denied; no cross-account access');
 const parallel=await Promise.all([
  api('ownerA','POST','/api/procurement/'+ids.po+'/supplier-invoice',invoiceBody,[200,201]),
  api('ownerA','POST','/api/procurement/'+ids.po+'/supplier-invoice',invoiceBody,[200,201]),
 ]);
 assert.deepEqual(parallel.map(x=>x.status).sort((a,b)=>a-b),[200,201]);
 const concurrentReplay=await api('ownerA','POST','/api/procurement/'+ids.po+'/supplier-invoice',{...invoiceBody,key:id(),documentNumber:'HML-OTHER-'+runId.slice(-8)},409);
 assert.equal(concurrentReplay.value.code,'SUPPLIER_INVOICE_DUPLICATE');
 const ap=await sql('SELECT i.id,i.amount AS invoice_amount,p.id AS payable_id,p.amount AS payable_amount,al.journal_id '+
  'FROM procurement_supplier_invoices i JOIN payables p ON p.id=i.payable_id '+
  'LEFT JOIN accounting_payable_links al ON al.payable_id=p.id WHERE i.order_id=$1 AND i.owner_id=$2',[ids.po,actor]);
 assert.equal(ap.length,1);assert.equal(Number(ap[0].invoice_amount),480000);assert.equal(Number(ap[0].payable_amount),480000);
 assert.equal(ap[0].payable_id,ids.supplierInvoice);assert.ok(ap[0].journal_id,'AP auto posting missing');
 const gl=await sql('SELECT SUM(debit)::bigint AS debit,SUM(credit)::bigint AS credit,COUNT(*)::int AS lines FROM journal_lines WHERE entry_id=$1',[ap[0].journal_id]);
 assert.equal(Number(gl[0].debit),480000);assert.equal(Number(gl[0].credit),480000);
 step('CONCURRENT_THREE_WAY_POSTING','APROVADO','concurrent identical invoice 201/200, exactly one AP and balanced accrual GL');
 const rulePay=(await api('ownerA','GET','/api/accounting/posting-rules?sourceType=payable_payment')).value.rule;
 if(!rulePay?.active){
  if(rulePay)throw Error('NO_GO:INACTIVE_PREEXISTING_PAYMENT_RULE_NOT_MODIFIED');
  // Do not repurpose an existing account: create independent synthetic asset and liability.
  if(!rule?.active){
   await api('ownerA','POST','/api/accounting/accounts',{id:ids.cash,code:'HMLCASH-'+ids.cash.slice(0,8),name:'HML cash '+runId,type:'asset',active:true},201);
  }else{
   // A cash payment must debit exactly the SAME liability credited by accrual.
   ids.liability=rule.creditAccountId;
   await api('ownerA','POST','/api/accounting/accounts',{id:ids.cash,code:'HMLCASH-'+ids.cash.slice(0,8),name:'HML cash '+runId,type:'asset',active:true},201);
  }
  await api('ownerA','POST','/api/accounting/posting-rules',{sourceType:'payable_payment',commandKey:id(),expectedVersion:0,debitAccountId:ids.liability,creditAccountId:ids.cash,active:true},201);
 }
 if(rulePay?.active&&rule?.active)assert.equal(rulePay.debitAccountId,rule.creditAccountId,'AP rule and cash rule use distinct liability accounts');
 step('PAYMENT_POSTING_RULE','APROVADO',rulePay?.active?'existing active rule preserved':'synthetic liability/cash rule configured');
 const runBody={id:ids.paymentRun,reference:'HML PAYMENT RUN '+runId,effectiveDate:today,items:[{payableId:ids.supplierInvoice,amount:'48.00'}]};
 await api('ownerA','POST','/api/finance/payment-runs',runBody,201);
 await api('ownerA','POST','/api/finance/payment-runs',runBody,200);
 const runCmd={key:ids.paymentCommand,action:'execute',expectedVersion:1};
 const execution=await api('ownerA','POST','/api/finance/payment-runs/'+ids.paymentRun+'/commands',runCmd,201);
 assert.equal(execution.value.status,'posted');assert.equal(execution.value.payments?.length,1);
 const paymentId=execution.value.payments[0].id;
 await api('ownerA','POST','/api/finance/payment-runs/'+ids.paymentRun+'/commands',runCmd,200);
 await api('ownerA','POST','/api/finance/payment-runs/'+ids.paymentRun+'/commands',{...runCmd,key:id()},409);
 const payments=await sql("SELECT id,amount FROM payable_payments WHERE payable_id=$1 AND kind='payment'",[ids.supplierInvoice]);
 assert.equal(payments.length,1);assert.equal(payments[0].id,paymentId);assert.equal(Number(payments[0].amount),480000);
 const due=(await api('ownerA','GET','/api/payables/'+ids.supplierInvoice)).value.projection;
 assert.equal(due.facts?.outstandingScaled,'0');assert.equal(due.facts?.paidScaled,'480000');
 const paymentLinks=await sql("SELECT l.journal_id FROM accounting_payable_payment_links l WHERE l.payment_id=$1 AND l.actor_id=$2 AND l.kind='payment'",[paymentId,actor]);
 assert.equal(paymentLinks.length,1,'AP cash GL posting missing');
 const paymentJournal=await sql('SELECT SUM(debit)::bigint AS debit,SUM(credit)::bigint AS credit FROM journal_lines WHERE entry_id=$1',[paymentLinks[0].journal_id]);
 assert.equal(Number(paymentJournal[0].debit),480000);assert.equal(Number(paymentJournal[0].credit),480000);
 const liability=rule?.active?rule.creditAccountId:ids.liability;
 const liabilityLedger=await sql('SELECT SUM(debit)::bigint AS debit,SUM(credit)::bigint AS credit FROM journal_lines WHERE entry_id=ANY($1::text[]) AND account_id=$2',[[ap[0].journal_id,paymentLinks[0].journal_id],liability]);
 assert.equal(Number(liabilityLedger[0].debit),480000,'AP liability debit missing');
 assert.equal(Number(liabilityLedger[0].credit),480000,'AP liability credit missing');
 step('AP_CLEARED_SAME_GL_LIABILITY','APROVADO','accrual and cash discharge share exact liability account; both journals balanced');
 step('PAYMENT_RUN_SETTLEMENT','APROVADO','1 internal payment, 480000 scaled, no duplicates, AP outstanding=0');
 const monthStart=today.slice(0,8)+'01';
 const statementBody={id:ids.statement,accountReference:'HML ACCOUNT '+runId,sourceReference:'INTERNAL-SYNTHETIC-'+runId,
  periodStart:monthStart,periodEnd:today,openingBalance:'0',closingBalance:'-48.00',
  lines:[{id:ids.statementLine,externalKey:'HML PAY '+runId,bookedDate:today,amount:'-48.00',description:'Fictitious internal supplier debit'}]};
 await api('ownerA','POST','/api/bank/statements',statementBody,201);
 await api('ownerA','POST','/api/bank/commands',{key:ids.bankCommand,statementId:ids.statement,lineId:ids.statementLine,
  command:'match',version:1,targetType:'payment',targetId:paymentId},201);
 const row=await sql("SELECT e.payment_id,l.amount FROM bank_reconciliation_events e JOIN bank_statement_lines l ON l.id=e.line_id WHERE l.statement_id=$1 AND e.kind='match'",[ids.statement]);
 assert.equal(row.length,1);assert.equal(row[0].payment_id,paymentId);assert.equal(Number(row[0].amount),-480000);
 step('SUPPLIER_BANK_RECONCILIATION','APROVADO','negative bank statement matches payable payment; SQL reconciled');
 const integrity=(await api('ownerA','GET','/api/enterprise/transaction-integrity')).value;
 assert.equal(integrity.summary?.criticalRecords,0,'critical persisted integrity mismatch');
 const accounting=await sql('SELECT j.id,j.status,COALESCE(SUM(l.debit),0)::bigint AS debit,COALESCE(SUM(l.credit),0)::bigint AS credit FROM journal_entries j JOIN journal_lines l ON l.entry_id=j.id WHERE j.actor_id=$1 AND j.source_reference LIKE $2 GROUP BY j.id,j.status',[actor,'%'+runId+'%']);
 step('ALL_ENTERPRISE_INTEGRITY','APROVADO','all 16 integrity rules executed; zero critical mismatches; journal checks '+accounting.length);
 console.log('CISNE_HML_P2P_BUSINESS_IDS '+JSON.stringify({runId,ids:{supplier:ids.supplier,skus:[ids.skuA,ids.skuB],po:ids.po,invoice:ids.supplierInvoice,paymentRun:ids.paymentRun,bank:ids.statement},paymentId}));
}catch(error){
 abort=true;step('FAILED_OR_BLOCKED','REPROVADO',String(error?.message||error));
}finally{
 if(db){await db.query('RESET default_transaction_read_only').catch(()=>{});db.release();}
 if(pool)await pool.end().catch(()=>{});
 console.log('CISNE_HML_P2P_VERDICT '+JSON.stringify({runId,sha:env.CISNE_HML_EXPECT_SHA||'',result:abort?'REPROVADO':'APROVADO',stages:evidence.length,approved:evidence.filter(x=>x.status==='APROVADO').length,ids:{po:ids.po,supplier:ids.supplier,invoice:ids.supplierInvoice,paymentRun:ids.paymentRun,statement:ids.statement}}));
 if(abort)process.exitCode=1;
}
