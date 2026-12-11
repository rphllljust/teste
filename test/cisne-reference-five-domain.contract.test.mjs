import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const docs=read('app/EnterpriseDossierWorkspace.tsx');
const needs=read('app/ServiceNeedsWorkspace.tsx');
const finance=read('app/FinanceOverviewWorkspace.tsx');
const mrp=read('app/MRPWorkspace.tsx');
const operations=read('app/EnterpriseOperationsWorkbench.tsx');
const css=read('app/components/enterprise/cisne-reference-shell-exact.css');
test('Dossiers preserves fail-closed access without duplicating the ERP login',()=>{
 assert.match(docs,/needsAuth&&<div className="enterprise-dossier-auth" role="status"/);
 assert.match(docs,/HmlSessionRequired/);
 assert.match(docs,/if\(cause instanceof HmlSessionRequired\)setNeedsAuth\(true\)/);
 assert.doesNotMatch(docs,/name="passphrase"|loginHml|cisne-dossier-auth-disclosure/);
 assert.match(docs,/pageMetric\(executing\)/);
 assert.match(docs,/pageMetric\(measured\)/);
});
test('Service Needs filters only the page already authorized by the server',()=>{
 assert.match(needs,/useState<'all'\|'unlinked'\|'linked'\|'released'>\('all'\)/);
 assert.match(needs,/className="cisne-needs-reference-tabs"/);
 assert.match(needs,/items\.filter\(n=>needView==='all'/);
 assert.match(needs,/tenantReadState==='authentication'/);
 assert.match(needs,/tenantReadState==='failure'/);
});
test('Finance overview puts real metric strip above shortcuts and preserves drilldown',()=>{
 assert.ok(finance.indexOf('className="finance-tier1-metric-grid"')<finance.indexOf('className="finance-compact-commands"'));
 assert.match(finance,/onDrilldown\(m\.drilldown\)/);
 assert.match(finance,/className="finance-compact-toolbar-actions"/);
 assert.match(finance,/verifiedPortfolioSum/);
});
test('Material planning uses one header with actual actions and verified status tabs',()=>{
 assert.equal((mrp.match(/<EnterprisePageHeader/g)||[]).length,1);
 assert.doesNotMatch(mrp,/<header className="mrp-header">/);
 assert.match(mrp,/className="cisne-mrp-reference-kpis"/);
 assert.match(mrp,/className="cisne-mrp-reference-tabs"/);
 assert.match(mrp,/onClick=\{\(\) => void runPlanning\(\)\}/);
 assert.match(mrp,/onClick=\{\(\) => void decide\(rec, 'approve'\)\}/);
});
test('Operations cockpit prioritizes real KPI band without losing authenticated worklists',()=>{
 assert.ok(operations.indexOf('className="enterprise-operations-indicators"')<operations.indexOf('className="enterprise-operations-assurance"'));
 assert.match(operations,/onClick=\{\(\)=>selectQueue\(item\.key\)\}/);
 assert.match(operations,/EnterpriseOperationsAnalytics/);
 assert.match(operations,/EnterpriseSmartGrid/);
});
test('single scoped CSS cascade covers all five surfaces',()=>{
 for(const suffix of ['enterprise-dossier-reference>.enterprise-dossier-metrics','enterprise-governance-embedded>.cisne-needs-kpi-band','finance-tier1-control-tower .finance-tier1-metric-grid','mrp-workspace>.cisne-mrp-reference-kpis','enterprise-operations-workbench>.enterprise-operations-indicators']){
  assert.ok(css.includes(suffix),'missing shared enterprise style '+suffix);
 }
 assert.equal((css.match(/\{/g)||[]).length,(css.match(/\}/g)||[]).length);
});
