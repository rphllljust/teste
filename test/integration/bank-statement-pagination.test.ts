import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTestIdentity } from '../../lib/api/test-identity.mjs';
import { GET } from '../../app/api/bank/statements/route';

if (process.env.NODE_ENV !== 'test')
  throw new Error('BANK_STATEMENT_PAGINATION_TEST_REQUIRES_NODE_ENV_TEST');

test('bank statements reject malformed, duplicated, unknown and oversized filters before SQL',async()=>{
  const actor=randomUUID();
  const invalid=[
    'page=0','page=-1','page=NaN','page=Infinity','page=1.5',
    'page=1e3','page=0001','page=10000','page=9007199254740992',
    'page=1&page=2','accountReference=AB&accountReference=CD',
    'unknownFilter=1','page=1&foo=bar',
    'accountReference='+encodeURIComponent('X'.repeat(161)),
  ];
  for(const query of invalid){
    const response=await GET(setTestIdentity(
      new Request('http://localhost/api/bank/statements?'+query),actor));
    assert.equal(response.status,400,'query='+query);
    assert.equal((await response.json() as {code:string}).code,'VALIDATION_FAILED',
      'query='+query);
  }
});
