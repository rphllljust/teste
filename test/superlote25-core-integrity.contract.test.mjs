import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {lockIdempotencyKey} from '../lib/api/transaction-idempotency.ts';
import {types} from 'pg';
import '../db/raw.ts';

const file=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('transaction-scoped idempotency lock is acquired before missing-row receipt checks',async()=>{
 const queries=[];
 await lockIdempotencyKey(async(sql,params)=>{queries.push({sql,params});},'business_commands',
  '3B0FBE60-776A-4A70-9657-2016D4CC0176');
 assert.equal(queries.length,1);
 assert.match(queries[0].sql,/pg_advisory_xact_lock\(hashtextextended/);
 assert.deepEqual(queries[0].params,['business_commands:3b0fbe60-776a-4a70-9657-2016d4cc0176']);
 for(const [path,namespace,key,query] of [
  ['app/api/commands/route.ts','order_events','p.key',"SELECT request_hash,result FROM order_events"],
  ['app/api/accounting/journals/route.ts','business_commands','data.id','SELECT actor_id,entity_type,entity_id,request_hash,result FROM business_commands'],
  ['app/api/enterprise/tenants/route.ts','business_commands','data.commandKey','SELECT actor_id,entity_type,request_hash,result FROM business_commands'],
 ]){
  const src=file(path);
  const lock="lockIdempotencyKey("+(path.includes('journals')?'q':'query')+",'"+namespace+"',"+key+")";
  assert.ok(src.includes(lock),path+': missing '+lock);
  assert.ok(src.indexOf(lock)<src.indexOf(query),path+': lock must precede receipt read');
 }
});

test('ledger empty state reflects current page rows, not global offset',()=>{
 const src=file('app/api/accounting/ledger/route.ts');
 assert.match(src,/results\[2\]\.results\.length===0\?'page-empty':null/);
 assert.doesNotMatch(src,/results\[2\]\.results\.length<=\(\(p\.page-1\)\*25\)/);
});

test('widening migration covers monetary chains without re-scaling history',()=>{
 const migration=file('drizzle-pg/0055_enterprise_money_bigint.sql');
 const manifest=file('scripts/migrate-postgres.mjs');
 const ready=file('app/api/health/ready/route.ts');
 const schema=file('db/schema.ts');
 for(const t of ['measurements','invoices','receivables','receivable_settlements','payables',
  'payable_payments','journal_lines','proposals','proposal_lines','cash_transfers',
  'procurement_supplier_invoices','supplier_purchase_order_lines']){
  assert.ok(migration.includes('ALTER TABLE "'+t+'"'),t);
 }
 assert.match(migration,/USING "amount"::bigint/);
 assert.doesNotMatch(migration,/\bDROP\s+(?:TABLE|COLUMN)\b|\bTRUNCATE\b|\bUPDATE\b/i);
 assert.ok(manifest.includes("'0055_enterprise_money_bigint'"));
 assert.ok(ready.includes("'0055_enterprise_money_bigint'"));
 assert.ok(schema.includes("debit:bigint('debit',{mode:'number'})"));
 assert.ok(!file('app/api/accounting/journals/route.ts').includes('2147483647n'));
 for(const [text,shouldExceedInteger] of [['214748.36',false],['214748.37',true],['300000.00',true],['1000000.00',true],['10000000.00',true],['100000000.00',true]]){
  const [whole,cents]=text.split('.');const scaled=BigInt(whole)*10000n+BigInt(cents)*100n;
  assert.equal(scaled>2147483647n,shouldExceedInteger,text);
  assert.ok(scaled<=9223372036854775807n);
 }
});

test('planning export is complete, owner scoped and refuses oversized/partial snapshots',()=>{
 const ui=file('app/ResourcePlanningBoard.tsx');
 const route=file('app/api/resources/allocations/export/route.ts');
 assert.ok(ui.includes('/api/resources/allocations/export?'));
 assert.ok(ui.includes("response.headers.get('X-Export-Scope')!=='all-authorized-resources'"));
 assert.doesNotMatch(ui,/const csv="\\uFEFF"\+entries/);
 for(const marker of ['requestContext(request)','REPEATABLE READ READ ONLY',
  'a.owner_id=$1','owner_id=$1','MAX_EXPORT_RESOURCES',
  'EXPORT_SCOPE_TOO_LARGE','EXPORT_INCOMPLETE','X-Export-Row-Count']){
  assert.ok(route.includes(marker),marker);
 }
 assert.match(route,/return new Response\(csv/);
});

test('orders and journal pagination read counts from one repeatable-read snapshot',()=>{
 const orders=file('app/api/orders/route.ts');
 const journals=file('app/api/accounting/journals/route.ts');
 for(const [name,source] of [['orders',orders],['journals',journals]]){
  assert.ok(source.includes('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY'),name);
  assert.ok(source.includes('db.batch(['),name);
 }
 assert.ok(orders.includes('r[3].results[0]'));
 assert.ok(journals.includes('count.results[0]'));
});

test('PostgreSQL BIGINT decoder preserves exact values while keeping safe legacy numeric API contracts',()=>{
 const parse=types.getTypeParser(20);
 assert.equal(parse('25000'),25000);
 assert.equal(parse('2147483648'),2147483648);
 assert.equal(parse('1000000000000'),1000000000000);
 assert.equal(parse('9007199254740991'),9007199254740991);
 assert.equal(parse('-9007199254740991'),-9007199254740991);
 assert.equal(parse('9007199254740992'),'9007199254740992');
 assert.equal(parse('-9007199254740992'),'-9007199254740992');
 assert.equal(parse('9223372036854775807'),'9223372036854775807');
});

test('HML fixes align approval actor IDs, manual fiscal replay and BIGINT cost attribution',()=>{
 const approvals=file('app/api/workflow/approvals/route.ts');
 const fiscal=file('app/api/fiscal/documents/route.ts');
 const controlling=file('app/api/controlling/project-costs/route.ts');
 assert.match(approvals,/approverId: z\.string\(\)\.trim\(\)\.min\(8\)\.max\(200\)/);
 assert.match(fiscal,/return \{\.\.\.JSON\.parse\(row\.result\),replayed:true\};/);
 assert.match(fiscal,/return respond\(result,context,result\.replayed\?200:201\)/);
 assert.match(fiscal,/Number\.isSafeInteger\(page\)/);
 assert.match(controlling,/9223372036854775807n/);
 const board=file('app/ProjectCostControlBoard.tsx');
 assert.match(board,/9223372036854775807n/);
 assert.doesNotMatch(board,/2147483647n/);
 assert.match(controlling,/amountScaled:string/);
 assert.match(controlling,/amountScaled=String\(row\.amount\)/);
 assert.doesNotMatch(controlling,/amountScaled=Number\(/);
 assert.ok(file('drizzle-pg/0055_enterprise_money_bigint.sql')
  .includes('ALTER TABLE "enterprise_project_cost_allocations"'));
});
