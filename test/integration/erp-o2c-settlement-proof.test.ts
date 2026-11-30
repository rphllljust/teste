import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyOrderToCashCase} from '../../app/api/enterprise/order-to-cash/route';

type Row=Parameters<typeof classifyOrderToCashCase>[0];
const valid=():Row=>({
 id:'test',title:'OS fictícia',client:'Cliente sintético',status:'completed',
 createdAt:'2026-11-29T00:00:00Z',dueDate:null,contractId:null,contractStatus:null,
 measurementCount:1,draftMeasurements:0,approvedMeasurements:1,measurementScaled:'2500000',
 invoiceCount:1,billedScaled:'2500000',invoicesWithoutReceivable:0,
 invoicesWithAmountMismatch:0,invoicesWithoutVerifiedJournal:0,
 openReceivableScaled:'0',receivedScaled:'2500000',receivableCount:1,activeReceiptCount:1,
 unmatchedReceipts:0,receiptsWithoutVerifiedJournal:0,
});
test('O2C: verified documents, posted receipts and bank match permit INTERNAL proof, not external GO',()=>{
 const r=classifyOrderToCashCase(valid());
 assert.equal(r.stage,'internally_settled');
 assert.equal(r.internalSettlementEvidenced,true);
 assert.equal(r.requiresAction,false);
 assert.equal(r.externalBankCertified,false);
 assert.equal(r.financialCloseCertified,false);
});
test('O2C: invoice with no receivable must NOT appear settled at zero outstanding',()=>{
 const r=classifyOrderToCashCase({...valid(),receivableCount:0,activeReceiptCount:0,
  invoicesWithoutReceivable:1,receivedScaled:'0',openReceivableScaled:'0'});
 assert.equal(r.stage,'awaiting_receivable');
 assert.equal(r.internalSettlementEvidenced,false);
 assert.ok(r.reasons.includes('invoice_without_receivable'));
});
test('O2C: receivable without receipt or with a different invoice amount must NOT be settled',()=>{
 const missing=classifyOrderToCashCase({...valid(),activeReceiptCount:0,
  receivedScaled:'0',openReceivableScaled:'2500000'});
 assert.equal(missing.stage,'collection');
 assert.ok(missing.reasons.includes('invoice_without_active_receipt'));
 const mismatch=classifyOrderToCashCase({...valid(),invoicesWithAmountMismatch:1});
 assert.equal(mismatch.stage,'financial_exception');
 assert.ok(mismatch.reasons.includes('invoice_receivable_amount_mismatch'));
});
test('O2C: reversed journal, bank mismatch and uncompleted operations are independent blocks',()=>{
 const noApproval=classifyOrderToCashCase({...valid(),approvedMeasurements:0});
 assert.equal(noApproval.internalSettlementEvidenced,false);
 assert.ok(noApproval.reasons.includes('invoice_without_approved_measurement'));
 const noGl=classifyOrderToCashCase({...valid(),invoicesWithoutVerifiedJournal:1});
 assert.equal(noGl.stage,'awaiting_gl');
 assert.ok(noGl.requiresAction);
 const noBank=classifyOrderToCashCase({...valid(),unmatchedReceipts:1});
 assert.equal(noBank.stage,'awaiting_reconciliation');
 assert.ok(noBank.requiresAction);
 const nonFinal=classifyOrderToCashCase({...valid(),status:'executing'});
 assert.equal(nonFinal.internalSettlementEvidenced,false);
 assert.ok(nonFinal.reasons.includes('invoice_before_operational_acceptance'));
});
test('O2C: negative receivable balance is never a successfully settled record',()=>{
 const oversettled=classifyOrderToCashCase({...valid(),openReceivableScaled:'-10000',
  receivedScaled:'2510000'});
 assert.equal(oversettled.internalSettlementEvidenced,false);
 assert.ok(oversettled.reasons.includes('receivable_oversettled'));
});

test('O2C: recorded receipts exceeding invoice value remain financially exceptional',()=>{
 const value=classifyOrderToCashCase({...valid(),receivedScaled:'2550000',openReceivableScaled:'0'});
 assert.equal(value.internalSettlementEvidenced,false);
 assert.ok(value.reasons.includes('cash_exceeds_invoiced_amount'));
});
test('O2C filters enforce one-to-one AR and balanced nonreversed posting evidence',async()=>{
 const {readFile}=await import('node:fs/promises');
 const source=await readFile(new URL('../../app/api/enterprise/order-to-cash/route.ts',import.meta.url),'utf8');
 for(const phrase of ['COUNT(*) FROM receivables r WHERE r.invoice_id=i.id',
  'COUNT(*) FROM accounting_invoice_links l WHERE l.invoice_id=i.id',
  'r.amount<>i.amount','j.reversal_of IS NULL','rev.reversal_of=j.id',
  'SUM(debit),0','SUM(credit),0'])
  assert.ok(source.includes(phrase),'missing fail-closed O2C filter '+phrase);
});

test('O2C report cannot hide duplicate bank/GL links or cross-tenant AR cash',async()=>{
 const {readFile}=await import('node:fs/promises');
 const s=await readFile(new URL('../../app/api/enterprise/order-to-cash/route.ts',import.meta.url),'utf8');
 for(const phrase of [
  'FROM receivable_settlements s WHERE s.receivable_id=r.id AND s.actor_id=o.owner_id',
  '(SELECT COUNT(*) FROM bank_reconciliation_events b',
  "AND NOT EXISTS(SELECT 1 FROM bank_reconciliation_events unmatch WHERE unmatch.reverses_id=b.id))<>1",
  '(SELECT COUNT(*) FROM accounting_invoice_links l WHERE l.invoice_id=i.id)<>1',
  '(SELECT COUNT(*) FROM accounting_settlement_links link WHERE link.settlement_id=s.id)<>1',
  '(SELECT COUNT(*) FROM receivables r WHERE r.invoice_id=i.id)>1'
 ])assert.ok(s.includes(phrase),'missing exact bank/GL/tenant proof: '+phrase);
});
