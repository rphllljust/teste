import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {POST as receipt} from '../../app/api/finance/receivables/settlements/route';
import {POST as reverseReceipt} from '../../app/api/finance/receivables/settlements/[id]/reverse/route';
import {POST as payment} from '../../app/api/finance/payables/payments/route';
import {POST as reversePayment} from '../../app/api/finance/payables/payments/[id]/reverse/route';
import {POST as transfer} from '../../app/api/finance/transfers/route';
import {POST as reverseTransfer} from '../../app/api/finance/transfers/[id]/reverse/route';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw new Error('FINANCE_CLOSED_REPLAY_NO_GO: disposable PostgreSQL and NODE_ENV=test required');
const parsed=new URL(process.env.DATABASE_URL);
if(!['localhost','127.0.0.1','::1'].includes(parsed.hostname)&&
 process.env.CISNE_ALLOW_NON_LOOPBACK_INTEGRATION!=='true')
 throw new Error('FINANCE_CLOSED_REPLAY_NO_GO: only disposable loopback PostgreSQL');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:3});
const id=()=>randomUUID(),owner=id(),foreign=id();
const ids={order:id(),measurement:id(),invoice:id(),receivable:id(),payable:id(),
 receipt:id(),receiptReversal:id(),payment:id(),paymentReversal:id(),
 transfer:id(),transferReversal:id(),period:id()};
const effectiveDate='2028-02-15';
const make=(actor:string,path:string,body:unknown)=>setTestIdentity(new Request('http://localhost'+path,{
 method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),
}),actor);
const forReceipt=(actor:string,body:unknown)=>receipt(make(actor,'/api/finance/receivables/settlements',body));
const forReceiptReverse=(actor:string,body:unknown)=>reverseReceipt(
 make(actor,'/api/finance/receivables/settlements/'+ids.receipt+'/reverse',body),
 {params:Promise.resolve({id:ids.receipt})});
const forPayment=(actor:string,body:unknown)=>payment(make(actor,'/api/finance/payables/payments',body));
const forPaymentReverse=(actor:string,body:unknown)=>reversePayment(
 make(actor,'/api/finance/payables/payments/'+ids.payment+'/reverse',body),
 {params:Promise.resolve({id:ids.payment})});
const forTransfer=(actor:string,body:unknown)=>transfer(make(actor,'/api/finance/transfers',body));
const forTransferReverse=(actor:string,body:unknown)=>reverseTransfer(
 make(actor,'/api/finance/transfers/'+ids.transfer+'/reverse',body),
 {params:Promise.resolve({id:ids.transfer})});
after(async()=>{await closeDatabase();await pool.end();});

test('after financial closure exact receipt/payment/transfer + reversals replay without writes; new commands fail',async()=>{
 const now=effectiveDate+'T11:00:00Z';
 // Deliberately isolated owner, no posting rule. Financial close is inserted
 // directly ONLY in disposable CI PostgreSQL to simulate a pre-existing close;
 // it is not a claim that a dirty period could pass the business close gate.
 await pool.query("INSERT INTO service_orders(id,owner_id,title,client,category,description,created_at) VALUES($1,$2,'Replay OS','CI','Serviços','CI',$3)",
  [ids.order,owner,now]);
 await pool.query("INSERT INTO measurements(id,order_id,description,amount,status,created_at) VALUES($1,$2,'Replay measurement',500000,'approved',$3)",
  [ids.measurement,ids.order,now]);
 await pool.query('INSERT INTO invoices(id,measurement_id,order_id,amount,due_date,created_at) VALUES($1,$2,$3,500000,$4,$5)',
  [ids.invoice,ids.measurement,ids.order,'2028-03-01',now]);
 await pool.query('INSERT INTO receivables(id,invoice_id,amount,due_date,created_at) VALUES($1,$2,500000,$3,$4)',
  [ids.receivable,ids.invoice,'2028-03-01',now]);
 await pool.query("INSERT INTO payables(id,supplier,source_reference,description,amount,due_date,created_at,actor_id,request_hash,correlation_id) VALUES($1,'CI Supplier','CI','CI',500000,$2,$3,$4,'ci','ci')",
  [ids.payable,'2028-03-01',now,owner]);
 const receiptData={receivableId:ids.receivable,amount:'50000',effectiveDate,reference:'CI receipt',commandKey:ids.receipt};
 const receiptReversalData={commandKey:ids.receiptReversal,effectiveDate,reference:'CI receipt reversal'};
 const paymentData={payableId:ids.payable,amount:'50000',effectiveDate,reference:'CI payment',commandKey:ids.payment};
 const paymentReversalData={commandKey:ids.paymentReversal,effectiveDate,reference:'CI payment reversal'};
 const transferData={id:ids.transfer,fromAccountReference:'CI FROM',toAccountReference:'CI TO',amount:'2.50',effectiveDate,reference:'CI transfer'};
 const transferReversalData={commandKey:ids.transferReversal,effectiveDate,reference:'CI transfer reversal'};
 const requests=[
  ()=>forReceipt(owner,receiptData),()=>forReceiptReverse(owner,receiptReversalData),
  ()=>forPayment(owner,paymentData),()=>forPaymentReverse(owner,paymentReversalData),
  ()=>forTransfer(owner,transferData),()=>forTransferReverse(owner,transferReversalData),
 ];
 for(const run of requests){const response=await run();assert.equal(response.status,201,JSON.stringify(await response.clone().json()));}
 const count=async(table:string)=>Number((await pool.query(
  'SELECT COUNT(*)::int AS n FROM '+table+' WHERE actor_id=$1',[owner])).rows[0].n);
 const before={settlements:await count('receivable_settlements'),payments:await count('payable_payments'),
  transfers:await count('cash_transfers'),audits:await count('finance_audit_events')};
 assert.deepEqual([before.settlements,before.payments,before.transfers],[2,2,1]);
 // The transaction-scope advisory lock used by the production close is the
 // synchronization contract. Fixture writes happen only between API calls.
 await pool.query("INSERT INTO finance_period_closes(id,period_start,period_end,status,actor_id,request_hash,correlation_id,closed_at) VALUES($1,'2028-02-01','2028-02-29','closed',$2,'ci-closed-replay','ci',$3)",[ids.period,owner,now]);
 for(const run of requests){const response=await run();assert.equal(response.status,200,JSON.stringify(await response.clone().json()));}
 const changedKey=await forReceipt(owner,{...receiptData,amount:'50001'});
 assert.equal(changedKey.status,409);
 assert.equal((await changedKey.json() as {code:string}).code,'IDEMPOTENCY_CONFLICT');
 const newReceipt=await forReceipt(owner,{...receiptData,commandKey:id()});
 assert.equal(newReceipt.status,409);
 assert.equal((await newReceipt.json() as {code:string}).code,'FINANCE_PERIOD_CLOSED');
 const newTransfer=await forTransfer(owner,{...transferData,id:id()});
 assert.equal(newTransfer.status,409);
 assert.equal((await newTransfer.json() as {code:string}).code,'FINANCE_PERIOD_CLOSED');
 const crossActor=await forReceipt(foreign,receiptData);
 assert.equal(crossActor.status,409,'cross-owner replay key must never disclose original receipt');
 assert.equal((await crossActor.json() as {code:string}).code,'IDEMPOTENCY_CONFLICT');
 const afterCounts={settlements:await count('receivable_settlements'),payments:await count('payable_payments'),
  transfers:await count('cash_transfers'),audits:await count('finance_audit_events')};
 assert.deepEqual(afterCounts,before,'no new payment/settlement/transfer/audit rows after closure');
 const transfers=await pool.query('SELECT status,reversal_id FROM cash_transfers WHERE id=$1',[ids.transfer]);
 assert.deepEqual(transfers.rows,[{status:'reversed',reversal_id:ids.transferReversal}]);
});
