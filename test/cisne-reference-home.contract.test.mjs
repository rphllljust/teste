import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const sample=read('public/cisne-erp-layout-exato.html');
const originalCss=sample.match(/<style>([\s\S]*?)<\/style>/)?.[1];
const liveCss=read('app/components/enterprise/cisne-reference-exact.css');
const home=read('app/CisneReferenceHome.tsx');
const center=read('app/EnterpriseCommandCenter.tsx');
const shell=read('app/page.tsx');
const layout=read('app/layout.tsx');

test('the main dashboard uses the verbatim HTML reference CSS in a scope',()=>{
 assert.ok(originalCss&&originalCss.length>10000,'Original reference CSS missing');
 assert.ok(liveCss.includes('@scope (#cisne-reference-home)'));
 assert.ok(liveCss.includes(originalCss),'Visual CSS must match the source exactly');
 for(const selector of ['className="page"','className="hd"','className="flow"','className="stages"','className="kpis"','className="grid"','className="card"','className="tabs"','className="tools"','className="tw"','className="tf"']){
  assert.ok(home.includes(selector),'Reference visual section not implemented: '+selector);
 }
 assert.match(layout,/import "\.\/components\/enterprise\/cisne-reference-exact\.css";/);
 assert.match(center,/<CisneReferenceHome navigate=\{navigate\}/);
 assert.match(shell,/className="app" data-layout-system="tier1"/);
});

test('only authenticated server evidence is used, without sample values',()=>{
 assert.match(home,/fetch\('\/api\/enterprise\/operations\?'\+params/);
 assert.match(home,/fetch\('\/api\/enterprise\/exceptions\?'/);
 assert.match(home,/credentials:'same-origin',cache:'no-store'/);
 assert.match(home,/source!=='postgres_owner_scoped_operations'/);
 assert.match(home,/response\.ok/);
 assert.match(home,/value===undefined\?'—'/);
 assert.match(home,/Nenhuma ordem encontrada/);
 assert.match(home,/fetch\('\/api\/finance\/workspace'/);
 assert.match(home,/verifiedFinance\('receivables\.outstanding'\)/);
 assert.match(home,/verifiedFinance\('receivables\.overdue'\)/);
 assert.match(home,/metric\?\.status==='available'/);
 assert.match(home,/financialValue\(overdueReceivables\)/);
 assert.match(home,/Sem série histórica verificada/);
 assert.match(home,/Aguardando consulta/);
 assert.match(home,/Sem agregado financeiro disponível/);
 assert.doesNotMatch(home,/OS-26\d\d|Carla Nunes|R\$ 6,82|Telecom Amazônia Oeste|Math\.random|faker|mockOrders|const MOD=|const OS=/);
});

test('existing operational features, commands and business navigation survive the new skin',()=>{
 assert.match(center,/showAdvanced&&<section/);
 assert.match(center,/<EnterpriseOperationsWorkbench navigate=\{navigate\}/);
 assert.match(center,/<EnterpriseExceptionCenter navigate=\{navigate\}/);
 assert.match(home,/onClick=\{onCreate\}/);
 assert.match(home,/className="cisne-overview-more"/);
 assert.match(home,/onClick=\{onShowAdvanced\}/);
 assert.match(home,/setGovernanceOpen\(value=>!value\)/);
 assert.match(home,/onOpenOrder\(o\.id\)/);
 assert.match(home,/onClick=\{\(\)=>setPage\(value=>value\+1\)\}/);
 assert.match(home,/role="tablist"/);
 assert.match(home,/aria-selected=\{queue===cat\.key\}/);
 assert.match(home,/onKeyDown=\{e=>/);
 assert.match(home,/controller|AbortController/);
 assert.match(shell,/<EnterpriseSidebar groups=\{modules\}/);
});
