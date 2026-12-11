import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

const [workspace,panel] = await Promise.all([
  readFile(new URL('../app/CloseCenterWorkspace.tsx',import.meta.url),'utf8'),
  readFile(new URL('../app/FinanceLegacyExceptionsPanel.tsx',import.meta.url),'utf8'),
]);

test('financial source exception list is mounted inside existing close center without a second login',()=>{
  assert.match(workspace,/import FinanceLegacyExceptionsPanel from '\.\/FinanceLegacyExceptionsPanel'/);
  assert.match(workspace,/<FinanceLegacyExceptionsPanel\s*\/>/);
  assert.doesNotMatch(panel,/staging-login|passphrase|password|localStorage/);
});

test('individual historical source list remains GET-only, tenant-authenticated server-side, and has no posting action',()=>{
  assert.match(panel,/\/api\/finance\/periods\/exceptions\?/);
  assert.match(panel,/method:'GET'/);
  assert.match(panel,/cache:'no-store'/);
  assert.match(panel,/new AbortController\(\)/);
  assert.match(panel,/controller\.abort\(\)/);
  assert.match(panel,/page:String\(page\)/);
  assert.match(panel,/advisoryOnly!==true/);
  assert.match(panel,/sourceType:draftType/);
  assert.doesNotMatch(panel,/method:\s*['"](?:POST|PUT|PATCH|DELETE)['"]/);
  assert.doesNotMatch(panel,/fetch\([^\n]*\/api\/accounting\/journals/);
});

test('financial values keep exact scaled-integer string formatting; source identifiers and classification remain visible',()=>{
  assert.match(panel,/moneyScaled\(item\.amountScaled\)/);
  assert.match(panel,/moneyScaled\(group\.amountScaled\)/);
  assert.match(panel,/item\.sourceType\+':'\+item\.sourceId/);
  assert.match(panel,/missing_source_journal/);
  assert.match(panel,/invalid_source_journal/);
  assert.match(panel,/linked_but_requires_validation/);
  assert.match(panel,/Comprovação documental pendente/);
  assert.match(panel,/a prontidão global ainda exige o pré-fechamento transacional/);
  assert.doesNotMatch(panel,/Number\(item\.amountScaled\)|parseFloat\(item\.amountScaled\)/);
});

test('source lineage and canonical accounting policy are visible without authorizing legacy adjustments',()=>{
  for(const field of ['orderId','contractId','measurementId','invoiceId','receivableId','payableId','paymentId']){
    assert.ok(panel.includes('item.'+field),field+' deve aparecer no detalhe da origem');
  }
  assert.match(panel,/item\.postingRule/);
  assert.match(panel,/item\.requiredAction/);
  assert.match(panel,/sem lançamento automático/);
});

test('React effect never synchronously resets state; loading transitions start in interaction handlers',()=>{
  const effect=panel.split('  useEffect(()=>{')[1]?.split('  },[filter,page,refresh]);')[0];
  assert.ok(effect,'request synchronization effect is present');
  assert.doesNotMatch(effect,/^\s*set(?:Loading|Error|Result)\(/m);
  assert.match(panel,/function prepareRequest\(\)/);
  assert.match(panel,/prepareRequest\(\);\s*setPage\(1\)/);
  assert.match(panel,/prepareRequest\(\);\s*setRefresh\(/);
  assert.match(panel,/prepareRequest\(\);\s*setPage\(value=>/);
});
