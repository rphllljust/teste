import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const frame=read('app/CisneReferenceDomainFrame.tsx');
const app=read('app/page.tsx');
const css=read('app/components/enterprise/cisne-reference-domain-frame.css');
const referenceCss=read('app/components/enterprise/cisne-reference-exact.css');
const enterpriseBand=read('app/components/enterprise/enterprise-workbench.css');
const layout=read('app/layout.tsx');
const catalog=read('lib/navigation/catalog.ts');

test('every real module, not only Visão operacional, has the same HTML reference page structure',()=>{
 assert.match(app,/import CisneReferenceDomainFrame from "\.\/CisneReferenceDomainFrame"/);
 assert.match(app,/<CisneReferenceDomainFrame page=\{page\}/);
 assert.match(app,/<\/CisneReferenceDomainFrame>/);
 assert.match(frame,/page==='Visão operacional'/);
 assert.doesNotMatch(frame,/cisne-reference-domain-header|<h1>|<h2>/,
  'O clone não pode desenhar título duplicado em cada módulo');
 assert.doesNotMatch(frame,/<nav className="cisne-reference-domain-tabs tabs"/,
  'O clone não deve duplicar as abas existentes dos módulos');
 assert.match(app,/<EnterpriseSidebar groups=\{modules\}/,
  'A navegação real permanece no menu lateral ERP');
 assert.match(frame,/className="cisne-reference-domain-workarea"/);
 assert.match(frame,/\{children\}/);
 assert.match(app,/<EnterpriseGlobalDomainNav currentPage=\{page\}/,
  'A navegação original continua funcional e única');
 assert.doesNotMatch(frame,/cisne-reference-domain-bottom|Voltar à visão operacional/,
  'O clone não deve duplicar rodapé e navegação do sistema');
 assert.match(app,/<EnterpriseGlobalDomainNav currentPage=\{page\}/,
  'A navegação original deve continuar acessível');
 assert.match(catalog,/moduleGroups:/);
 assert.match(layout,/import "\.\/components\/enterprise\/cisne-reference-domain-frame\.css"/);
});

test('real workspaces and actions are not replaced with HTML fixtures',()=>{
 for(const workspace of ['CRMWorkspace','ClientsWorkspace','ProposalsWorkspace','ContractsWorkspace','ProcurementWorkspace','InventoryWorkspace','FinanceOverviewWorkspace','AccountingWorkspace','EnterpriseCommandCenter']){
  assert.ok(app.includes('<'+workspace)||app.includes(workspace+' '),'Real module missing: '+workspace);
 }
 for(const token of ['OS-2641','Carla Nunes','Construtora Rio Madeira','Math.random','const MOD=','const OS=']){
  assert.ok(!frame.includes(token),'The frame uses demonstration data: '+token);
  assert.ok(!css.includes(token),'The frame style includes mock data: '+token);
 }
 assert.match(frame,/\{children\}/);
 assert.match(css,/\.cisne-reference-domain-workarea/);
 assert.match(css,/\.inventory-command-center/);
 assert.match(css,/\.cisne-crm-tabs/);
 assert.match(css,/\.finance-tier1-metric-grid/);
 assert.match(css,/\.procurement-object/);
});

test('new frame visual CSS is valid and is loaded last, with responsive and accessibility support',()=>{
 assert.equal((css.match(/\{/g)||[]).length,(css.match(/\}/g)||[]).length);
 assert.match(layout,/import "\.\/components\/enterprise\/cisne-reference-all-modules\.css";\s*import "\.\/components\/enterprise\/cisne-reference-domain-frame\.css";/);
 assert.match(css,/#cisne-reference-domain \.cisne-reference-domain-workarea \.enterprise-page-header-copy/,
  'Os títulos originais dos workspaces precisam permanecer visíveis');
 assert.doesNotMatch(css,/> \.enterprise-page-header-copy \{display:none;\}/,
  'O CSS não pode ocultar o cabeçalho real do módulo');
 assert.match(css,/#cisne-reference-domain \.cisne-crm > \.cisne-crm-heading > div:first-child \{\s*display:block;/,
  'O título do CRM deve permanecer visível');
 assert.match(css,/#cisne-reference-domain \.cisne-reference-domain-workarea/,
  'O CSS deve cobrir a área de conteúdo sem barra duplicada');
 assert.doesNotMatch(css,/cisne-reference-domain-tabs/,
  'Nenhuma regra visual órfã pode manter a faixa redundante');
 assert.doesNotMatch(css,/cisne-reference-domain-bottom/,
  'Nenhuma regra órfã pode manter a barra inferior redundante');
 assert.doesNotMatch(referenceCss,/\.cisne-enterprise-global-domains\s*\{\s*display\s*:\s*none\s*;?/,
  'A barra azul global não pode estar escondida');
 assert.match(enterpriseBand,/\.cisne-enterprise-global-domains\{display:flex/,
  'A navegação corporativa azul original deve permanecer ativa');
 assert.match(css,/@media\(max-width:820px\)/);
 assert.match(css,/@media\(prefers-reduced-motion:reduce\)/);
 assert.match(css,/@media\(forced-colors:active\)/);
});
