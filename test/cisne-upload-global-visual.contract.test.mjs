import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const layout=read('app/layout.tsx');
const shell=read('app/page.tsx');
const home=read('app/CisneReferenceHome.tsx');
const css=read('app/components/enterprise/cisne-reference-global-finish.css');
const domain=read('app/CisneReferenceDomainFrame.tsx');
const navigation=read('app/components/enterprise/enterprise-workbench.css');
const catalog=read('lib/navigation/catalog.ts');

test('uploaded reference is completed as the final visual layer globally',()=>{
  assert.match(layout,/cisne-reference-domain-frame\.css";\s*import "\.\/components\/enterprise\/cisne-reference-global-finish\.css"/);
  assert.match(shell,/className="app" data-layout-system="tier1"/);
  assert.match(shell,/<CisneReferenceDomainFrame page=\{page\}/);
  assert.match(domain,/\{children\}/);
  assert.match(css,/#cisne-reference-domain/);
  assert.match(css,/#cisne-reference-home/);
  assert.match(css,/--cisne-tier1-navigation:\s*252px/);
  assert.match(css,/--cisne-tier1-content-max:\s*1680px/);
  assert.equal((css.match(/\{/g)||[]).length,(css.match(/\}/g)||[]).length);
});
test('reference removes the horizontal domain bar but keeps the real sidebar',()=>{
 assert.doesNotMatch(shell,/<EnterpriseGlobalDomainNav currentPage=/);
 const sidebar=read('app/components/enterprise/EnterpriseSidebar.tsx');
 assert.match(sidebar,/aria-label="Módulos empresariais"/);
 assert.match(sidebar,/href="\/approvals"/);
 for(const module of ['CRM e Vendas','Compras','Medições','Faturamento','Contas a pagar','Contabilidade'])
   assert.ok(catalog.includes('"'+module+'"'),module+' remains navigable');
});
test('governance panel is closed by default but can be opened with a keyboard-accessible button',()=>{
  assert.match(home,/const \[governanceOpen,setGovernanceOpen\]=useState\(false\)/);
  assert.match(home,/aria-expanded=\{governanceOpen\}/);
  assert.match(home,/aria-controls="cisne-reference-governance"/);
  assert.match(home,/\{governanceOpen&&<aside id="cisne-reference-governance"/);
  assert.match(css,/\.cisne-reference-grid\.is-governance-open/);
  assert.match(home,/if\(!governanceOpen\)return;/);
});
test('neither global skin nor dashboard replaces tenant-scoped APIs or transactional modules with fixtures',()=>{
  assert.match(home,/fetch\('\/api\/enterprise\/operations\?'/);
  assert.match(home,/fetch\('\/api\/enterprise\/exceptions\?'/);
  assert.match(home,/credentials:'same-origin',cache:'no-store'/);
  assert.match(shell,/<CRMWorkspace/);
  assert.match(shell,/<ProcurementWorkspace/);
  for(const sample of ['OS-2641','Carla Nunes','Construtora Rio Madeira','const MOD=','const OS=']){
    assert.ok(!css.includes(sample),'Fixture entered production stylesheet: '+sample);
    assert.ok(!domain.includes(sample),'Fixture entered production layout: '+sample);
  }
});
