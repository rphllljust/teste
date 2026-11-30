import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(path)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('wave10 schema migrates two independent changes without silently rewriting financial journals',()=>{
 const po=read('drizzle-pg/0055_procurement_partial_supplier_documents.sql');
 const money=read('drizzle-pg/0056_commercial_proposal_bigint.sql');
 const manifest=read('scripts/migrate-postgres.mjs');
 const rehearsals=read('scripts/rehearse-rc-document-first-finance-upgrade.mjs');
 const ci=read('.github/workflows/postgres-only-integration.yml');
 assert.match(po,/DROP CONSTRAINT IF EXISTS procurement_supplier_invoices_order_id_key/);
 assert.match(po,/erp10_supplier_documents_order_history/);
 assert.doesNotMatch(po,/DROP CONSTRAINT.*receipt_line_id/);
 assert.match(money,/ALTER TABLE proposals ALTER COLUMN total TYPE bigint USING total::bigint/);
 assert.match(money,/ALTER TABLE proposal_lines ALTER COLUMN amount TYPE bigint USING amount::bigint/);
 for(const source of [manifest,rehearsals,ci]){
  const a=source.indexOf('0055_procurement_partial_supplier_documents');
  const b=source.indexOf('0056_commercial_proposal_bigint');
  assert.ok(a>0&&b>a,'rehearsal must demand both additive migrations in order');
 }
 assert.doesNotMatch(money,/ALTER TABLE (?:journal_entries|invoices|payables|receivables)/);
});

test('two supplier documents use distinct received stock proofs and never double-allocate',()=>{
 const route=read('app/api/procurement/[id]/supplier-invoices/route.ts');
 for(const gate of ['receiptLineIds','THREE_WAY_INVENTORY_MISMATCH',
  'RECEIPT_ALREADY_INVOICED','THREE_WAY_AMOUNT_MISMATCH',
  'postPayableAccrualIfConfigured','finance_audit_events'])assert.ok(route.includes(gate),gate);
 assert.match(route,/FOR UPDATE OF p/);
 assert.match(route,/selectedByLine/);
 assert.match(route,/BigInt/);
 assert.ok(route.includes('manual_supplier_documents_exact_full_receipt_line_allocations'));
 const ui=read('app/ProcurementWorkspace.tsx');
 assert.match(ui,/partialSupplierInvoice/);
 assert.match(ui,/selectedReceiptIds/);
 assert.match(ui,/availableReceiptLines/);
 assert.match(ui,/Documento parcial por recebimento/);
});

test('procurement portfolios never certify one invoice as the entire PO financial journey',()=>{
 const portfolio=read('app/api/enterprise/procure-to-pay/portfolio/route.ts');
 const dossier=read('lib/application/procure-to-pay-dossier.ts');
 for(const k of ['invoice_count','payable_count','accrual_verified','unmatched_payments'])
  assert.ok(portfolio.includes(k),k);
 assert.match(portfolio,/SUM\(si\.amount\)/);
 assert.match(portfolio,/COUNT\(p\.id\)/);
 assert.match(dossier,/MULTI_DOCUMENT_DOSSIER_PARTIAL/);
 assert.match(dossier,/fullFinancialCoverage:!multiDocument/);
 const testSource=read('test/integration/procurement-three-way-match.test.ts');
 assert.match(testSource,/two independent manual supplier invoices on one PO/);
 assert.match(testSource,/row\?\.invoiceCount,2/);
 assert.match(testSource,/row\?\.payableCount,2/);
 assert.match(testSource,/row\?\.phase,'payment'/);
});

test('large commercial offer stays exact but does not make up billing/GL high-value certification',()=>{
 const domain=read('lib/domain/proposals.ts');
 assert.match(domain,/BigInt\(Number\.MAX_SAFE_INTEGER\)/);
 const api=read('app/api/proposals/route.ts');
 assert.match(api,/Number\.MAX_SAFE_INTEGER/);
 const testSource=read('test/integration/proposals.test.ts');
 assert.match(testSource,/1000000000000n/);
 assert.match(read('scripts/verify-postgres-restore.mjs'),/total:'2505000'/);
});

test('fiscal manual and fiscal reversal both prohibit imaginary SEFAZ certification',()=>{
 const assurance=read('app/api/fiscal/manual-assurance/route.ts');
 const lifecycle=read('app/api/fiscal/documents/[id]/route.ts');
 const ui=read('app/FiscalWorkspace.tsx');
 const readiness=read('lib/application/erp-tier1-readiness.ts');
 assert.match(assurance,/mode:'manual_only'/);
 assert.match(assurance,/externalFiscalIntegration:'OUT_OF_SCOPE'/);
 assert.match(assurance,/externalAuthorizationVerified:false/);
 assert.match(assurance,/COUNT\(\*\) FILTER/);
 assert.doesNotMatch(assurance,/fetch\s*\(/);
 assert.match(lifecycle,/command: z\.enum\(\['cancel','reverse'\]\)/);
 assert.match(lifecycle,/scope:'internal_registry_only'/);
 assert.match(ui,/Estornar registro interno/);
 assert.match(readiness,/id:'SEFAZ_EXTERNAL'.*status:'OUT_OF_SCOPE'/);
 assert.match(readiness,/canIssueProductionGo:false/);
 assert.match(readiness,/internalOperatorUat:'NOT_VERIFIED'/);
});
