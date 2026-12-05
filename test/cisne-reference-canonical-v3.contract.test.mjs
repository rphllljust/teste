import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const html=read('public/cisne-erp-layout-exato.html');
const css=read('app/components/enterprise/cisne-reference-canonical-v3.css');
const cash=read('app/CashFlowWorkspace.tsx');
test('canonical styling uses the FINAL effective reference rules rather than the overwritten initial layer',()=>{
 const style=html.split('<style>')[1].split('</style>')[0];
 const final=style.slice(style.lastIndexOf(':root{--bg:#f3f4f1'));
 assert.ok(final.length>500,'final override layer is required');
 for(const token of ['--bg:#f3f4f1','--sf:#fff','--sf2:#f8f9f6','--tx:#1a2a2c','--mu:#657579','--ln:#e2e6e2','--ac:#0a7c80']){
  assert.ok(html.includes(token),'Original reference is missing '+token);
  assert.ok(css.includes(token),'Frontend does not implement '+token);
 }
 assert.match(html,/\.page\{padding:26px 28px 40px;max-width:1680px;margin:auto\}/);
 assert.match(final,/\.hd h1\{font-size:32px;font-weight:500/);
 assert.match(css,/#cisne-reference-home \.hd h1\{font-size:32px/);
 assert.match(final,/\.card,\.flow,\.kpis\{border-radius:14px\}/);
 assert.match(css,/--cisne-tier1-page-heading:32px/);
 assert.match(css,/--cisne-tier1-card-radius:14px/);
 assert.match(css,/--cisne-tier1-row:56px/);
 assert.equal((css.match(/\{/g)||[]).length,(css.match(/\}/g)||[]).length);
});
test('domain modules use header, data metrics, and worklist as distinct structural levels',()=>{
 for(const file of ['TreasuryWorkspace','PayablesWorkspace','BankReconciliationWorkspace','FiscalWorkspace','LedgerWorkspace','AccountingWorkspace','CloseCenterWorkspace','CollectionsWorkspace','PaymentRunsWorkspace']){
  const src=read('app/'+file+'.tsx');
  assert.ok(src.includes('return <div className="cisne-reference-modular-workspace"><EnterprisePageHeader'),file+' missing reference header');
  assert.ok(src.includes('cisne-ref-inner-worklist'),file+' missing real worklist');
  assert.ok(!src.includes('className="list-title"'),file+' retains duplicated worklist heading');
 }
 assert.match(read('app/TreasuryWorkspace.tsx'),/data\.pageInfo\.total/);
 assert.match(read('app/TreasuryWorkspace.tsx'),/data\.items\.filter/);
 assert.match(read('app/PayablesWorkspace.tsx'),/data\?\.aggregates\.length/);
 assert.match(read('app/layout.tsx'),/cisne-reference-canonical-v3\.css/);
});
test('cash-flow visual matches reference chart while sourcing every bar from persisted projections',()=>{
 assert.match(html,/function cash\(\)/);
 assert.match(cash,/function aggregateWeeks\(items:Flow\[\]\)/);
 assert.match(cash,/readApiJson<Result>/);
 assert.match(cash,/\/api\/finance\/cash-flow\?/);
 assert.match(cash,/weekly\.map\(\(row,i\)=>/);
 assert.match(cash,/<svg viewBox=/);
 assert.match(cash,/className="cisne-cash-bar-in"/);
 assert.match(cash,/className="cisne-cash-bar-out"/);
 assert.match(cash,/className="cisne-cash-net-line"/);
 assert.match(cash,/CashFlowScenarioWorkbench rows=\{data.items\}/);
 assert.match(cash,/mode=\{authRequired\?'authentication':'failure'\}/);
 assert.doesNotMatch(cash,/OS-2641|Carla Nunes|Construtora Rio Madeira|Math\.random|fakeData|mockData/);
});
