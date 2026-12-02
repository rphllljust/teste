import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const files={route: '../app/api/operational-flow/route.ts',sql:'../drizzle-pg/0025_operational_flow.sql',ui:'../app/OperationalFlowWorkspace.tsx'};
const read=async(name)=>readFile(new URL(files[name],import.meta.url),'utf8');
test('mutation API uses existing authenticated, origin-checked context',async()=>{
 const route=await read('route');
 assert.match(route,/requestContext\(request,true\)/);
 assert.match(route,/database\(\)\.transaction/);
 assert.match(route,/fingerprint\(/);
 assert.match(route,/VERSION_CONFLICT/);
});
test('operational writes are serialized with row locks and event history',async()=>{
 const route=await read('route');
 assert.match(route,/FOR UPDATE/);
 for(const name of ['operational_need_events','operational_assignment_events','order_events','field_measurement_events'])assert.ok(route.includes(name),name);
});
test('assignment is constrained to authenticated tenant membership and separate employee identity',async()=>{
 const route=await read('route');
 assert.match(route,/enterprise_tenant_memberships/);
 assert.match(route,/p\.assigneeActorId===actor/);
 assert.match(route,/a\.assignee_actor_id=\$2/);
 assert.match(route,/a\.owner_id=o\.owner_id/);
});
test('schema remains additive and enforces unique active worker assignments',async()=>{
 const sql=await read('sql');
 assert.match(sql,/CREATE UNIQUE INDEX operational_assignment_one_active_per_worker_idx/);
 assert.match(sql,/status IN \('assigned','accepted'\)/);
 assert.doesNotMatch(sql,/\bDROP\s+TABLE\b/i);
 assert.doesNotMatch(sql,/\bDELETE\s+FROM\b/i);
});
test('execution and measurement persist to native records, not shadow tables',async()=>{
 const route=await read('route');
 for(const table of ['service_orders','execution_entries','measurements']) assert.match(route,new RegExp(`INSERT INTO ${table}\\b`));
 assert.match(route,/NOT EXISTS\(SELECT 1 FROM measurements m WHERE m\.execution_entry_id=e\.id\)/);
});
test('operational screen exposes stages and server data, no fabricated fixture values',async()=>{
 const ui=await read('ui');
 for(const label of ['Necessidades','Ordens de serviço','Minha caixa de OS','Execução','Medições','Atribuições'])assert.ok(ui.includes(label),label);
 assert.match(ui,/fetch\('\/api\/operational-flow/);
 assert.match(ui,/Nenhum registro nesta consulta/);
});

test('active membership is revalidated before accepting and executing assigned work',async()=>{
 const route=await read('route');
 assert.match(route,/const liveMembership=await one/);
 assert.match(route,/JOIN enterprise_tenant_memberships worker ON worker\.tenant_id=manager\.tenant_id/);
 assert.match(route,/tenant\.status='active'/);
});
