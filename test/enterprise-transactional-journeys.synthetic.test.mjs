import test from 'node:test';
import assert from 'node:assert/strict';

const syntheticJourneys = Object.freeze({
  financeToReceivable: Object.freeze({
    order: Object.freeze({ id: 'SYN-OS-001', status: 'completed', amount: 12500 }),
    measurement: Object.freeze({ id: 'SYN-MED-001', orderId: 'SYN-OS-001', status: 'approved', amount: 12500 }),
    invoice: Object.freeze({ id: 'SYN-INV-001', measurementId: 'SYN-MED-001', orderId: 'SYN-OS-001', amount: 12500, status: 'issued' }),
    receivable: Object.freeze({ id: 'SYN-REC-001', invoiceId: 'SYN-INV-001', amount: 12500, status: 'open' }),
    settlement: Object.freeze({ id: 'SYN-SET-001', receivableId: 'SYN-REC-001', amount: 12500, status: 'settled' }),
  }),
  procurementToCash: Object.freeze({
    requisition: Object.freeze({ id: 'SYN-REQ-001', status: 'approved', amount: 4200 }),
    purchaseOrder: Object.freeze({ id: 'SYN-PO-001', requisitionId: 'SYN-REQ-001', status: 'issued', amount: 4200 }),
    receipt: Object.freeze({ id: 'SYN-GRN-001', purchaseOrderId: 'SYN-PO-001', status: 'registered', amount: 4200 }),
    payable: Object.freeze({ id: 'SYN-PAY-001', purchaseOrderId: 'SYN-PO-001', amount: 4200, status: 'open' }),
    payment: Object.freeze({ id: 'SYN-PMT-001', payableId: 'SYN-PAY-001', amount: 4200, status: 'posted' }),
    cashEvent: Object.freeze({ id: 'SYN-CASH-001', paymentId: 'SYN-PMT-001', amount: 4200, status: 'posted' }),
    reconciliation: Object.freeze({ id: 'SYN-REC-BANK-001', cashEventId: 'SYN-CASH-001', amount: 4200, status: 'matched' }),
  }),
  accounting: Object.freeze({
    journal: Object.freeze({ id: 'SYN-JRN-001', sourceReference: 'SYN-INV-001', debit: 12500, credit: 12500, status: 'posted' }),
    reversal: Object.freeze({ id: 'SYN-REV-001', reversesId: 'SYN-JRN-001', debit: 12500, credit: 12500, status: 'posted' }),
    period: Object.freeze({ id: 'SYN-PER-2026-11', status: 'closed', preflight: 'passed' }),
  }),
});

function validateSyntheticJourneys(j) {
  const f=j.financeToReceivable, p=j.procurementToCash, a=j.accounting, failures=[];
  const same=(...values)=>values.every(v=>v===values[0]);
  if(f.measurement.orderId!==f.order.id) failures.push('measurement lineage');
  if(f.invoice.measurementId!==f.measurement.id || f.invoice.orderId!==f.order.id) failures.push('invoice lineage');
  if(f.receivable.invoiceId!==f.invoice.id || f.settlement.receivableId!==f.receivable.id) failures.push('receivable lineage');
  if(!same(f.order.amount,f.measurement.amount,f.invoice.amount,f.receivable.amount,f.settlement.amount)) failures.push('receivable amounts');
  if(f.measurement.status!=='approved' || f.invoice.status!=='issued' || f.settlement.status!=='settled') failures.push('receivable states');
  if(p.purchaseOrder.requisitionId!==p.requisition.id || p.receipt.purchaseOrderId!==p.purchaseOrder.id) failures.push('procurement lineage');
  if(p.payable.purchaseOrderId!==p.purchaseOrder.id || p.payment.payableId!==p.payable.id || p.cashEvent.paymentId!==p.payment.id || p.reconciliation.cashEventId!==p.cashEvent.id) failures.push('cash lineage');
  if(!same(p.purchaseOrder.amount,p.receipt.amount,p.payable.amount,p.payment.amount,p.cashEvent.amount,p.reconciliation.amount)) failures.push('payable amounts');
  if(p.purchaseOrder.status!=='issued' || p.receipt.status!=='registered' || p.payment.status!=='posted' || p.reconciliation.status!=='matched') failures.push('cash states');
  if(a.journal.sourceReference!==f.invoice.id || a.journal.debit!==a.journal.credit || a.reversal.reversesId!==a.journal.id || a.reversal.debit!==a.reversal.credit) failures.push('accounting lineage/balance');
  if(a.journal.status!=='posted' || a.reversal.status!=='posted' || a.period.preflight!=='passed' || a.period.status!=='closed') failures.push('accounting states');
  return {ok:failures.length===0,failures};
}

test('synthetic order-to-receivable journey preserves measurement, billing, settlement and amount lineage',()=>{
 const r=validateSyntheticJourneys(syntheticJourneys); assert.equal(r.ok,true,r.failures.join('; '));
 assert.equal(syntheticJourneys.financeToReceivable.settlement.status,'settled');
});
test('synthetic procurement-to-cash journey preserves payable, payment and reconciliation lineage',()=>{
 const r=validateSyntheticJourneys(syntheticJourneys); assert.equal(r.ok,true,r.failures.join('; '));
 assert.equal(syntheticJourneys.procurementToCash.reconciliation.status,'matched');
});
test('synthetic accounting journey balances posting, reversal and close preflight',()=>{
 const r=validateSyntheticJourneys(syntheticJourneys); assert.equal(r.ok,true,r.failures.join('; '));
 assert.equal(syntheticJourneys.accounting.journal.debit,syntheticJourneys.accounting.journal.credit);
});
test('synthetic validator rejects broken cross-module lineage',()=>{
 const broken=structuredClone(syntheticJourneys);
 broken.financeToReceivable.invoice.measurementId='SYN-MED-999';
 const r=validateSyntheticJourneys(broken); assert.equal(r.ok,false);
 assert.match(r.failures.join('; '),/invoice lineage/);
});
