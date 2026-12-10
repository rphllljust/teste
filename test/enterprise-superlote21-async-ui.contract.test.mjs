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
 assert.match(source,/page:String\(payablesPage\),pageSize:'50'/);
 assert.match(source,/signal:controller\.signal/);
 assert.match(source,/updatePayableSelection/);
 assert.doesNotMatch(source,/loadEveryEnterprisePage<Payable>/);
 assert.doesNotMatch(source,/new Date\(\)\.toISOString\(\)\.slice/);
});

test('failed payment-runs queries cannot masquerade as empty financial portfolios',()=>{
 const source=read('app/PaymentRunsWorkspace.tsx');
 assert.match(source,/loadError\?<p role="alert">/);
 assert.match(source,/Boolean\(loadError\)/);
 assert.match(source,/setLoadError\(e instanceof Error/);
 assert.match(source,/Histórico temporariamente indisponível/);
});
test('finance overview avoids describing missing financial checks as zero exceptions',()=>{
 const source=read('app/FinanceOverviewWorkspace.tsx');
 assert.match(source,/some\(action=>action\.count===null\)/);
 assert.match(source,/knownIssues===null\?'Verificações incompletas'/);
 assert.match(source,/knownIssues===null\?'Apuração incompleta'/);
 assert.match(source,/knownIssues\+' de 3 verificações com ocorrência'/);
});

test('service needs and personal inbox cancel obsolete tenant-scoped GET queries',()=>{
 const source=read('app/ServiceNeedsWorkspace.tsx');
 assert.match(source,/async function api<T>\(url:string,body\?:object,signal\?:AbortSignal\)/);
 assert.match(source,/fetch\(url,\{signal,method:/);
 assert.match(source,/base\+'\/employee-inbox',undefined,controller\.signal/);
 assert.match(source,/return\(\)=>\{live=false;controller\.abort\(\);\}/);
 assert.match(source,/setLoading\(true\)/);
});
