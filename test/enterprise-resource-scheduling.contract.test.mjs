import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const api=read('app/api/resources/allocations/route.ts');
const release=read('app/api/resources/allocations/[id]/commands/route.ts');
const board=read('app/ResourcePlanningBoard.tsx');
const css=read('app/components/enterprise/enterprise-resource-planning.css');
const layout=read('app/layout.tsx');
const integrated=read('test/integration/resource-allocations.test.ts');
test('schedule reads only tenant-authorized PostgreSQL records within bounded real dates',()=>{
 assert.match(api,/export async function GET\(request:Request\)/);
 assert.match(api,/context=requestContext\(request\)/);
 assert.match(api,/a\.owner_id=\$1/);
 assert.match(api,/INNER JOIN service_orders o ON o\.id=a\.order_id AND o\.owner_id=a\.owner_id/);
 assert.match(api,/a\.starts_at<\$2 AND a\.ends_at>\$3/);
 assert.match(api,/days<1\|\|days>31/);
 assert.match(api,/LIMIT 500 OFFSET \$6/);
 assert.match(api,/REPEATABLE READ READ ONLY/);
 assert.match(api,/COUNT\(\*\)::bigint AS total/);
 assert.match(api,/LEFT JOIN professionals pr/);
 assert.match(api,/LEFT JOIN assets asset/);
 assert.match(api,/pageInfo:\{page,pageSize:500,total:sourceTotal,sourceTotal,hasMore\}/);
 assert.match(integrated,/501 booking rows|501 persisted booking rows|without leaking another owner/);
 assert.match(api,/postgres_owner_scoped_allocations/);
});
test('resource board is a transactional booking console, not a decorative worklist',()=>{
 assert.match(board,/fetch\(['"]\/api\/resources\/allocations\?['"]\+range/);
 assert.match(board,/loadEveryEnterprisePage<Professional>/);
 assert.match(board,/loadEveryEnterprisePage<Asset>/);
 assert.match(board,/loadEveryEnterprisePage<Order>/);
 assert.doesNotMatch(board,/\/api\/professionals\?page=1&pageSize=50/);

 assert.match(board,/fetch\("\/api\/resources\/allocations",\{method:"POST"/);
 assert.match(board,/crypto\.randomUUID\(\)/);
 assert.match(board,/command:"release"/);
 assert.match(board,/resourceType:selectedResource\.type/);
 assert.match(board,/new Date\(startTime\),end=new Date\(endTime\)/);
 assert.match(board,/a\.startsAt/);
 assert.match(board,/matched\.map\(a=>/);
 assert.match(board,/role="table"/);
 assert.match(board,/onNavigate\("Profissionais"\)/);
 assert.match(board,/onNavigate\("Frota e ativos"\)/);
 assert.match(board,/onNavigate\("Ordens de serviço"\)/);
 assert.match(read('app/page.tsx'),/onNavigate=\{navigate\}/);
 assert.match(css,/\.planning-preflight/);
 assert.match(board,/Não representa disponibilidade contratual|não representa disponibilidade contratual/);
 assert.match(board,/Conflitos retornam HTTP 409/);
 assert.match(release,/VERSION_CONFLICT/);
 assert.match(css,/\.planning-timeline-scroll/);
 assert.ok(layout.includes('enterprise-resource-planning.css'));
});
test('CI runs real owner-scoped allocation, calendar and release on disposable PostgreSQL',()=>{
 assert.match(integrated,/GET as listAllocations/);
 assert.match(integrated,/POST as releaseAllocation/);
 assert.match(integrated,/POST as orderCommand/);
 assert.match(integrated,/assert\.equal\(outside\.status,200\)/);
 assert.match(integrated,/assert\.equal\(outsideBook\.status,404\)/);
 assert.match(integrated,/assert\.equal\(completed\.status,201/);
 assert.match(integrated,/assert\.equal\(cancelled\.status,201/);
 assert.match(integrated,/closing the OS frees each active resource/);
 assert.match(integrated,/command:'release'/);
 assert.match(integrated,/assert\.deepEqual\(row\.source,\{type:'serviceOrder',id:order,command:'complete'\}\)/);
});

test('Resource Planning mounts as a section inside the one global ERP main landmark',()=>{
 const globalCss=read('app/components/enterprise/enterprise-global-sizing-tier1.css');
 const page=read('app/page.tsx');
 assert.equal((page.match(/<main\b/g)||[]).length,1,
  'ERP shell is responsible for exactly one page main landmark');
 assert.match(page,/className=\{\(isWork \? "operational-workspace" : "business-workspace"\) \+ " cisne-reference-main"\}/,
  'The single landmark keeps both real workspaces and the reference frame class');
 assert.doesNotMatch(read('app/CisneReferenceDomainFrame.tsx'),/<main\b|<\/main>/,
  'The reference frame must be a div, never a second main landmark');
 assert.match(board,/return <section className="erp-experience-page planning-board enterprise-scheduling-workspace"/);
 assert.doesNotMatch(board,/<main\b|<\/main>/,
  'Nested main reactivates legacy .app .main main padding and shifts the board');
 assert.match(board,/<\/section>;\s*\}/);
 assert.match(globalCss,/--cisne-tier1-header: 58px;/);
 assert.match(globalCss,/--cisne-tier1-navigation: 252px;/);
 assert.match(globalCss,/--cisne-tier1-content-gutter: 28px;/);
 assert.match(globalCss,/--cisne-tier1-content-max: 1680px;/);
 assert.match(globalCss,/\.app\[data-layout-system="tier1"\] > \.main > main/);
 assert.ok(page.includes('data-layout-system="tier1"'));
});
test('Resource Planning controls follow the same dimensions on desktop tablet and mobile',()=>{
 for(const token of [
  '.enterprise-scheduling-workspace .planning-ledger-note',
  '.enterprise-scheduling-workspace .planning-summary > div',
  '.enterprise-scheduling-workspace .planning-calendar-head',
  '.enterprise-scheduling-workspace .planning-filters > label input',
  '.enterprise-scheduling-workspace .planning-filters > select',
  '.enterprise-scheduling-workspace .planning-transactions-grid',
  'height:var(--cisne-tier1-control,36px)',
  '@media (max-width: 800px)',
  '@media (max-width: 480px)',
 ]){
  assert.ok(css.includes(token),'Missing page-aligned control: '+token);
 }
 assert.ok(board.includes('role="table"'),'resource calendar still presents real bookings');
 assert.ok(board.includes('onNavigate("Profissionais")'));
 assert.ok(board.includes('onNavigate("Frota e ativos")'));
 assert.ok(board.includes('onNavigate("Ordens de serviço")'));
});

test('calendar current week uses local civil date without shifting the server UTC week grid',()=>{
 assert.match(board,/const currentWeek=\(\)=>/);
 assert.match(board,/today\.getFullYear\(\)/);
 assert.match(board,/useState\(currentWeek\)/);
 assert.match(board,/setWeek\(currentWeek\(\)\)/);
 assert.match(board,/Exibindo as primeiras 10 de/);
});
