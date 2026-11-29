import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

// Every route here mutates financial/fiscal facts or appends financial audit attestations.
// A shared staging principal can only read; even a documentary evidence record needs personal identity.
// Maintain this inventory when a new alternate endpoint is introduced.
const FINANCIAL_WRITE_ROUTES=[
 'app/api/finance/periods/close/route.ts',
 'app/api/finance/periods/evidence/route.ts',
 'app/api/enterprise/tier1-readiness/route.ts',
 'app/api/finance/payment-runs/route.ts',
 'app/api/finance/payment-runs/[id]/commands/route.ts',
 'app/api/finance/billing/route.ts',
 'app/api/finance/transfers/route.ts',
 'app/api/finance/transfers/[id]/reverse/route.ts',
 'app/api/finance/receivables/settlements/route.ts',
 'app/api/finance/receivables/settlements/[id]/reverse/route.ts',
 'app/api/finance/payables/payments/route.ts',
 'app/api/finance/payables/payments/[id]/reverse/route.ts',
 'app/api/receivables/[id]/settlements/route.ts',
 'app/api/payables/[id]/payments/route.ts',
 'app/api/accounting/journals/route.ts',
 'app/api/accounting/journals/[id]/reverse/route.ts',
 'app/api/accounting/posting-rules/route.ts',
 'app/api/bank/statements/route.ts',
 'app/api/bank/ofx/route.ts',
 'app/api/bank/commands/route.ts',
 'app/api/bank/assisted-match/route.ts',
 'app/api/bank/reconciliation-batches/route.ts',
 'app/api/fiscal/documents/route.ts',
 'app/api/fiscal/documents/[id]/route.ts',
];
test('ERP Tier1 individual staging identity guard covers every registered financial and fiscal mutation',()=>{
 assert.equal(FINANCIAL_WRITE_ROUTES.length,24);
 for(const path of FINANCIAL_WRITE_ROUTES){
  const source=readFileSync(join(process.cwd(),path),'utf8');
  assert.match(source,/import\s*\{\s*requireIndividualStagingAction\s*\}\s*from\s*['"][^'"]+individual-stage-guard['"]/,
   path+': missing server-side guard import');
  const post=source.slice(source.indexOf('export async function POST('));
  assert.ok(post.startsWith('export async function POST('),path+': missing POST');
  const authenticated=post.search(/(?:ctx|context)\s*=\s*requestContext\(request,\s*true\)/);
  const guarded=post.indexOf('requireIndividualStagingAction(');
  assert.ok(authenticated>=0&&guarded>authenticated,
   path+': staging guard must be inside POST and after authenticated context');
  const parsed=post.indexOf('jsonBody(request)');
  assert.ok(parsed<0||guarded<parsed,path+': no payload parsing or business mutation before individual guard');
 }
});
