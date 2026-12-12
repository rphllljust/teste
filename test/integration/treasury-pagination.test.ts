import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTestIdentity } from '../../lib/api/test-identity.mjs';
import { GET as readTreasury } from '../../app/api/treasury/route';

if (process.env.NODE_ENV !== 'test') {
  throw new Error('Treasury validation tests require NODE_ENV=test');
}

test('treasury rejects malformed, duplicated and unsafe page parameters without database reads', async () => {
  const actor = randomUUID();
  const invalid = [
    'page=0', 'page=-1', 'page=abc', 'page=1.5', 'page=1e3',
    'page=Infinity', 'page=10001', 'page=9007199254740992',
    'page=', 'page=%201%20', 'page=01', 'page=1&page=2',
  ];
  for (const query of invalid) {
    const request = setTestIdentity(
      new Request('http://localhost/api/treasury?' + query),
      actor,
    );
    const response = await readTreasury(request);
    assert.equal(response.status, 400, 'query=' + query);
    const body = await response.json() as { code?: string };
    assert.equal(body.code, 'VALIDATION_FAILED', 'query=' + query);
  }
});


test('treasury refuses ambiguous manual reconciliation filters without database reads', async () => {
  const actor = randomUUID();
  const invalid = [
    'pendingOnly=true', 'pendingOnly=false', 'pendingOnly=2', 'pendingOnly=',
    'pendingOnly=1&pendingOnly=0', 'q=uma&q=outra', 'unexpected=1',
    'q=' + 'x'.repeat(161),
  ];
  for (const query of invalid) {
    const response = await readTreasury(setTestIdentity(
      new Request('http://localhost/api/treasury?' + query), actor));
    assert.equal(response.status, 400, 'query=' + query);
    assert.equal((await response.json() as {code?: string}).code, 'VALIDATION_FAILED', 'query=' + query);
  }
});
