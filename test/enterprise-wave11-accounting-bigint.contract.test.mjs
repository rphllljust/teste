import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('0057 widens only journal debit and credit, preserves existing accounting history and int4 payment limits',()=>{
 const sql=read('drizzle-pg/0057_accounting_journal_line_bigint.sql');
 assert.match(sql,/ALTER TABLE journal_lines ALTER COLUMN debit TYPE bigint USING debit::bigint/);
 assert.match(sql,/ALTER TABLE journal_lines ALTER COLUMN credit TYPE bigint USING credit::bigint/);
 assert.doesNotMatch(sql,/ALTER TABLE (?:invoices|receivables|payables|bank_statement_lines|journal_entries)/);
 assert.doesNotMatch(sql,/DROP TABLE|DROP CONSTRAINT|TRUNCATE|DELETE FROM/i);
 const schema=read('db/schema.ts');
 assert.match(schema,/debit:bigint\('debit',\{mode:'number'\}\)/);
 assert.match(schema,/credit:bigint\('credit',\{mode:'number'\}\)/);
 // The current external payment / purchasing APIs are intentionally not certified as bigint.
 assert.match(read('app/api/payables/route.ts'),/2147483647/);
});

test('migration 0057 is registered after 0056 in both rehearsal and independent PostgreSQL gate',()=>{
 for(const path of ['scripts/migrate-postgres.mjs',
  'scripts/rehearse-rc-document-first-finance-upgrade.mjs',
  '.github/workflows/postgres-only-integration.yml']){
  const body=read(path);
  const prev=body.indexOf('0056_commercial_proposal_bigint');
  const next=body.indexOf('0057_accounting_journal_line_bigint');
  assert.ok(prev>=0&&next>prev,path+': 0056 -> 0057 in order');
 }
});

test('journal handler uses exact BigInt balance, safe-scale cap, owner and accounting origin controls',()=>{
 const api=read('app/api/accounting/journals/route.ts');
 assert.match(api,/BigInt\(Number\.MAX_SAFE_INTEGER\)/);
 assert.match(api,/BigInt\(line.debit\)/);
 assert.match(api,/BigInt\(line.credit\)/);
 assert.match(api,/JOURNAL_UNBALANCED/);
 assert.match(api,/ACCOUNTING_OWNER_INVARIANT/);
 assert.match(api,/assertFinancePeriodOpen/);
 assert.match(api,/business_commands/);
 const reversal=read('app/api/accounting/journals/[id]/reverse/route.ts');
 assert.match(reversal,/line.credit,line.debit/);
 assert.match(reversal,/ALREADY_REVERSED/);
});
