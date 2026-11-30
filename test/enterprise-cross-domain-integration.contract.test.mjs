import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('cross-domain costing ledger is additive, owner-scoped, event immutable and reversible',()=>{
 const migration=read('drizzle-pg/0028_enterprise_project_cost_allocations.sql');
 const manifest=read('scripts/migrate-postgres.mjs');
 const api=read('app/api/controlling/project-costs/route.ts');
 const ui=read('app/ProjectCostControlBoard.tsx');
 for(const s of ['enterprise_project_cost_allocations','CISNE_PROJECT_COST_OWNER_INVARIANT',
  'CISNE_PROJECT_COST_IMMUTABLE','CISNE_PROJECT_COST_REVERSAL_INVARIANT'])
  assert.ok(migration.includes(s),s);
 assert.ok(manifest.includes('0028_enterprise_project_cost_allocations'));
 for(const s of ['lockFinancePeriodScope','assertFinancePeriodOpen','COST_ALLOCATION_EXCEEDS_PAYABLE',
  'service_orders','payables','procurement_supplier_invoices','finance_audit_events'])
  assert.ok(api.includes(s),'source invariant '+s);
 for(const s of ['/api/controlling/project-costs','onOrder(selectedId)','action:\'allocate\'','action:\'reverse\''])
  assert.ok(ui.includes(s),'controller action '+s);
});
test('single enterprise exception inbox exposes real source modules without mutations',()=>{
 const route=read('app/api/enterprise/exceptions/route.ts');
 const ui=read('app/EnterpriseExceptionCenter.tsx');
 const center=read('app/EnterpriseCommandCenter.tsx');
 for(const s of ['READ ONLY','supplier_purchase_orders','service_orders',
  'measurements','invoices','accounting_invoice_links','receivables','payables','bank_statement_lines',
  'outstandingExpression','payableBalance','ctx!.actorId'])
  assert.ok(route.includes(s),'exception source '+s);
 assert.ok(!route.includes('export async function POST'));
 assert.ok(ui.includes('/api/enterprise/exceptions?'));
 assert.ok(ui.includes('onOpenOrder(x.orderId)'));
 assert.ok(center.includes('<EnterpriseExceptionCenter navigate={navigate} onOpenOrder={onOpenOrder}/>'));
});
test('transversal wave keeps compact financial shell and both controller contexts without hiding navigation',()=>{
 const overview=read('app/FinanceOverviewWorkspace.tsx');
 const layout=read('app/layout.tsx');
 const page=read('app/page.tsx');
 assert.ok(overview.includes("<ProjectCostControlBoard onOrder={onProjectOrder}"));
 assert.ok(overview.includes("<ControllingIncomeStatement onLedgerAccount={onLedgerAccount}"));
 assert.ok(page.includes("onProjectOrder={id=>navigate('Dossiês empresariais',id)}"));
 assert.ok(layout.includes('enterprise-project-costs.css'));
 assert.ok(layout.includes('enterprise-exceptions.css'));
 for(const cssPath of ['app/components/enterprise/enterprise-project-costs.css',
  'app/components/enterprise/enterprise-exceptions.css']){
  const css=read(cssPath);
  assert.ok(css.includes('max-width:540px'));
  let depth=0;
  for(const char of css){if(char==='{')depth++;if(char==='}')depth--;assert.ok(depth>=0);}
  assert.equal(depth,0);
 }
});

test('procurement P2P object navigates to owner-scoped AP and never fabricates bank/GL postings',()=>{
 const procurement=read('app/ProcurementWorkspace.tsx');
 const board=read('app/ProcureToPayDossierBoard.tsx');
 const payables=read('app/PayablesWorkspace.tsx');
 const page=read('app/page.tsx');
 const route=read('app/api/enterprise/procure-to-pay/[id]/route.ts');
 const source=read('lib/application/procure-to-pay-dossier.ts');
 assert.ok(procurement.includes("activeTab==='chain'"));
 assert.ok(procurement.includes('<ProcureToPayDossierBoard'));
 assert.ok(board.includes('/api/enterprise/procure-to-pay/'));
 assert.ok(board.includes('onOpenPayable(data.payableId!'));
 assert.ok(page.includes('setPayableDrilldown(id)'));
 assert.ok(payables.includes('initialPayableId'));
 for(const marker of ['REPEATABLE READ READ ONLY','po.owner_id=$2',
   'si.owner_id=$2','p.actor_id=$2',"e.kind='match'",'enterprise_project_cost_allocations'])
  assert.ok(source.includes(marker),'P2P tenant/evidence boundary missing: '+marker);
 assert.ok(route.includes('requestContext(request)'));
 assert.ok(route.includes('getProcureToPayDossier(context.actorId,id)'));
});

test('bidirectional native navigation preserves owned P2P document identifiers',()=>{
 const page=read('app/page.tsx'),ap=read('app/PayablesWorkspace.tsx');
 assert.ok(ap.includes('Abrir pedido original em Compras'));
 assert.ok(ap.includes('detail.source.procurement!.orderId'));
 assert.ok(page.includes('setProcurementDrilldown(id)'));
 assert.ok(page.includes('procurementDrilldown||mrpOrderId'));
 assert.ok(page.includes('initialPayableId={payableDrilldown}'));
});

test('P2P financial portfolio is an owner-scoped read-only worklist integrated with the compact controller',()=>{
 const route=read('app/api/enterprise/procure-to-pay/portfolio/route.ts');
 const board=read('app/EnterpriseProcureToPayPortfolio.tsx');
 const domain=read('lib/domain/procure-portfolio.mjs');
 const overview=read('app/FinanceOverviewWorkspace.tsx');
 const page=read('app/page.tsx');
 const layout=read('app/layout.tsx');
 for(const marker of ['REPEATABLE READ READ ONLY','ctx.actorId','po.owner_id=$1',
  'p.actor_id=$1','bank_reconciliation_events','procurement_supplier_invoices',
  'accounting_payable_links','enterprise_project_cost_allocations',
  'classifyProcurePortfolio','pageSize:25']){
  assert.ok(route.includes(marker),'P2P portfolio source gate: '+marker);
 }
 assert.ok(route.includes("status:z.enum(['all','draft','approved','received','cancelled'])"));
 assert.ok(!route.includes('export async function POST'));
 assert.ok(domain.includes('BigInt(raw)'));
 assert.ok(board.includes('/api/enterprise/procure-to-pay/portfolio?'));
 assert.ok(board.includes('onOpenOrder(item.id)'));
 assert.ok(overview.includes('<EnterpriseProcureToPayPortfolio onOpenOrder={onProcurementOrder}'));
 assert.ok(page.includes('setProcurementDrilldown(id)'));
 assert.ok(layout.includes('enterprise-procure-portfolio.css'));
 assert.ok(route.includes('assessProcureDeadlines'));
 assert.ok(route.includes('serializeProcurePortfolioCsv'));
 assert.ok(board.includes('Vencimento AP'));
 assert.ok(board.includes('Exportar página CSV'));
 assert.ok(board.includes('onOpenPayable(item.payableId!'));
 assert.ok(overview.includes('onOpenPayable={onProcurementPayable}'));
 assert.ok(page.includes("onProcurementPayable={id=>{navigate('Contas a pagar');setPayableDrilldown(id);}}"));
});

test('Tier 1 audit guards cross-owner P2P/stock/origin links and duplicate receivables',()=>{
 const rules=read('lib/application/enterprise-transaction-integrity.ts');
 for(const code of ['INVOICE_MULTIPLE_RECEIVABLES','PO_RECEIPT_LINE_ORIGIN_MISMATCH',
  'STOCK_RECEIPT_MOVEMENT_ORIGIN_MISMATCH','SUPPLIER_DOCUMENT_ORDER_OWNER_MISMATCH',
  'CRM_WON_WITHOUT_EXECUTABLE_COMMITMENT','PROJECT_COST_CROSS_OWNER_LINK'])
  assert.ok(rules.includes("code:'"+code+"'"),'missing integrity rule '+code);
 assert.ok(rules.includes('GROUP BY i.id HAVING count(*)>1'));
 assert.ok(rules.includes('l.order_id<>r.order_id OR l.item_id<>rl.item_id'));
 assert.ok(rules.includes('r.order_id IS DISTINCT FROM m.procurement_order_id'));
 assert.ok(rules.includes('po.supplier_id<>si.supplier_id'));
 assert.ok(rules.includes('WHERE i.measurement_id=m.id AND i.order_id=m.order_id'));
 assert.ok(rules.includes('line.id=b.line_id AND line.amount=s.amount'));
 assert.ok(rules.includes('bs.actor_id=o.owner_id'));
});

test('51 enterprise invariants include immutable cross-tenant cash, AP, fiscal and procurement line proof',()=>{
 const sql=read('lib/application/enterprise-transaction-integrity.ts');
 const codes=['AR_SETTLEMENT_CROSS_OWNER','AP_PAYMENT_CROSS_OWNER',
  'AR_REVERSAL_ORIGIN_MISMATCH','AP_REVERSAL_ORIGIN_MISMATCH',
  'PROJECT_COST_EXCEEDS_PAYABLE','SUPPLIER_INVOICE_LINE_WRONG_ORDER',
  'SUPPLIER_INVOICE_RECEIPT_WRONG_ORDER','FISCAL_DOCUMENT_CROSS_OWNER_ORIGIN'];
 for(const code of codes)assert.ok(sql.includes("code:'"+code+"'"),'missing owner-scoped invariant '+code);
 assert.ok(sql.includes('source.amount IS DISTINCT FROM s.amount'));
 assert.ok(sql.includes('pl.order_id IS DISTINCT FROM si.order_id'));
 assert.ok(sql.includes('pr.owner_id IS DISTINCT FROM si.owner_id'));
 assert.ok(sql.includes('f.receivable_id IS NOT NULL AND NOT EXISTS'));
 assert.equal([...sql.matchAll(/code:'[A-Z0-9_]+'/g)].length,51);
});
