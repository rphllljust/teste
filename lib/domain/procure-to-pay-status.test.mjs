import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyProcureToPay,buildProcureToPayTotals} from './procure-to-pay-status.mjs';
test('procure-to-pay maintains exact scaled monetary facts and reversals',()=>{
 const totals=buildProcureToPayTotals({orderAmount:'900719925474099301',
 invoiceAmount:'900719925474099301',payableAmount:'900719925474099301',
 payments:[{kind:'payment',amountScaled:'900719925474099300'},{kind:'reversal',amountScaled:'200'}],
 allocated:'5000000000000'});
 assert.equal(totals.outstandingScaled,'201');
 assert.equal(totals.paidScaled,'900719925474099100');
 assert.equal(totals.unattributedCostScaled,'900714925474099301');
 assert.throws(()=>buildProcureToPayTotals({orderAmount:'1.50',payments:[]}));
});
test('classifies only verified exceptions and never invents GL or bank evidence',()=>{
 const base={lineCount:1,unreceivedCount:0,inventoryMismatchCount:0,orderStatus:'received',
 hasInvoice:true,hasPayable:true,orderAmount:'100',invoiceAmount:'100',payableAmount:'100',
 accrualVerified:true,paymentCount:0,unpostedPaymentCount:0,unmatchedPaymentCount:0,outstandingScaled:'100'};
 assert.deepEqual(classifyProcureToPay(base),[]);
 const alerts=classifyProcureToPay({...base,inventoryMismatchCount:1,accrualVerified:false,
  unpostedPaymentCount:1,unmatchedPaymentCount:1,paymentCount:2,invoiceAmount:'99'});
 assert.deepEqual(alerts.map(x=>x.code),['INVENTORY_EVIDENCE_MISMATCH','THREE_WAY_ORDER_AMOUNT_MISMATCH','THREE_WAY_VALUE_MISMATCH',
  'AP_ACCRUAL_UNVERIFIED','AP_PAYMENT_POSTING_UNVERIFIED','BANK_RECONCILIATION_PENDING']);
 assert.ok(classifyProcureToPay({...base,hasInvoice:false,hasPayable:false})
  .some(x=>x.code==='SUPPLIER_DOCUMENT_PENDING'));
 assert.ok(classifyProcureToPay({...base,orderAmount:'101'}).some(x=>x.code==='THREE_WAY_ORDER_AMOUNT_MISMATCH'));
 assert.throws(()=>classifyProcureToPay({...base,lineCount:-1}));
});

test('P2P checks scaled amounts rather than string formatting and rejects fake money events',()=>{
 const base={lineCount:1,unreceivedCount:0,inventoryMismatchCount:0,orderStatus:'received',
  hasInvoice:true,hasPayable:true,orderAmount:'00100',invoiceAmount:'100',
  payableAmount:'000100',accrualVerified:true,paymentCount:0,
  unpostedPaymentCount:0,unmatchedPaymentCount:0,outstandingScaled:'100'};
 const alerts=classifyProcureToPay(base);
 assert.ok(!alerts.some(x=>x.code==='THREE_WAY_ORDER_AMOUNT_MISMATCH'||x.code==='THREE_WAY_VALUE_MISMATCH'));
 const props={orderAmount:'100',invoiceAmount:'100',payableAmount:'100',allocated:'0'};
 assert.throws(()=>buildProcureToPayTotals({...props,payments:[{kind:'unknown',amountScaled:'10'}]}),/INVALID_PAYMENT_EVENT_KIND/);
 assert.throws(()=>buildProcureToPayTotals({...props,payments:[{kind:'reversal',amountScaled:'0'}]}),/INVALID_PAYMENT_EVENT_AMOUNT/);
 assert.throws(()=>buildProcureToPayTotals({...props,payments:[{kind:'payment',amountScaled:'-1'}]}),/INVALID_PAYMENT_EVENT_AMOUNT/);
});
