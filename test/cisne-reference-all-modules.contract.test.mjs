import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const css=read('app/components/enterprise/cisne-reference-all-modules.css');
const app=read('app/page.tsx');
const layout=read('app/layout.tsx');
const nav=read('lib/navigation/catalog.ts');
const homeCss=read('app/components/enterprise/cisne-reference-exact.css');

test('reference design is loaded after all existing ERP styles for every operational domain',()=>{
 assert.match(layout,/import "\.\/components\/enterprise\/cisne-reference-exact\.css";\s*import "\.\/components\/enterprise\/cisne-reference-all-modules\.css";/);
 assert.match(app,/className=\{\(isWork \? "operational-workspace" : "business-workspace"\) \+ " cisne-reference-main"\}/);
 assert.match(css,/\.app\[data-layout-system="tier1"\]:not\(\[data-workspace="operations"\]\)/);
 assert.match(css,/\.main > main\.cisne-reference-main/);
 assert.match(homeCss,/@scope \(#cisne-reference-home\)/);
});

test('the same reference palette is used for CRM, purchase, resources, finance, accounting and governance',()=>{
 for(const color of ['#f3f4f1','#fff','#f8f9f6','#1a2a2c','#657579','#e2e6e2','#0a7c80','#e4f1ef'])
  assert.ok(css.includes(color),'Missing source color '+color);
 for(const root of [
  '.cisne-crm-metrics','.cisne-crm-toolbar','.cisne-crm-table',
  '.finance-tier1-metric-grid','.finance-tier1-worklist',
  '.procurement-queue','.procurement-object','.procurement-strip',
  '.inventory-queue','.inventory-object','.inventory-strip',
  '.enterprise-dossier','.enterprise-work-queue',
  '.worklist','.enterprise-kpi-card','.enterprise-smart-scroll','.table-wrap',
  '.enterprise-object-detail','.modal','.drawer',
  '.cisne-crm-heading','.enterprise-page-header',
  '.enterprise-data-grid','.enterprise-operations-indicators',
 ]){
  assert.ok(css.includes(root),'Module visual selector not covered: '+root);
 }
 for(const moduleName of ['CRM e Vendas','Clientes e propostas','Contratos','Propostas e PO',
 'Compras','Estoque e compras','Frota e ativos','Profissionais','Financeiro',
 'Contas a pagar','Contabilidade','Razão contábil','Fiscal e tributos','Medições',
 'Faturamento','Execução','Dossiês empresariais','Governança empresarial']){
  assert.ok(nav.includes('"'+moduleName+'"'),'Missing existing business module: '+moduleName);
 }
});

test('design layer cannot replace APIs, routes, real data or transactional rules',()=>{
 assert.doesNotMatch(css,/OS-26\d\d|Construtora Rio Madeira|Carla Nunes|R\$ 6,82|mockOrders|const OS=|const MOD=/);
 assert.doesNotMatch(css,/display\s*:\s*none\s*;.*\.worklist/s);
 assert.match(app,/<CRMWorkspace/);
 assert.match(app,/<ProcurementWorkspace/);
 assert.match(app,/<AccountingWorkspace/);
 assert.match(app,/<FinanceOverviewWorkspace/);
 assert.match(app,/<EnterpriseSidebar groups=\{modules\}/);
 assert.match(css,/@media\(max-width:800px\)/);
 assert.match(css,/@media\(forced-colors:active\)/);
 assert.match(css,/@media\(prefers-reduced-motion:reduce\)/);
});

test('reference stylesheet has balanced declarations and preserves layout variants',()=>{
 assert.equal((css.match(/\{/g)||[]).length,(css.match(/\}/g)||[]).length);
 assert.match(css,/grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
 assert.match(css,/grid-template-columns:repeat\(5,minmax\(0,1fr\)\)/);
 assert.match(css,/\.cisne-reference-main :is\(\.primary,\.secondary,\.enterprise-button,\.btn\)/);
 assert.match(css,/\.cisne-reference-main :is\(\s*\.tabs,\.cisne-crm-tabs/);
});
