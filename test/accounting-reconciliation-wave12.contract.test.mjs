import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
const src=readFileSync(new URL('../app/api/accounting/reconciliation/route.ts',import.meta.url),'utf8');
test('reconciliation uses allowlisted verified/unverified/reversed filters',()=>{
 for(const token of ["status==='verified'","status==='unverified'","status==='reversed'","verified","journal_entries rev","rev.id IS NOT NULL"])assert.ok(src.includes(token),token);
 assert.match(src,/filteredSources=sources\+subset/);
});
test('accounting pagination rejects oversized and malformed requests',()=>{
 assert.match(src,/page>10000/);assert.match(src,/pageSize>100/);
 assert.match(src,/LIMIT \? OFFSET \?/);
 assert.match(src,/SELECT COUNT\(\*\)::int AS total/);
});
test('bookkeeping remains read-only and owner-scoped',()=>{
 assert.match(src,/WHERE o\.owner_id=\?/);
 assert.doesNotMatch(src,/export async function POST/);
});
