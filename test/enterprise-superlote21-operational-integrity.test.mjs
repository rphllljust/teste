import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import {formatCivilDatePTBR} from '../lib/ui/civil-date.ts';
const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('civil date is stable and rejects invalid calendar dates',()=>{
 assert.equal(formatCivilDatePTBR('2026-12-05'),'05/12/2026');
 assert.equal(formatCivilDatePTBR('2026-01-01T00:00:00Z'),'01/01/2026');
 assert.equal(formatCivilDatePTBR('2026-02-30'),'2026-02-30');
});
test('OS list drops obsolete requests and never asserts measurement completed by OS status',()=>{
 const ui=source('app/ServiceOperationsWorkspace.tsx');
 assert.match(ui,/listRequest\.current\?\.abort\(\)/);
 assert.match(ui,/signal:controller\.signal/);
 assert.match(ui,/if\(controller\.signal\.aborted\)return/);
 assert.match(ui,/Medições: \{selected\.relations\?\.measurements\?\?'—'\}/);
 assert.doesNotMatch(ui,/selected\.status==='COMPLETED'\?'progress-step done'/);
});
test('procurement query does not masquerade as empty on failure',()=>{
 const ui=source('app/ProcurementWorkspace.tsx');
 assert.match(ui,/totalQuantity>0/);
 assert.match(ui,/!listLoading&&!listError&&!data\?\.items\.length/);
 assert.match(ui,/\[query,status,page,refresh,initialOrderId\]\)/);
 assert.match(ui,/setListError\(e instanceof Error\?e.message:/);
});
test('governance uses a safe API response parser',()=>{
 assert.match(source('app/EnterpriseGovernanceWorkspace.tsx'),/readApiJson<T>\(response,'Operação empresarial indisponível\.'/);
});
