import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const api=read('app/api/enterprise/operations/route.ts');
const workbench=read('app/EnterpriseOperationsWorkbench.tsx');
const command=read('app/EnterpriseCommandCenter.tsx');
const field=read('app/FieldServiceCockpit.tsx');
const page=read('app/page.tsx');
const css=read('app/components/enterprise/enterprise-operations-workbench.css');
const layout=read('app/layout.tsx');

test('operational API denies unowned objects and uses a repeatable-read snapshot',()=>{
 assert.match(api,/context=requestContext\(request\)/);
 assert.match(api,/o\.owner_id=\$1/);
 assert.doesNotMatch(api,/owner_id IS NULL OR/);
 assert.match(api,/BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY/);
 assert.match(api,/await client\.query\('COMMIT'\)/);
 assert.match(api,/client\?\.release\(\)/);
 assert.match(api,/max\(50\)/);
 assert.match(api,/pageSize<total/);
 assert.match(api,/postgres_owner_scoped_operations/);
 assert.match(api,/COUNT\(\*\) FILTER\(WHERE/);
 assert.match(api,/EXISTS \(SELECT 1 FROM measurements done/);
 assert.match(api,/COUNT\(\*\)::int AS total/);
 assert.match(api,/to_char\(CURRENT_DATE,'YYYY-MM-DD'\)/);
 assert.match(api,/pending\.id/);
 assert.match(api,/done\.status<>'cancelled'/);
 assert.match(api,/requires_measurement/);
});

test('center of operations is a real List Report with filtered/total distinction',()=>{
 assert.match(workbench,/fetch\('\/api\/enterprise\/operations\?'\+params/);
 assert.match(workbench,/cache:'no-store',credentials:'same-origin'/);
 assert.match(workbench,/useState<Queue>\(mode==='field'\?'executing':'all'\)/);
 assert.match(workbench,/const \[inspectorVisible,setInspectorVisible\]=useState\(false\)/);
 assert.match(workbench,/<EnterpriseSmartGrid viewId=\{'operations-'\+mode\}/);
 assert.match(workbench,/data\.pageInfo\.total/);
 assert.match(workbench,/summary\?\.total/);
 assert.match(workbench,/summary\?\.overdue/);
 assert.match(workbench,/summary\?\.unmeasured/);
 assert.match(workbench,/summary\?\.draft/);
 assert.match(workbench,/onClick=\{\(\)=>selectQueue\(item\.key\)\}/);
 assert.match(workbench,/aria-pressed=\{queue===item\.key\}/);
 assert.match(workbench,/Nenhum comando disponível no estado atual/);
 assert.doesNotMatch(workbench,/faker|mockOrders|Math\.random\(/i);
});

test('Object Page fetches owner-scoped detail and exposes only real allowed commands',()=>{
 assert.match(workbench,/fetch\('\/api\/orders\/'\+encodeURIComponent\(selectedId\)/);
 assert.match(workbench,/<EnterpriseObjectSummary type="Ordem de serviço"/);
 assert.match(workbench,/detail\.order\.availableCommands/);
 assert.match(workbench,/onClick=\{\(\)=>onOpenOrder\(selected\.id\)\}/);
 assert.match(workbench,/navigate\('Dossiês empresariais',selected\.id\)/);
 assert.match(workbench,/navigate\('Resource Planning Board'\)/);
 assert.match(workbench,/<EnterpriseOrderAuditTimeline/);
 assert.match(workbench,/onCommandOrder\?\.\(selected\.id,command\.id\)/);
 assert.doesNotMatch(workbench,/fetch\('\/api\/commands'\)|method:'POST'/);
});

test('Visão operacional and Field Service share enterprise source, without double chain on dashboard',()=>{
 assert.match(command,/<EnterpriseOperationsWorkbench navigate=\{navigate\}/);
 assert.match(field,/<EnterpriseOperationsWorkbench mode="field"/);
 assert.match(command,/showMap&&<div className="enterprise-command-navigation-content"/);
 assert.match(command,/<nav className="value-stream" aria-label="Jornada empresarial entre módulos">/);
 assert.match(page,/"Dossiês empresariais",\s*"Governança empresarial",\s*"Necessidades de serviço",\s*"Minha caixa de OS",\s*"Visão operacional",\s*\]\.includes\(page\)/);
 assert.match(page,/page === "Necessidades de serviço" \? \(\s*<ServiceNeedsWorkspace/);
 assert.match(page,/page === "Minha caixa de OS" \? \(\s*<ServiceNeedsWorkspace mode="inbox"/);
 assert.match(page,/\[\s*"Ordens de serviço",\s*"Execução",\s*"Medições"/);
 assert.ok(layout.includes('enterprise-operations-workbench.css'));
 assert.match(css,/\.enterprise-operations-body/);
 assert.match(css,/@media\(max-width:720px\)/);
 assert.match(css,/prefers-reduced-motion:reduce/);
 assert.match(css,/forced-colors:active/);
});

test('Tier 1 executive analytics are owner scoped and never invent financial values',()=>{
 const analytics=read('app/EnterpriseOperationsAnalytics.tsx');
 const financial=read('app/components/enterprise/EnterpriseFinancialAssurance.tsx');
 const menu=read('app/components/enterprise/EnterpriseGlobalDomainNav.tsx');
 const workspace=read('app/components/enterprise/enterprise-workbench.css');
 assert.match(api,/statusBreakdown/);
 assert.match(api,/dueBreakdown/);
 assert.match(api,/WHERE o\.owner_id=\$1/);
 assert.match(api,/BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY/);
 assert.match(api,/analytics:/);
 assert.match(workbench,/<EnterpriseOperationsAnalytics/);
 assert.match(workbench,/<EnterpriseFinancialAssurance/);
 assert.match(analytics,/statusBuckets/);
 assert.match(analytics,/dueBuckets/);
 assert.match(analytics,/navigate\('Financeiro'\)/);
 assert.doesNotMatch(analytics,/faker|Math\.random|mockOrders|R\$ 345|91,7%/i);
 assert.match(financial,/api\/finance\/workspace/);
 assert.match(financial,/api\/accounting\/reconciliation/);
 assert.match(financial,/api\/accounting\/receipt-reconciliation/);
 assert.match(financial,/Promise\.allSettled/);
 assert.match(financial,/BigInt\(scaled\)/);
 assert.match(menu,/currentPage=|currentPage:string/);
 assert.match(menu,/aria-current=/);
 assert.doesNotMatch(page,/EnterpriseGlobalDomainNav/);
 assert.match(read("app/components/enterprise/EnterpriseSidebar.tsx"),/aria-label="Módulos empresariais"/);
 assert.match(workspace,/\.cisne-enterprise-global-domains/);
});

test('legacy ownership and execution revisions are fail closed',()=>{
 const list=read('app/api/orders/route.ts');
 const execution=read('app/api/orders/[id]/execution/route.ts');
 const linked=read('lib/projections/operation.ts');
 const linkedDetail=read('app/api/operation/[kind]/[id]/route.ts');
 const fin=read('app/api/finance/workspace/route.ts');
 const commands=read('app/api/commands/route.ts');
 for(const file of [list,execution,linked,linkedDetail,fin,commands])
  assert.doesNotMatch(file,/owner_id IS NULL OR owner_id/);
 assert.match(execution,/VERSION_CONFLICT/);
 assert.match(execution,/NOT EXISTS \(SELECT 1 FROM execution_entries reversal/);
 assert.match(commands,/m\.id=\$1 AND o\.owner_id=\$2 FOR UPDATE/);
});

test('finance close exposes strict Tier 1 readiness and performance indexes are registered',()=>{
 const preflight=read('app/api/finance/periods/preflight/route.ts');
 const migration=read('drizzle-pg/0024_enterprise_owner_query_indexes.sql');
 const runner=read('scripts/migrate-postgres.mjs');
 assert.match(preflight,/tier1Readiness:/);
 assert.match(preflight,/unpostedCashEvents/);
 assert.match(preflight,/unpostedPayables/);
 assert.match(preflight,/unpostedPayablePayments/);
 assert.match(preflight,/ready:tier1Blockers\.length===0/);
 assert.match(migration,/CREATE INDEX IF NOT EXISTS cisne_orders_owner_status_due_idx/);
 assert.match(migration,/CREATE INDEX IF NOT EXISTS cisne_journal_actor_effective_idx/);
 assert.match(runner,/0024_enterprise_owner_query_indexes/);
});

test('close readiness runs only after an operator click, uses live accounting preflight and never closes periods',()=>{
 const close=read('app/components/enterprise/EnterpriseCloseReadiness.tsx');
 const panel=read('app/components/enterprise/EnterpriseFinancialAssurance.tsx');
 assert.match(panel,/<EnterpriseCloseReadiness navigate=\{navigate\}\/>/);
 assert.match(close,/async function run\(\)/);
 assert.match(close,/onClick=\{\(\)=>void run\(\)\}/);
 assert.match(close,/\/api\/finance\/periods\/preflight/);
 assert.match(close,/tier1Readiness\.blockers/);
 assert.match(close,/role="alert"/);
 assert.match(close,/navigate\('Fechamentos'\)/);
 assert.doesNotMatch(close,/\/api\/finance\/periods\/close|method:\s*['"]POST['"]/);
});
test('Postgres-only workflow enforces the complete current migration ledger including 0024',()=>{
 const migrator=read('scripts/migrate-postgres.mjs');
 const workflow=read('.github/workflows/postgres-only-integration.yml');
 // The historical 0024 migration must remain in the canonical manifest. CI
 // validates the entire manifest dynamically; it need not duplicate its IDs.
 assert.match(migrator,/id: '0024_enterprise_owner_query_indexes'/);
 assert.match(workflow,/readFileSync\('scripts\/migrate-postgres\.mjs'/);
 assert.match(workflow,/source\.matchAll/);
 assert.match(workflow,/new Set\(ids\)\.size!==ids\.length/);
 assert.match(workflow,/existsSync\('drizzle-pg\/'/);
 assert.match(workflow,/r\.rows\.length !== expected\.length/);
 assert.match(workflow,/r\.rows\.some\(x => x\.n !== 1\)/);
 assert.match(workflow,/NO_GO:ACTUAL_POSTGRES_MIGRATION_LEDGER_MISMATCH/);
});
test('D1 cutover parity admits only empty audited cost-center dimensions and retains drift blocking',()=>{
 const sql=read('drizzle-pg/0051_accounting_cost_centers.sql');
 const checker=read('scripts/verify-postgres-cutover.mjs');
 assert.match(sql,/ALTER TABLE journal_lines ADD COLUMN cost_center_id text/);
 assert.match(checker,/\['journal_lines', \['cost_center_id'\]\]/);
 assert.match(checker,/baselineCols\.some\(c => !cols\.includes\(c\)\)/);
 assert.match(checker,/actualExtra\.join\(','\) !== \[\.\.\.approvedExtra\]\.sort\(\)\.join\(','\)/);
 assert.match(checker,/if \(populated\.rowCount\)/);
 assert.match(checker,/if \(discrepancies\)/);
});

test('finance cards derive values from a single read-only repeatable-read PostgreSQL transaction',()=>{
 const finance=read('app/api/finance/workspace/route.ts');
 assert.match(finance,/db\.batch\(\[/);
 assert.match(finance,/SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY/);
 assert.match(finance,/results\[index\+1\]/);
 assert.match(finance,/WHERE o\.owner_id=\?/);
 assert.match(finance,/WHERE p\.actor_id=\?/);
 assert.doesNotMatch(finance,/Math\.random|faker|mockBalance/);
});


test('reference overview labels its counters accurately and verifies monetary evidence before display',()=>{
 const ui=read('app/CisneReferenceHome.tsx');
 const guard=read('lib/ui/overview-evidence.ts');
 for(const token of ['Carteira de ordens de serviço','OS planejadas / autorizadas','Medições pendentes','Planejadas / autorizadas','Valor não disponível nesta consulta'])
  assert.ok(ui.includes(token),token);
 assert.doesNotMatch(ui,/<h2>Ordens em andamento/);
 for(const token of ['isTrustedOperationsResponse(body)','isTrustedFinanceSnapshot(payload)','isCertifiedReceivableMetric(metric,id)',"setLoading(true);setError('');setData(null)"])
  assert.ok(ui.includes(token),token);
 assert.match(guard,/receivables\.persistedSettlementLedger\.v1/);
 assert.match(guard,/postgres_owner_scoped_operations/);
 assert.doesNotMatch(ui,/mockOrders|Math\.random|faker/);
});

test('CISNE cycle stage aggregates are backed by verified owner-scoped PostgreSQL evidence',()=>{
 const api=read('app/api/finance/workspace/route.ts');
 const ui=read('app/CisneReferenceHome.tsx');
 const guard=read('lib/ui/overview-evidence.ts');
 for(const [id,authority] of [
  ['billing.invoiced','billing.persistedInvoiceLedger.v1'],
  ['receivables.settled','receivables.persistedSettlementLedger.v1'],
  ['accounting.invoices.posted','accounting.verifiedInvoiceJournal.v1'],
  ['finance.period.closed','finance.persistedPeriodCloses.v1']]){
  assert.ok(api.includes(id),'missing persisted stage '+id);
  assert.ok(api.includes(authority),'no authoritative source '+authority);
  assert.ok(guard.includes(id),'missing client guard '+id);
 }
 for(const token of ["FROM invoices i JOIN service_orders o ON o.id=i.order_id",
   "WHERE o.owner_id=?", "s.actor_id=?", "undo.reverses_id=s.id",
   "l.actor_id=o.owner_id AND l.amount=i.amount", "j.status='posted'",
   "j.reversal_of IS NULL", "undo.reversal_of=j.id",
   "SUM(jl.debit)", "SUM(jl.credit)", "FROM finance_period_closes p",
   "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
   "FINANCE_DASHBOARD_PROJECTION_INVALID"])
  assert.ok(api.includes(token),'missing finance invariant '+token);
 for(const token of ['financialValue(invoiced)','financialValue(settled)',
   'financialValue(posted)','isCertifiedClosedPeriodMetric(closeCandidate)',
   'navigate(stageModule(stage.key))','Sem fechamento integral registrado'])
  assert.ok(ui.includes(token),'missing dashboard integration '+token);
 assert.ok(!ui.includes("{label:'Faturamento',key:null}"));
 assert.ok(!ui.includes("{label:'Baixas',key:null}"));
 assert.ok(!ui.includes("{label:'Contabilizado',key:null}"));
 assert.doesNotMatch(api,/Math.random|faker|mockBalance/);
});
