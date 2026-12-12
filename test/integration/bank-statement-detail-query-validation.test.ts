import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { GET } from '../../app/api/bank/statements/[id]/route';
import {exactBankMatchAmount} from '../../lib/domain/bank-reconciliation-precision';
import { setTestIdentity } from '../../lib/api/test-identity.mjs';

if (process.env.NODE_ENV !== 'test') throw new Error('BANK_DETAIL_QUERY_TEST_REQUIRES_TEST_MODE');

test('bank statement detail rejects invalid filters and pagination before any database access', async () => {
  const actor = randomUUID(), statement = randomUUID();
  const invalid = [
    'state=unknown', 'state=matched&state=unmatched', 'lineId=not-uuid',
    'lineId='+randomUUID()+'&lineId='+randomUUID(),
    'page=0','page=-1','page=NaN','page=1e3','page=1.5','page=01','page=10001',
    'pageSize=0','pageSize=NaN','pageSize=9','pageSize=101','pageSize=Infinity',
    'pageSize=25&pageSize=50','page=1&page=2','unexpected=1',
  ];
  for (const params of invalid) {
    const request = setTestIdentity(
      new Request('http://localhost/api/bank/statements/'+statement+'?'+params), actor);
    const response = await GET(request,{params:Promise.resolve({id:statement})});
    assert.equal(response.status,400,'filters='+params);
    const result = await response.json() as {code:string};
    assert.equal(result.code,'VALIDATION_FAILED','filters='+params);
  }
});

test('bank statement detail validates the route identifier before querying PostgreSQL', async () => {
  const request = setTestIdentity(new Request('http://localhost/api/bank/statements/invalid'),randomUUID());
  const response = await GET(request,{params:Promise.resolve({id:'invalid'})});
  assert.equal(response.status,400);
});

test('reconciliation candidate comparison retains signed BIGINT precision beyond MAX_SAFE_INTEGER',()=>{
  assert.deepEqual(exactBankMatchAmount('9007199254740993'),
    {positive:true,absolute:'9007199254740993'});
  assert.deepEqual(exactBankMatchAmount('-9007199254740993'),
    {positive:false,absolute:'9007199254740993'});
  assert.deepEqual(exactBankMatchAmount('-9223372036854775808'),
    {positive:false,absolute:'9223372036854775808'});
  assert.deepEqual(exactBankMatchAmount('0'),{positive:true,absolute:'0'});
  assert.throws(()=>exactBankMatchAmount('1.23'),/BANK_AMOUNT_NOT_INTEGER/);
  assert.throws(()=>exactBankMatchAmount(''),/BANK_AMOUNT_NOT_INTEGER/);
});
