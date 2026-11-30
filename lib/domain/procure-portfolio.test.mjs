import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyProcurePortfolio,sumScaled} from './procure-portfolio.mjs';

const record=(rest={})=>({
 status:'received',lineCount:1,orderedQuantity:'10000',acceptedQuantity:'10000',
 orderAmount:'100000',invoiceAmount:'100000',
 payableAmount:'100000',paidAmount:'0',attributedAmount:'0',
 hasInvoice:true,hasPayable:true,accrualVerified:false,unmatchedPayments:0,...rest
});
test('P2P documentary status never equates an open payable to a settled bank balance',()=>{
 const x=classifyProcurePortfolio(record());
 assert.equal(x.phase,'accounting');
 assert.equal(x.outstandingScaled,'100000');
 assert.ok(x.flags.includes('ACCOUNTING_UNVERIFIED'));
 assert.equal(x.orderScaled,'100000');
 assert.equal(x.receiptRatio,'10000');
});
test('receipt and supplier document gates are independent of accounting',()=>{
 assert.equal(classifyProcurePortfolio(record({acceptedQuantity:'5000'})).phase,'receiving');
 assert.equal(classifyProcurePortfolio(record({hasInvoice:false,hasPayable:false})).phase,'document');
 assert.equal(classifyProcurePortfolio(record({hasInvoice:true,hasPayable:false})).phase,'exception');
 assert.ok(classifyProcurePortfolio(record({invoiceAmount:'95000'})).flags.includes('DOCUMENT_AP_AMOUNT_MISMATCH'));
 const poDisagreement=classifyProcurePortfolio(record({orderAmount:'123456789012345678901234',accrualVerified:true,paidAmount:'100000'}));
 assert.equal(poDisagreement.orderScaled,'123456789012345678901234');
 assert.equal(poDisagreement.phase,'document');
 assert.ok(poDisagreement.flags.includes('SUPPLIER_DOCUMENT_BALANCE_PENDING'));
 assert.ok(!poDisagreement.flags.includes('DOCUMENT_AP_AMOUNT_MISMATCH'));
});
test('payment reversals and bank matches never manufacture an unsupported verified state',()=>{
 const settled=record({paidAmount:'100000',accrualVerified:true,unmatchedPayments:1});
 assert.equal(classifyProcurePortfolio(settled).phase,'bank');
 assert.equal(classifyProcurePortfolio({...settled,unmatchedPayments:0}).phase,'verified');
 const overpaid=classifyProcurePortfolio({...settled,paidAmount:'120000',unmatchedPayments:0});
 assert.ok(overpaid.flags.includes('PAYABLE_OVERSETTLED'));
 assert.equal(overpaid.phase,'exception');
 assert.equal(overpaid.outstandingScaled,'-20000');
});
test('cancelled and draft orders do not invent a posting requirement',()=>{
 for(const status of ['draft','cancelled']){
  const state=classifyProcurePortfolio(record({status,hasInvoice:false,hasPayable:false}));
  assert.equal(state.phase,status);
  assert.deepEqual(state.flags,[]);
 }
});
test('sums use precise signed BigInt for very large values',()=>{
 assert.equal(sumScaled(['999999999999999999999','1','-3']),'999999999999999999997');
 assert.throws(()=>sumScaled(['1.5']),/INVALID_PORTFOLIO_SCALED_VALUE/);
});

test('P2P portfolio rejects net negative disbursement and allocated cost beyond payable',()=>{
 const base=record({paidAmount:'-1',attributedAmount:'100001',accrualVerified:true});
 const invalid=classifyProcurePortfolio(base);
 assert.equal(invalid.phase,'exception');
 assert.ok(invalid.flags.includes('PAYMENTS_NET_NEGATIVE'));
 assert.ok(invalid.flags.includes('COST_ALLOCATION_OUT_OF_BOUNDS'));
 assert.equal(invalid.outstandingScaled,'100001');
 assert.equal(classifyProcurePortfolio(record({attributedAmount:'-1'})).phase,'exception');
});
test('P2P never calls nonpositive invoice/order or corrupt counters verified',()=>{
 const missing=classifyProcurePortfolio(record({orderAmount:'0',payableAmount:'0',invoiceAmount:'0',paidAmount:'0',accrualVerified:true}));
 assert.equal(missing.phase,'exception');
 assert.ok(missing.flags.includes('NONPOSITIVE_DOCUMENT_FACT'));
 const negativeReceipt=classifyProcurePortfolio(record({acceptedQuantity:'-1'}));
 assert.equal(negativeReceipt.phase,'exception');
 assert.throws(()=>classifyProcurePortfolio(record({lineCount:-1})),/INVALID_PORTFOLIO_EVIDENCE_COUNTER/);
 assert.throws(()=>classifyProcurePortfolio(record({unmatchedPayments:-1})),/INVALID_PORTFOLIO_EVIDENCE_COUNTER/);
 assert.throws(()=>classifyProcurePortfolio(record({unmatchedPayments:NaN})),/INVALID_PORTFOLIO_EVIDENCE_COUNTER/);
});

test('multiple valid partial invoices are aggregated; no false mismatch before final document',()=>{
 const partial=classifyProcurePortfolio(record({
  orderAmount:'230000',invoiceAmount:'115000',payableAmount:'115000',
  invoiceCount:1,acceptedQuantity:'1000',orderedQuantity:'2000',accrualVerified:true
 }));
 assert.equal(partial.phase,'receiving');
 assert.equal(partial.flags.includes('THREE_WAY_ORDER_AMOUNT_MISMATCH'),false);
 const fullyReceived=classifyProcurePortfolio(record({
  orderAmount:'230000',invoiceAmount:'115000',payableAmount:'115000',
  acceptedQuantity:'2000',orderedQuantity:'2000',accrualVerified:true
 }));
 assert.equal(fullyReceived.phase,'document');
 assert.ok(fullyReceived.flags.includes('SUPPLIER_DOCUMENT_BALANCE_PENDING'));
 const matched=classifyProcurePortfolio(record({
  orderAmount:'230000',invoiceAmount:'230000',payableAmount:'230000',
  paidAmount:'230000',acceptedQuantity:'2000',orderedQuantity:'2000',
  accrualVerified:true,unmatchedPayments:0,invoiceCount:2,
 }));
 assert.equal(matched.phase,'verified');
 assert.equal(matched.flags.includes('THREE_WAY_ORDER_AMOUNT_MISMATCH'),false);
 const duplicate=classifyProcurePortfolio(record({invoiceAmount:'240000',orderAmount:'230000',payableAmount:'240000',accrualVerified:true}));
 assert.equal(duplicate.phase,'exception');
 assert.ok(duplicate.flags.includes('THREE_WAY_ORDER_AMOUNT_MISMATCH'));
});
