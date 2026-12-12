import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { GET } from '../../app/api/accounting/ledger/route';
import { setTestIdentity } from '../../lib/api/test-identity.mjs';

if (process.env.NODE_ENV !== 'test')
 throw new Error('Accounting ledger query validation requires NODE_ENV=test');

const owner=randomUUID(),accountId=randomUUID();
const request=(query:string)=>setTestIdentity(
 new Request('http://localhost/api/accounting/ledger?'+query),owner);

test('ledger rejects noncanonical pages, duplicate or unknown filters before touching PostgreSQL',async()=>{
 const invalid=[
  'page=0','page=-1','page=01','page=1.0','page=1e2',
  'page=NaN','page=Infinity','page=10001','page=9007199254740993',
  'page=1&page=2','accountId='+accountId+'&accountId='+randomUUID(),
  'from=2026-12-01&from=2026-12-02','to=2026-12-01&to=2026-12-02',
  'unexpected=1','pageSize=50',
 ];
 for(const filters of invalid){
  const response=await GET(request('accountId='+accountId+'&'+filters));
  assert.equal(response.status,400,filters);
  assert.equal((await response.json() as {code:string}).code,'VALIDATION_FAILED',filters);
 }
 for(const filters of ['page=01','page=2&page=3','unexpected=1']){
  const response=await GET(request(filters)); // No account selected must not bypass validation.
  assert.equal(response.status,400,'without accountId: '+filters);
 }
});

test('ledger preserves the intentional empty state before an account is selected',async()=>{
 const response=await GET(request('page=1'));
 assert.equal(response.status,200);
 const body=await response.json() as {
  items:unknown[];pageInfo:{page:number;total:number};emptyState:string;
 };
 assert.deepEqual(body.items,[]);
 assert.equal(body.pageInfo.page,1);
 assert.equal(body.pageInfo.total,0);
 assert.equal(body.emptyState,'source-empty');
});
