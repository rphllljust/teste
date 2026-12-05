import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const board=read('app/ResourcePlanningBoard.tsx');
const analytics=read('app/components/enterprise/ResourcePlanningAnalytics.tsx');
const css=read('app/components/enterprise/cisne-reference-shell-exact.css');

test('Resource Planning uses the original reference analytical workbench rather than a calendar as its landing view',()=>{
 for(const name of ['Resource Planning Board','Exportar','Novo registro','<ResourcePlanningAnalytics','hidden={planningTab!=="calendar"}'])
  assert.ok(board.includes(name),'Missing landing-page structure: '+name);
 for(const name of ['Taxa de alocação','Conflitos de agenda','Horas livres','Ordens sem equipe',
  'className="planning-summary"','className="planning-reference-tabs"','className="planning-analytical-table"','Alocação em {month}'])
  assert.ok(analytics.includes(name),'Reference template mismatch: '+name);
 assert.ok(board.indexOf('<ResourcePlanningAnalytics')<board.indexOf('className="planning-ledger-note"'));
});
test('real query state and data limitations block fabricated KPI claims',()=>{
 assert.match(board,/const consultationReady=!loading&&readSucceeded/);
 assert.match(board,/setReadSucceeded\(true\)/);
 assert.match(analytics,/const complete=ready&&!limited/);
 assert.match(analytics,/rate===null\?"—":rate\+"%"/);
 assert.match(analytics,/eligibleWithoutTeam===null\?"—"/);
 assert.match(analytics,/Conflitos de agenda<\/small><strong>—<\/strong>/);
 assert.match(analytics,/Horas livres<\/small><strong>—<\/strong>/);
 assert.match(analytics,/!ready\?<tr><td colSpan=\{5\}/);
 assert.match(analytics,/Sem jornada cadastrada/);
 assert.doesNotMatch(analytics,/OS-2638|Paulo Ribeiro|87%|412 h|Math\.random/);
});
test('production scheduling and transaction handlers remain available in detailed view',()=>{
 for(const fragment of ['void release(a)','onOpenOrder(a.orderId)','setAllocationPage(p=>p+1)',
 'setWeek(currentWeek())','onNavigate("Profissionais")','onNavigate("Frota e ativos")',
 'fetch("/api/resources/allocations",','command:"release"','Conflitos retornam HTTP 409'])
 assert.ok(board.includes(fragment),'Missing actual transaction: '+fragment);
 assert.match(board,/return <section className="erp-experience-page planning-board enterprise-scheduling-workspace"/);
 assert.match(analytics,/onTabChange\(option\.value\)/);
 assert.match(css,/\.planning-board \.planning-analytical-workspace>\.planning-summary\{/);
 assert.match(css,/\.planning-board \.planning-analytical-table th\{/);
 assert.match(css,/\.planning-board \.planning-operational-details\[hidden\]\{display:none!important\}/);
 assert.equal((css.match(/\{/g)||[]).length,(css.match(/\}/g)||[]).length);
});
