import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const workbench=read('app/EnterpriseOperationsWorkbench.tsx');
const shell=read('app/page.tsx');
const grid=read('app/components/enterprise/EnterpriseSmartGrid.tsx');
const layout=read('app/layout.tsx');
const css=read('app/components/enterprise/enterprise-operations-tier1.css');

test('the command center separates operational work, analytics and finance while retaining authenticated evidence',()=>{
 assert.match(workbench,/useState<'work'\|'insights'\|'finance'>\('work'\)/);
 assert.match(workbench,/const \[inspectorVisible,setInspectorVisible\]=useState\(false\)/);
 assert.match(workbench,/aria-expanded=\{narrow\?mobileInspectorOpen:inspectorVisible\}/);
 assert.ok(workbench.indexOf('id="cisne-view-insights"')<workbench.indexOf('id="cisne-view-work"'));
 assert.match(workbench,/onClick=\{\(\)=>setSurface\('work'\)\}/);
 assert.match(workbench,/role="tablist"/);
 for(const tab of ['cisne-view-work','cisne-view-insights','cisne-view-finance'])assert.ok(workbench.includes(tab));
 assert.match(workbench,/surface==='insights'&&/);
 assert.match(workbench,/surface==='finance'&&/);
 assert.match(workbench,/surface==='work'/);
 assert.match(workbench,/<EnterpriseOperationsAnalytics/);
 assert.match(workbench,/<EnterpriseFinancialAssurance/);
 assert.match(workbench,/fetch\('\/api\/enterprise\/operations\?'\+params/);
 assert.match(workbench,/fetch\('\/api\/orders\/'\+encodeURIComponent\(selectedId\)/);
 assert.doesNotMatch(workbench,/Math\.random|mockOrders|faker/);
});
test('worklist is legible, keyboard-operable, owner-scoped and does not mutate transactions',()=>{
 assert.match(workbench,/key:'evidence',title:'Evidências'/);
 assert.match(workbench,/row\.evidence\.executions/);
 assert.match(workbench,/row\.evidence\.measurements/);
 assert.match(workbench,/row\.evidence\.invoices/);
 assert.match(workbench,/activeKey=\{selectedId\}/);
 assert.match(workbench,/cisne-workstation-mobile-list/);
 assert.match(workbench,/onClick=\{\(\)=>inspectOrder\(row\)\}/);
 assert.match(workbench,/event\.key==='Escape'/);
 assert.match(workbench,/onOpenOrder\(selected\.id\)/);
 assert.match(grid,/activeKey\?:Key\|null/);
 assert.match(grid,/aria-selected=\{activeKey!=null/);
 assert.doesNotMatch(workbench,/method:\s*['"]POST['"]/);
});
test('responsive inspector is a scoped drawer, legacy shell and all business domains remain intact',()=>{
 assert.match(shell,/data-workspace=\{page === "Visão operacional"/);
 assert.match(layout,/enterprise-operations-tier1\.css/);
 assert.doesNotMatch(shell,/<EnterpriseGlobalDomainNav currentPage={page} navigate={navigate}\/>/);
 assert.match(read("app/components/enterprise/EnterpriseSidebar.tsx"),/aria-label="Módulos empresariais"/);
 const domainNav=read('app/components/enterprise/EnterpriseGlobalDomainNav.tsx');
 assert.match(domainNav,/aria-label="Domínios de negócio"/);
 assert.match(domainNav,/ERP Empresarial/);
 assert.doesNotMatch(css,/\.app\[data-workspace="operations"\]\[data-navigation="expanded"\][^\n]*\.cisne-enterprise-global-domains\s*\{\s*display\s*:\s*none/);
 assert.match(css,/max-width:1060px/);
 assert.match(css,/max-width:800px/);
 assert.match(css,/max-width:540px/);
 assert.match(css,/data-mobile-inspector="open"/);
 assert.match(css,/cisne-workstation-mobile-list/);
 assert.match(css,/forced-colors:active/);
 assert.match(css,/prefers-reduced-motion:reduce/);
 assert.match(workbench,/role=\{narrow&&mobileInspectorOpen\?'dialog'/);
 assert.match(workbench,/Comandos|Transições autorizadas/);
});
test('accounting exceptions stay visible on the work tab with no fabricated zeros',()=>{
 const ribbon=read('app/components/enterprise/EnterpriseAccountingExceptionRibbon.tsx');
 assert.match(workbench,/<EnterpriseAccountingExceptionRibbon revision={revision} onOpen=\{\(\)=>setSurface\('finance'\)\}/);
 assert.match(ribbon,/\/api\/accounting\/reconciliation/);
 assert.match(ribbon,/\/api\/accounting\/receipt-reconciliation/);
 assert.match(ribbon,/Promise\.allSettled/);
 assert.match(ribbon,/cache:'no-store',credentials:'same-origin'/);
 assert.match(ribbon,/Number\.isSafeInteger/);
 assert.match(ribbon,/===null\?'Faturas: indisponível'/);
 assert.doesNotMatch(ribbon,/faker|Math\.random|mockInvoices/);
});

test('Tier 1 connects 14-stage PostgreSQL journeys, exact dossier and owner-scoped audit to the object inspector',()=>{
 const journey=read('app/components/enterprise/EnterpriseProcessJourneyInspector.tsx');
 const audit=read('app/components/enterprise/EnterpriseOrderAuditTimeline.tsx');
 const auditRoute=read('app/api/orders/[id]/audit/route.ts');
 const dossiers=read('app/EnterpriseDossierWorkspace.tsx');
 assert.match(workbench,/<EnterpriseProcessJourneyInspector/);
 assert.match(workbench,/<EnterpriseOrderAuditTimeline/);
 assert.match(workbench,/navigate\('Dossiês empresariais',selected\.id\)/);
 assert.match(journey,/\/api\/enterprise\/journeys\//);
 assert.match(journey,/ownerScoped!==true/);
 assert.match(journey,/repeatable_read/);
 assert.match(journey,/onDossier\(orderId\)/);
 assert.match(dossiers,/initialOrderId/);
 assert.match(audit,/\/api\/orders\//);
 assert.match(audit,/correlationId/);
 assert.match(auditRoute,/REPEATABLE READ READ ONLY/);
 // The canonical service order can belong to the actor directly or be
 // tenant-shared with an explicitly verified owner. A stale string-only
 // assertion must not force removing the necessary tenant permission path.
 assert.match(auditRoute,/FROM service_orders o WHERE o\.id=\$1 AND \(/);
 assert.match(auditRoute,/o\.owner_id=\$2 OR EXISTS/);
 assert.match(auditRoute,/d\.identity_actor_id=\$2 AND d\.identity_state='verified'/);
 assert.match(auditRoute,/m\.tenant_id=n\.tenant_id AND m\.actor_id=\$2/);
 assert.match(auditRoute,/m\.role='owner' AND m\.status='active'/);
 assert.match(auditRoute,/t\.status='active'/);
 assert.match(auditRoute,/FROM field_measurement_events/);
 assert.doesNotMatch(workbench,/method:\s*['"]POST['"]/);
});
test('contextual transitions require a fresh authorized read and keep the existing transactional confirmation',()=>{
 const center=read('app/EnterpriseCommandCenter.tsx');
 assert.match(workbench,/onCommandOrder\?\.\(selected\.id,command\.id\)/);
 assert.match(center,/onCommandOrder=\{onCommandOrder\}/);
 assert.match(shell,/async function openAuthorizedContextCommand/);
 assert.match(shell,/fetch\('\/api\/orders\/'\+encodeURIComponent\(id\),\{cache:'no-store',credentials:'same-origin'\}\)/);
 assert.match(shell,/value\.order\.availableCommands\?\.find/);
 assert.match(shell,/command\(commandId,value\.order\)/);
 assert.match(shell,/navigate\('Ordens de serviço',id\)/);
 assert.match(workbench,/Nenhum comando é executado pelo inspetor/);
});

test('cross-module stage navigation preserves the selected OS for scoped views',()=>{
 const journey=read('app/components/enterprise/EnterpriseProcessJourneyInspector.tsx');
 const dossier=read('app/EnterpriseDossierWorkspace.tsx');
 assert.match(journey,/navigate\(stage\.module,\['Execução','Medições','Faturamento','Financeiro'\]/);
 assert.match(dossier,/navigate\(stage\.module,\['Execução','Medições','Faturamento','Financeiro'\]/);
 assert.match(shell,/setExecutionOrder\(name === "Execução" \? orderId : ""\)/);
 assert.match(shell,/setBusinessOrder\(\["Dossiês empresariais", "Medições", "Faturamento", "Financeiro"\]\.includes\(name\) \? orderId : ""\)/);
 assert.match(shell,/setBusinessOrder\(parsed\.objectId \?\? ""\)/);
 assert.match(shell,/if \(name === "Execução"\) setExecutionOrder\(parsed\.objectId \?\? ""\)/);
 assert.match(shell,/initialOrderId=\{businessOrder\|\|null\}/);
});

test('auditable evidence is consistent across dossier and operations; inspection is distinct from bulk selection',()=>{
 const dossier=read('app/EnterpriseDossierWorkspace.tsx');
 const smart=read('app/components/enterprise/EnterpriseSmartGrid.tsx');
 assert.match(dossier,/<EnterpriseOrderAuditTimeline key=\{detail\.order\.id\+'-'\+revision\}/);
 assert.match(dossier,/orderId=\{detail\.order\.id\}/);
 assert.match(smart,/OS em inspeção · nenhuma marcada/);
 assert.match(smart,/Nenhuma seleção em lote/);
});

test('deep links and browser history restore an owned OS filter for supported modules',()=>{
 assert.match(shell,/window\.addEventListener\("hashchange", route\)/);
 assert.match(shell,/window\.addEventListener\("popstate", route\)/);
 assert.match(shell,/setBusinessOrder\(parsed\.objectId \?\? ""\)/);
 assert.match(shell,/setExecutionOrder\(parsed\.objectId \?\? ""\)/);
 assert.match(shell,/setLinkedNumber\(1\)/);
 assert.match(shell,/key=\{businessOrder\|\|'dossier-list'\}/);
 assert.match(shell,/initialOrderId=\{businessOrder\|\|null\}/);
 assert.match(shell,/objectHash\(name, orderId \|\| undefined\)/);
});

test('the shared order context is authenticated and links all supported business domains',()=>{
 const ribbon=read('app/components/enterprise/EnterpriseOrderContextRibbon.tsx');
 assert.match(shell,/<EnterpriseOrderContextRibbon/);
 assert.match(shell,/page==="Execução"\?executionOrder:businessOrder/);
 assert.match(shell,/clear=\{\(\)=>navigate\(page\)\}/);
 assert.match(ribbon,/fetch\('\/api\/orders\/'\+encodeURIComponent\(orderId\)/);
 assert.match(ribbon,/credentials:'same-origin',cache:'no-store'/);
 assert.match(ribbon,/json\.order\?\.id!==orderId/);
 assert.match(ribbon,/typeof json\.order\.version!=='number'/);
 for(const businessModule of ['Dossiês empresariais','Execução','Medições','Faturamento','Financeiro'])
  assert.ok(ribbon.includes("'"+businessModule+"'"),'missing linked domain '+businessModule);
 assert.match(ribbon,/if\(!order\)return/);
 assert.doesNotMatch(ribbon,/method:\s*['"]POST['"]|mockOrder|Math\.random/);
});
