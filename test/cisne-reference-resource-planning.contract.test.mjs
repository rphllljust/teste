import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const board=read('app/ResourcePlanningBoard.tsx');
const css=read('app/components/enterprise/cisne-reference-shell-exact.css');
test('Reference planning keeps one header, KPI strip and real navigation',()=>{
 for(const part of ['<EnterprisePageHeader','className="planning-summary"','className="planning-reference-tabs"','id="planning-calendar"','id="planning-allocations"','id="planning-orders"'])
  assert.ok(board.includes(part),'Missing workspace structure '+part);
 assert.ok(board.indexOf('className="planning-summary"')<board.indexOf('className="planning-ledger-note"'));
 for(const part of ['setCreating(true)','void release(a)','onOpenOrder(a.orderId)','setWeek(currentWeek())','setAllocationPage(p=>p+1)'])
  assert.ok(board.includes(part),'Native operation removed '+part);
});
test('Unauthorized and loading are not rendered as successful zero or empty capacity',()=>{
 assert.match(board,/const consultationReady=!loading&&readSucceeded/);
 assert.match(board,/setReadSucceeded\(true\)/);
 assert.match(board,/consultationReady\?"Comando não concluído":"Não foi possível consultar a capacidade"/);
 assert.match(board,/consultationReady\?count\.toLocaleString\("pt-BR"\):"—"/);
 assert.match(board,/consultationReady && \(activeResources\.length===0 \|\| openOrders\.length===0\)/);
 assert.match(board,/!consultationReady\?<div className="planning-calendar-unavailable"/);
 assert.match(board,/\{consultationReady&&<section className="planning-transactions-grid"/);
 assert.match(board,/className="planning-access-notice"/);
 assert.match(board,/consultationReady\?visible.length.toLocaleString/);
 assert.match(board,/disabled=\{loading\|\|saving\|\|activeResources\.length===0\|\|openOrders\.length===0\}/);
});
test('Planning-only CSS implements reference hierarchy, geometry and mobile view',()=>{
 for(const part of ['.planning-board.enterprise-scheduling-workspace{','.planning-board>.enterprise-page-header{','.planning-board>.planning-summary{','.planning-board>.planning-reference-tabs{','.planning-board>.planning-access-notice{'])
  assert.ok(css.includes(part),'Missing visual layer '+part);
 assert.match(css,/@media\(max-width:1100px\)/);
 assert.match(css,/@media\(max-width:820px\)/);
 assert.equal((css.match(/\{/g)||[]).length,(css.match(/\}/g)||[]).length);
});
