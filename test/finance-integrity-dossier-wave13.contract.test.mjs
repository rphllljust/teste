import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const api=readFileSync(new URL('../app/api/finance/integrity-dossier/route.ts',import.meta.url),'utf8');
test('financial assurance distinguishes legacy missing journals, overdue and unmatched bank',()=>{
 for(const code of ['INVOICE_GL_UNVERIFIED','PAYABLE_GL_UNVERIFIED','RECEIPT_GL_UNVERIFIED',
 'PAYMENT_GL_UNVERIFIED','BANK_LINE_UNMATCHED','RECEIVABLE_OVERDUE','PAYABLE_OVERDUE'])assert.ok(api.includes(code),code);
 assert.match(api,/REPEATABLE READ READ ONLY/);
 assert.match(api,/ownerId/);
 assert.match(api,/unproven/);
 assert.match(api,/canCertify:hasData&&/);
});
test('no fabricated historical financial posting or automatic external fiscal transmission',()=>{
 assert.doesNotMatch(api,/(?:INSERT INTO|UPDATE|DELETE FROM) (?:journal_entries|bank_reconciliation_events|accounting_invoice_links)/);
 assert.doesNotMatch(api,/sefaz|nfse|transmit/i);
});
