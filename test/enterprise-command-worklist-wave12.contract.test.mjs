import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
const api=readFileSync(new URL('../app/api/enterprise/exceptions/route.ts',import.meta.url),'utf8');
const ui=readFileSync(new URL('../app/EnterpriseExceptionCenter.tsx',import.meta.url),'utf8');
test('exception query remains owner-scoped with bounded search',()=>{
 assert.match(api,/z.string\(\).trim\(\).max\(120\)/);
 assert.match(api,/severity:z.enum/);
 assert.match(api,/LIMIT \$6 OFFSET \$7/);
 assert.match(api,/ctx!\.actorId/);
 assert.match(api,/exceptionKey:/);
});
test('command UI offers severity, search and contextual navigation',()=>{
 assert.match(ui,/aria-label="Filtrar gravidade"/);
 assert.match(ui,/Buscar ocorrência, regra ou documento/);
 assert.match(ui,/onOpenOrder\(x.orderId\)/);
});
