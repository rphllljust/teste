import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('historical close readiness keeps source links and journals inside the owner scope', async () => {
  const [finance, payable, exceptions] = await Promise.all([
    readFile(new URL('../lib/application/finance.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/application/payable-close-readiness.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/application/finance-source-exceptions.ts', import.meta.url), 'utf8'),
  ]);
  assert.match(finance, /accounting_settlement_links l ON l\.settlement_id=s\.id AND l\.actor_id=o\.owner_id/);
  assert.match(payable, /accounting_payable_links l ON l\.payable_id=p\.id AND l\.actor_id=p\.actor_id/);
  assert.match(payable, /accounting_payable_payment_links l ON l\.payment_id=e\.id AND l\.actor_id=p\.actor_id/);
  assert.match(exceptions, /accounting_settlement_links l ON l\.settlement_id=s\.id AND l\.actor_id=o\.owner_id/);
  assert.match(exceptions, /accounting_payable_links l ON l\.payable_id=p\.id AND l\.actor_id=p\.actor_id/);
  assert.match(exceptions, /accounting_payable_payment_links l ON l\.payment_id=e\.id AND l\.actor_id=p\.actor_id/);
});
