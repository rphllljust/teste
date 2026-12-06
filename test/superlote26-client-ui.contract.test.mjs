import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../app/ClientsWorkspace.tsx',import.meta.url),'utf8');

test('S26 client link invokes the actual authorized account-create API',()=>{
  assert.match(source,/function linkNextcrm\(\)/);
  assert.match(source,/fetch\('\/api\/clients\/'\+encodeURIComponent\(context.id\)\+'\/nextcrm\/profile',[\s\S]{0,130}method:'POST'/);
  assert.match(source,/changes:\{description:null\}/);
  assert.doesNotMatch(source,/fetch\('\/api\/clients\/'\+encodeURIComponent\(context.id\)\+'\/nextcrm',\{\s*method:'POST'/);
});

test('S26 client detail shows real reconciliation state and requires an explicit click',()=>{
  assert.match(source,/state:'synchronized'\|'reconciliation_required'/);
  assert.match(source,/nextcrm\.state==='reconciliation_required'/);
  assert.match(source,/async function reconcileNextcrm\(\)/);
  assert.match(source,/expectedHash:nextcrm\.mirror\?\.digest\?\?null/);
  assert.match(source,/\/nextcrm\/reconcile'/);
  assert.match(source,/onClick=\{\(\)=>void reconcileNextcrm\(\)\}/);
  assert.doesNotMatch(source,/<strong>Cliente sincronizado com o NextCRM<\/strong>/);
});
