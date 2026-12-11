#!/usr/bin/env node
/**
 * CISNE Tier 1 — independent post-run signed P2P verification.
 * Read-only PostgreSQL, HTTP GET only (except login), preexisting synthetic run.
 * No direct inserts, updates, deletes, external bank transfers or fiscal integration.
 */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';

const env=process.env;
const origin='https://cisne-web-staging-staging.up.railway.app';
const runId='CISNE-HML-P2P-POST-'+randomUUID().slice(0,8);
const expectedSource='CISNE-HML-P2P-20261204-06c545fe';
const ids={
 po:env.CISNE_HML_P2P_PROOF_PO,
 supplierInvoice:env.CISNE_HML_P2P_PROOF_INVOICE,
 payment:env.CISNE_HML_P2P_PROOF_PAYMENT,
 bank:env.CISNE_HML_P2P_PROOF_BANK,
};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cookies={};
const actors={
 ownerA:{handle:env.CISNE_HML_OWNER_A_LOGIN,pass:env.CISNE_HML_OWNER_A_PASSPHRASE,id:env.CISNE_HML_OWNER_A_ACTOR_ID},
 ownerB:{handle:env.CISNE_HML_OWNER_B_LOGIN,pass:env.CISNE_HML_OWNER_B_PASSPHRASE,id:env.CISNE_HML_OWNER_B_ACTOR_ID},
 employee:{handle:env.CISNE_HML_EMPLOYEE_LOGIN,pass:env.CISNE_HML_EMPLOYEE_PASSPHRASE,id:env.CISNE_HML_EMPLOYEE_ACTOR_ID},
};
let db,pool,failed=false;
let checks=0;
function step(name,info){
 checks++;
 console.log('CISNE_HML_P2P_POST_STEP '+JSON.stringify({runId,sourceRun:expectedSource,name,status:'APROVADO',info}));
}
const query=async(text,params=[])=>(await db.query(text,params)).rows;
async function call(role,path,expected=200){
 const res=await fetch(origin+path,{method:'GET',redirect:'manual',signal:AbortSignal.timeout(20000),
  headers:{Origin:origin,Accept:'application/json',Cookie:cookies[role]||''}});
 const data=await res.json().catch(()=>({}));
 assert.equal(res.status,expected,'GET '+path.replaceAll(/[0-9a-f]{8}-[0-9a-f-]{27,}/ig,':id')+' HTTP '+res.status);
 return data;
}
async function signin(role){
 const a=actors[role];
 assert.ok(a.handle&&a.pass&&a.id,'missing protected identity '+role);
 const res=await fetch(origin+'/api/auth/staging-login',{method:'POST',redirect:'manual',
  headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({login:a.handle,passphrase:a.pass}),signal:AbortSignal.timeout(20000)});
 assert.equal(res.status,200,'staging login '+role);
 const cookie=(res.headers.get('set-cookie')||'').split(';')[0];
 assert.match(cookie,/^__Host-cisne_staging=[A-Za-z0-9_.-]+$/);
 cookies[role]=cookie;
 const me=await call(role,'/api/auth/staging-login');
 assert.equal(me.authenticated,true);
}
try{
 if(env.RAILWAY_ENVIRONMENT_NAME!=='staging'||env.RAILWAY_ENVIRONMENT_ID!=='c241a855-68b7-4d75-a722-b6a42c8581e9'||
    env.CISNE_STAGING_AUTH_MODE!=='individual'||env.CISNE_HML_JOB_CONFIRM!=='STAGING_ONLY_SIGNED_UAT'||
    env.CISNE_HML_JOB_WRITE!=='VERIFY_ONLY'||env.CISNE_HML_PROCUREMENT_WRITE!=='DISABLED')
  throw Error('NO_GO:STAGING_VERIFY_ONLY_GUARD');
 if(env.CISNE_HML_EXPECT_SHA!=='3b599cbd9369a3e2c6886597d64863007b5025c0'||env.CISNE_HML_P2P_PROOF_SOURCE!==expectedSource)
  throw Error('NO_GO:UNTRUSTED_STAGING_SHA_OR_P2P_MARKER');
 if(!Object.values(ids).every(v=>uuid.test(v||'')))throw Error('NO_GO:INVALID_REFERENCE_IDS');
 pool=new Pool({connectionString:env.DATABASE_URL,max:1,connectionTimeoutMillis:10000});
 db=await pool.connect();
 await db.query('SET default_transaction_read_only = on');
 const mode=await query('SELECT current_setting($1) AS v',['default_transaction_read_only']);
 assert.equal(mode[0].v,'on');
 step('POSTGRES_READ_ONLY','SQL session on staging enforces read-only');
 for(const role of Object.keys(actors))await signin(role);
 step('THREE_SIGNED_IDENTITIES','all independent sessions signed; no opaque impersonation');
 const po=await query('SELECT id,owner_id,supplier_id,status,total,row_version FROM supplier_purchase_orders WHERE id=$1',[ids.po]);
 assert.equal(po.length,1);
 assert.equal(po[0].owner_id,actors.ownerA.id);assert.equal(po[0].status,'received');
 assert.equal(Number(po[0].total),480000);
 const supplier=await query('SELECT id,legal_name FROM suppliers WHERE id=$1 AND owner_id=$2',[po[0].supplier_id,actors.ownerA.id]);
 assert.equal(supplier.length,1);assert.ok(supplier[0].legal_name.includes(expectedSource));
 const purchase=await call('ownerA','/api/procurement/'+ids.po);
 assert.equal(purchase.order?.status,'received');
 assert.equal(purchase.reconciled,true);
 assert.equal(purchase.receiptEvidence?.reconciled,true);
 step('PURCHASE_SOURCE','R$48 purchase approved & received, native supplier, API and SQL checked');
 const lines=await query(
  'SELECT l.id,l.quantity::bigint AS ordered,COALESCE(SUM(rl.accepted_quantity),0)::bigint AS accepted, '+
  'COALESCE(SUM(rl.rejected_quantity),0)::bigint AS rejected FROM supplier_purchase_order_lines l '+
  'LEFT JOIN procurement_receipt_lines rl ON rl.order_line_id=l.id WHERE l.order_id=$1 GROUP BY l.id,l.quantity',[ids.po]);
 assert.equal(lines.length,2);
 for(const l of lines){assert.equal(String(l.ordered),String(l.accepted));assert.equal(Number(l.rejected),0);}
 const receipt=await query('SELECT id FROM procurement_receipts WHERE order_id=$1',[ids.po]);
 assert.equal(receipt.length,2);
 const physical=await query('SELECT SUM(delta)::bigint AS net,COUNT(*)::int AS movements FROM inventory_movements WHERE procurement_order_id=$1',[ids.po]);
 assert.equal(Number(physical[0].net),5000);assert.equal(physical[0].movements,4);
 step('RECEIPT_STOCK','2 deliveries, 4 native movement links; 5000 milli units, no rejected units');
 const invoices=await query(
  'SELECT i.id,i.amount AS invoice_amount,i.payable_id,p.actor_id,p.amount AS payable_amount,ap.journal_id AS accrual_journal '+
  'FROM procurement_supplier_invoices i JOIN payables p ON p.id=i.payable_id '+
  'JOIN accounting_payable_links ap ON ap.payable_id=p.id AND ap.actor_id=p.actor_id '+
  'WHERE i.order_id=$1',[ids.po]);
 assert.equal(invoices.length,1);const invoice=invoices[0];
 assert.equal(invoice.id,ids.supplierInvoice);assert.equal(invoice.payable_id,ids.supplierInvoice);
 assert.equal(invoice.actor_id,actors.ownerA.id);
 assert.equal(Number(invoice.invoice_amount),480000);assert.equal(Number(invoice.payable_amount),480000);
 const invoiceProjection=await call('ownerA','/api/procurement/'+ids.po+'/supplier-invoice');
 assert.equal(invoiceProjection.invoice?.payableId,ids.supplierInvoice);
 step('THREE_WAY_AP','one document, one payable and one posted accrual linked to the PO');
 const pay=await query("SELECT id,amount,kind FROM payable_payments WHERE payable_id=$1 AND kind='payment'",[ids.supplierInvoice]);
 assert.equal(pay.length,1);assert.equal(pay[0].id,ids.payment);assert.equal(Number(pay[0].amount),480000);
 const payout=(await call('ownerA','/api/payables/'+ids.supplierInvoice)).projection;
 assert.equal(payout.facts?.principalScaled,'480000');
 assert.equal(payout.facts?.paidScaled,'480000');
 assert.equal(payout.facts?.outstandingScaled,'0');
 const cash=await query(
  "SELECT l.journal_id FROM accounting_payable_payment_links l WHERE l.payment_id=$1 AND l.actor_id=$2 AND l.kind='payment'",
  [ids.payment,actors.ownerA.id]);
 assert.equal(cash.length,1);
 step('ONE_SETTLEMENT_ZERO_BALANCE','single R$48 internal settlement, AP remaining 0; API+SQL');
 const jids=[invoice.accrual_journal,cash[0].journal_id];
 assert.notEqual(jids[0],jids[1]);
 const journals=await query(
  'SELECT j.id,j.status,j.actor_id,COUNT(*)::int AS lines,SUM(l.debit)::bigint AS debit,SUM(l.credit)::bigint AS credit '+
  'FROM journal_entries j JOIN journal_lines l ON l.entry_id=j.id WHERE j.id=ANY($1::text[]) GROUP BY j.id,j.status,j.actor_id',[jids]);
 assert.equal(journals.length,2);
 for(const j of journals){assert.equal(j.status,'posted');assert.equal(j.actor_id,actors.ownerA.id);assert.equal(j.lines,2);assert.equal(Number(j.debit),480000);assert.equal(Number(j.credit),480000);}
 const sourceLiability=await query(
  'SELECT l.account_id FROM journal_lines l JOIN chart_accounts c ON c.id=l.account_id WHERE l.entry_id=$1 AND l.credit>0 AND c.type=$2',
  [jids[0],'liability']);
 const paymentLiability=await query(
  'SELECT l.account_id FROM journal_lines l JOIN chart_accounts c ON c.id=l.account_id WHERE l.entry_id=$1 AND l.debit>0 AND c.type=$2',
  [jids[1],'liability']);
 assert.equal(sourceLiability.length,1);assert.equal(paymentLiability.length,1);
 assert.equal(sourceLiability[0].account_id,paymentLiability[0].account_id);
 step('MATCHED_GL_LIABILITY','two balanced posted journals and exact same liability credited then debited');
 const match=await query(
  "SELECT m.payment_id,l.amount FROM bank_reconciliation_events m "+
  "JOIN bank_statement_lines l ON l.id=m.line_id WHERE l.statement_id=$1 AND m.kind='match' AND "+
  "NOT EXISTS(SELECT 1 FROM bank_reconciliation_events u WHERE u.reverses_id=m.id)",[ids.bank]);
 assert.equal(match.length,1);assert.equal(match[0].payment_id,ids.payment);
 assert.equal(Number(match[0].amount),-480000);
 const bank=await call('ownerA','/api/bank/statements/'+ids.bank+'?state=matched');
 assert.equal(bank.summary?.matched,1);
 step('BANK_MATCH','single negative fictitious bank line reconciles to same internal supplier payment');
 await call('ownerB','/api/procurement/'+ids.po,404);
 await call('employee','/api/procurement/'+ids.po,404);
 await call('ownerB','/api/payables/'+ids.supplierInvoice,404);
 await call('employee','/api/payables/'+ids.supplierInvoice,404);
 step('CROSS_ACTOR_DENIAL','signed controllers and employee cannot read another owner ledger');
 const integrity=await call('ownerA','/api/enterprise/transaction-integrity');
 assert.equal(integrity.summary?.criticalRecords,0);
 assert.equal(integrity.summary?.warningRecords,0);
 assert.equal(integrity.findings?.length,16);
 step('INTEGRITY_16','16 rules, zero critical and warnings, after new purchase and settlement');
 console.log('CISNE_HML_P2P_POST_VERDICT '+JSON.stringify({runId,sourceRun:expectedSource,sha:env.CISNE_HML_EXPECT_SHA,status:'APROVADO',checks,orderId:ids.po,invoiceId:ids.supplierInvoice,paymentId:ids.payment,bankId:ids.bank}));
}catch(error){
 failed=true;
 console.error('CISNE_HML_P2P_POST_FAILURE '+JSON.stringify({runId,error:String(error?.message||error).slice(0,250)}));
 console.log('CISNE_HML_P2P_POST_VERDICT '+JSON.stringify({runId,sourceRun:expectedSource,sha:env.CISNE_HML_EXPECT_SHA||null,status:'REPROVADO',checks}));
}finally{
 if(db){await db.query('RESET default_transaction_read_only').catch(()=>{});db.release();}
 if(pool)await pool.end().catch(()=>{});
 if(failed)process.exitCode=1;
}
