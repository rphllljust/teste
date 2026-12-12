import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET} from '../../app/api/finance/periods/preflight/route';

if(process.env.NODE_ENV!=='test')
 throw new Error('FINANCE_PREFLIGHT_VALIDATION_REQUIRES_TEST_MODE');

const owner=randomUUID();
const prefix='http://localhost/api/finance/periods/preflight';
const request=(query:string)=>setTestIdentity(new Request(prefix+'?'+query),owner);

test('finance close preflight denies duplicate, unknown and malformed period scope before database access',async()=>{
 const valid='periodStart=2026-12-01&periodEnd=2026-12-31';
 const invalid=[
  valid+'&periodStart=2026-11-01',
  valid+'&periodEnd=2027-01-31',
  valid+'&ownerId='+randomUUID(),
  valid+'&page=1',valid+'&accountId='+randomUUID(),
  'periodStart=2026-12-01&periodEnd=2026-11-30',
  'periodStart=2026-02-30&periodEnd=2026-03-01',
  'periodStart=2026-12-01&periodEnd=2026-12-31&periodEnd=',
  'periodStart=2026-12-01','periodEnd=2026-12-31'
 ];
 for(const query of invalid){
  const result=await GET(request(query));
  assert.equal(result.status,400,'query='+query);
  assert.equal((await result.json() as {code:string}).code,'VALIDATION_FAILED','query='+query);
 }
});
test('finance close preflight still requires authentication before parameter validation',async()=>{
 const result=await GET(new Request(prefix+'?periodStart=2026-12-01&periodEnd=2026-12-31&unknown=1'));
 assert.equal(result.status,401);
});
