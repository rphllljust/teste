import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const shell=readFileSync(new URL('../app/page.tsx',import.meta.url),'utf8');
test('enterprise shell splits inactive business stations without touching their API integrations',()=>{
 assert.match(shell,/import dynamic from "next\/dynamic"/);
 assert.match(shell,/const workspaceLoading =/);
 for(const name of ['CRMWorkspace','ClientsWorkspace','ContractsWorkspace','AccountingWorkspace','ExecutionWorkspace','ProcurementWorkspace','InventoryWorkspace','PaymentRunsWorkspace','EnterpriseGovernanceWorkspace','ResourcePlanningBoard']){
  assert.ok(shell.includes('const '+name+' = dynamic(() => import("./'+name+'")'),name+' lazy boundary missing');
  assert.ok(shell.includes('<'+name),name+' business workspace must remain mounted by the shell');
 }
 assert.match(shell,/role="status" aria-live="polite"/);
 assert.match(shell,/ssr: false/);
});

test('each business station has an isolated error boundary that resets on module navigation',()=>{
 assert.match(shell,/EnterpriseErrorBoundary/);
 assert.match(shell,/<EnterpriseErrorBoundary key=\{page\}>/);
 assert.match(shell,/<\/EnterpriseErrorBoundary>/);
 assert.match(shell,/<main\s+className=\{\(isWork/);
 assert.match(shell,/<CisneReferenceDomainFrame page=\{page\}/);
 assert.match(shell,/<\/CisneReferenceDomainFrame>/);
 assert.equal((shell.match(/<main\b/g)||[]).length,1,
  'One global main remains around the module-scoped boundary and reference frame');
});
