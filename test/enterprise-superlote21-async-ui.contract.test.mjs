import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = path => readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('list reports cancel superseded authorized requests in seven enterprise domains',()=>{
 for(const workspace of ['Assets','Professionals','Clients','Execution','Accounting','Collections','PaymentRuns']){
  const source=read('app/'+workspace+'Workspace.tsx');
  assert.match(source,/new AbortController\(\)/,workspace);
  assert.match(source,/\.abort\(\)/,workspace);
  assert.match(source,/signal:\s*controller\.signal/,workspace);
  assert.match(source,/controller\.signal\.aborted/,workspace);
 }
});

test('payment date input uses local calendar days and server-payable pagination remains cancellable',()=>{
 const source=read('app/PaymentRunsWorkspace.tsx');
 assert.match(source,/now\.getFullYear\(\)/);
 assert.match(source,/now\.getMonth\(\)\+1/);
 assert.match(source,/loadEveryEnterprisePage<Payable>\('\/api\/payables\?state=outstanding',controller\.signal\)/);
 assert.doesNotMatch(source,/new Date\(\)\.toISOString\(\)\.slice/);
});
