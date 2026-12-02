import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8');

test('0025 HML reuses the native service-need to execution source of truth',async()=>{
 const [migration,sql,domain,measurementSql,measurements]=await Promise.all([
  read('scripts/migrate-postgres.mjs'),
  read('drizzle-pg/0034_service_need_to_execution.sql'),
  read('lib/application/service-needs.ts'),
  read('drizzle-pg/0038_service_measurement_finance_bridge.sql'),
  read('lib/application/service-measurements.ts'),
 ]);
 for(const migrationId of ['0034_service_need_to_execution','0035_service_ops_enterprise_commercial_field','0037_service_plan_revision_and_acceptance','0038_service_measurement_finance_bridge'])
  assert.match(migration,new RegExp(migrationId));
 for(const table of ['svc_needs','svc_need_events','svc_assignments','svc_actual_lines'])
  assert.match(sql,new RegExp('CREATE TABLE '+table+'\\b'));
 for(const step of ['convert','release','assign','mark_viewed','mark_received','start_execution','record_actual','review_work_report'])
  assert.ok(domain.includes("case '"+step+"'"),'missing canonical step '+step);
 for(const table of ['svc_measurement_links','svc_measurement_approvals'])
  assert.match(measurementSql,new RegExp('CREATE TABLE '+table+'\\b'));
 assert.match(measurements,/FOUR_EYES_REQUIRED/);
 assert.doesNotMatch(migration,/0025_operational_flow|operational_service_needs|operational_order_assignments/);
});

test('0025 HML retains original routes and segregated employee identity',async()=>{
 const [page,ui,domain,field]=await Promise.all([
  read('app/page.tsx'),
  read('app/ServiceNeedsWorkspace.tsx'),
  read('lib/application/service-needs.ts'),
  read('app/ServiceNeedEmployeeFieldPanel.tsx'),
 ]);
 for(const route of ['Necessidades de serviço','Minha caixa de OS','Execução','Medições'])
  assert.ok(page.includes('page === "'+route+'"'),'missing existing native screen '+route);
 assert.match(page,/ServiceNeedsWorkspace mode="inbox"/);
 assert.ok(ui.includes("tenant?.role==='owner'&&<div"));
 assert.match(ui,/A conta compartilhada do staging não substitui a conta do empregado/);
 assert.match(ui,/vínculo empresarial ativo, vínculo com profissional/);
 assert.ok(domain.includes("await requireOwner(q,c,'registrar necessidades')"));
 assert.ok(domain.includes("await ownAssignment(q,c,needId,cmd.assignmentId)"));
 assert.match(field,/record_actual/);
 assert.doesNotMatch(ui,/operational-service-needs|operational-flow/);
});

test('0026 HML requires personally credentialed operators, tenant-scoped professional and auditable idempotent binding',async()=>{
 const [domain,endpoint,readinessUi]=await Promise.all([
  read('lib/application/service-needs.ts'),
  read('app/api/enterprise/tenants/[id]/employee-links/route.ts'),
  read('app/ServiceNeedsReadinessPanel.tsx'),
 ]);
 assert.match(domain,/JOIN cisne_login_accounts a ON a.actor_id=m.actor_id AND a.enabled=true/);
 assert.match(domain,/m.role='operator'/);
 assert.match(domain,/m.tenant_id=\$2 AND m.role='owner'/);
 assert.match(domain,/entity_type,entity_id,command,request_hash,result,correlation_id/);
 assert.match(domain,/employee.professional.linked/);
 assert.match(endpoint,/export async function GET/);
 assert.match(endpoint,/return respond\(result,ctx,result.replayed\?200:201\)/);
 assert.match(readinessUi,/Vincular empregado e registrar auditoria/);
 assert.match(readinessUi,/cada controlador deve entrar com seu próprio login/);
});

test('0027 HML has real professional and GL setup, page-scoped search, guarded assignment and honest empty states',async()=>{
 const [domain,route,setup,financial,work,board,readiness]=await Promise.all([
  read('lib/application/service-needs.ts'),
  read('app/api/enterprise/tenants/[id]/service-needs/route.ts'),
  read('app/ServiceNeedsReadinessPanel.tsx'),
  read('app/ServiceHmlFinancialSetup.tsx'),
  read('app/ServiceNeedsWorkspace.tsx'),
  read('app/ServiceNeedsControlTower.tsx'),
  read('lib/application/service-go-readiness.ts'),
 ]);
 assert.match(domain,/export async function listNeedsPage/);
 assert.ok(domain.includes("const limitMarker='
 assert.match(domain,/FROM svc_needs WHERE \$\{filter\}/);
 assert.match(domain,/JOIN professionals p ON p.id=l.professional_id AND p.status='active'/);
 assert.match(route,/listNeedsPage\(q,c,/);
 assert.match(setup,/Cadastrar profissional e atualizar vínculos/);
 assert.match(setup,/ServiceHmlFinancialSetup/);
 assert.match(financial,/\/api\/accounting\/posting-rules/);
 assert.match(financial,/expectedVersion:rules\[type\]\?\.rowVersion/);
 assert.match(financial,/Nenhuma regra será criada automaticamente/);
 assert.match(work,/Atribuir OS ao operador selecionado/);
 assert.match(work,/pageInfo\.total/);
 assert.match(board,/não prova de execução ou integração/);
 assert.match(readiness,/JOIN professionals p ON p.id=l.professional_id AND p.status='active'/);
});
+String(args.length+1)"));
 assert.ok(domain.includes("const offsetMarker='
 assert.match(domain,/FROM svc_needs WHERE \$\{filter\}/);
 assert.match(domain,/JOIN professionals p ON p.id=l.professional_id AND p.status='active'/);
 assert.match(route,/listNeedsPage\(q,c,/);
 assert.match(setup,/Cadastrar profissional e atualizar vínculos/);
 assert.match(setup,/ServiceHmlFinancialSetup/);
 assert.match(financial,/\/api\/accounting\/posting-rules/);
 assert.match(financial,/expectedVersion:rules\[type\]\?\.rowVersion/);
 assert.match(financial,/Nenhuma regra será criada automaticamente/);
 assert.match(work,/Atribuir OS ao operador selecionado/);
 assert.match(work,/pageInfo\.total/);
 assert.match(board,/não prova de execução ou integração/);
 assert.match(readiness,/JOIN professionals p ON p.id=l.professional_id AND p.status='active'/);
});
+String(args.length+2)"));
 assert.ok(domain.includes('LIMIT ${limitMarker} OFFSET ${offsetMarker}'));
 assert.match(domain,/FROM svc_needs WHERE \$\{filter\}/);
 assert.match(domain,/JOIN professionals p ON p.id=l.professional_id AND p.status='active'/);
 assert.match(route,/listNeedsPage\(q,c,/);
 assert.match(setup,/Cadastrar profissional e atualizar vínculos/);
 assert.match(setup,/ServiceHmlFinancialSetup/);
 assert.match(financial,/\/api\/accounting\/posting-rules/);
 assert.match(financial,/expectedVersion:rules\[type\]\?\.rowVersion/);
 assert.match(financial,/Nenhuma regra será criada automaticamente/);
 assert.match(work,/Atribuir OS ao operador selecionado/);
 assert.match(work,/pageInfo\.total/);
 assert.match(board,/não prova de execução ou integração/);
 assert.match(readiness,/JOIN professionals p ON p.id=l.professional_id AND p.status='active'/);
});
