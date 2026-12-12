import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(path)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('REL-06: preclose and historical integrity use coherent PostgreSQL read-only snapshots',()=>{
 for(const path of [
  'app/api/finance/periods/preflight/route.ts',
  'app/api/finance/periods/integrity/route.ts',
  'app/api/finance/periods/exceptions/route.ts',
 ]){
  const source=read(path);
  assert.match(source,/SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY/,
   path+' must not mix separate READ COMMITTED snapshots');
  assert.match(source,/database\(\)\.transaction\(async/,
   path+' must use a PostgreSQL transaction');
  assert.match(source,/requestContext\(request\)/,
   path+' must use the authenticated actor, never a query-supplied owner');
 }
});

test('REL-11: historical ledger checks primary business invariants without writes',()=>{
 const source=read('lib/application/accounting-ledger-integrity.ts');
 for(const phrase of ['journal_entries','journal_lines','chart_accounts',
  'accounting_cost_centers','wrongOwnerAccounts','wrongOwnerCostCenters',
  'invalidReversalOrigins','duplicateCanonicalReferences','unbalancedJournals',
  'getPeriodCloseReadiness','totalFinancialSourceFacts','readOnly:true']){
  assert.ok(source.includes(phrase),phrase+' must be audited');
 }
 assert.doesNotMatch(source,/\b(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP)\s+(?:INTO|FROM|TABLE|\w+)/i);
});

test('REL-10: integrity report refuses duplicate/unknown scoping parameters and arbitrary actors',()=>{
 const source=read('app/api/finance/periods/integrity/route.ts');
 assert.match(source,/keys=\['periodStart','periodEnd'\]/);
 assert.match(source,/params\.getAll\(key\)\.length!==1/);
 assert.match(source,/context!\.actorId,start,end/);
 assert.doesNotMatch(source,/params\.get\('actorId'\)/);
});
