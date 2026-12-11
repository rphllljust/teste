import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';

const [page,shell]=await Promise.all([
 readFile(new URL('../app/EnterpriseGovernanceWorkspace.tsx',import.meta.url),'utf8'),
 readFile(new URL('../app/page.tsx',import.meta.url),'utf8'),
]);
test('business governance is reachable from ERP and exposes only native authenticated routes',()=>{
 assert.match(shell,/EnterpriseGovernanceWorkspace/);
 for(const endpoint of ['/api/enterprise/tenants','/legal-entities','/members']){
  assert.ok(page.includes(endpoint),'Missing endpoint '+endpoint);
 }
 assert.match(page,/setTenantId/);
 assert.match(page,/member.*status|m\.status/);
 assert.match(page,/role!=='owner'/);
 assert.doesNotMatch(page,/oai-authenticated-user-id/);
 assert.doesNotMatch(page,/localStorage/);
});
test('business governance requires explicit consent per mutation and shows failures',()=>{
 assert.match(page,/onSubmit=\{createTenant\}/);
 assert.match(page,/onSubmit=\{createCompany\}/);
 assert.match(page,/onSubmit=\{provision\}/);
 assert.match(page,/onClick=\{\(\)=>void deactivate\(m\.actorId\)\}/);
 assert.match(page,/role="alert"/);
 assert.match(page,/disabled=\{saving\}/);
});

test('enterprise object details share a factual status and relationship header',async()=>{
 const primitives=await readFile(new URL('../app/components/enterprise/EnterprisePrimitives.tsx',import.meta.url),'utf8');
 const foundation=await readFile(new URL('../app/components/enterprise/enterprise-foundation.css',import.meta.url),'utf8');
 assert.match(primitives,/export function EnterpriseObjectSummary/);
 assert.match(primitives,/aria-label=\{type \+ ': ' \+ title\}/);
 assert.match(primitives,/facts\.map/);
 assert.match(foundation,/\.enterprise-object-summary/);
 for (const path of ['ClientsWorkspace.tsx','ProposalsWorkspace.tsx','ContractsWorkspace.tsx','AccountingWorkspace.tsx']){
  const source=await readFile(new URL('../app/'+path,import.meta.url),'utf8');
  assert.match(source,/<EnterpriseObjectSummary/,'Object summary must be used by '+path);
 }
});
test('operational cockpit uses factual server counts instead of client-side assumptions',async()=>{
 const cockpit=await readFile(new URL('../app/EnterpriseCommandCenter.tsx',import.meta.url),'utf8');
 const workbench=await readFile(new URL('../app/EnterpriseOperationsWorkbench.tsx',import.meta.url),'utf8');
 const api=await readFile(new URL('../app/api/enterprise/operations/route.ts',import.meta.url),'utf8');
 assert.match(cockpit,/<EnterpriseOperationsWorkbench navigate=\{navigate\}/);
 assert.match(workbench,/summary\?\.draft/);
 assert.match(workbench,/summary\?\.executing/);
 assert.match(api,/COUNT\(\*\) FILTER\(WHERE o.status IN \('draft','prepared'\)\)/);
 assert.match(api,/COUNT\(\*\) FILTER\(WHERE o.status IN \('executing','in_progress'\)\)/);
 assert.doesNotMatch(cockpit,/Math\.max\(0,summary\.total-summary\.drafts\)/);
});


test('document details share a single accessible section navigation with observed active location',async()=>{
 const primitives=await readFile(new URL('../app/components/enterprise/EnterprisePrimitives.tsx',import.meta.url),'utf8');
 assert.match(primitives,/export function EnterpriseObjectSectionNavigation/);
 assert.match(primitives,/closest\('\.drawer'\)/);
 assert.match(primitives,/rootMargin: '-135px/);
 assert.match(primitives,/aria-current=\{active === section\.id \? 'location'/);
 for(const file of ['ClientsWorkspace.tsx','ProposalsWorkspace.tsx','ContractsWorkspace.tsx','AccountingWorkspace.tsx']){
  const src=await readFile(new URL('../app/'+file,import.meta.url),'utf8');
  assert.match(src, /<EnterpriseObjectSectionNavigation/,'missing shared navigation: '+file);
  assert.match(src, /className="drawer enterprise-object-detail"/,'missing responsive Object Page: '+file);
  assert.doesNotMatch(src, /<nav className="object-anchors"/,'duplicate local Object Page navigation: '+file);
 }
});

test('object navigation scopes its anchors, keeps URL stable, and supports keyboard access',async()=>{
 const source=await readFile(new URL('../app/components/enterprise/EnterprisePrimitives.tsx',import.meta.url),'utf8');
 assert.match(source,/root\.querySelectorAll<HTMLElement>\('\[id\]'\)/);
 assert.match(source,/event\.preventDefault\(\); \/\/ Do not change the host application/);
 assert.match(source,/target\.scrollIntoView\(/);
 assert.match(source,/target\.focus\(\{ preventScroll: true \}\)/);
 for(const key of ['ArrowRight','ArrowLeft','Home','End']) assert.ok(source.includes("event.key === '"+key+"'"));
 assert.match(source,/root\.addEventListener\('scroll', syncActive/);
 assert.match(source,/root\.removeEventListener\('scroll', syncActive/);
});

test('governance behaves as a responsive object page with factual tenant scope and guarded actions',async()=>{
 const css=await readFile(new URL('../app/components/enterprise/enterprise-governance.css',import.meta.url),'utf8');
 const layout=await readFile(new URL('../app/layout.tsx',import.meta.url),'utf8');
 for(const id of ['governance-organizations','governance-companies','governance-access']){
  assert.ok(page.includes('id="'+id+'"'),id+' must identify a real section');
  assert.ok(page.includes('href="#'+id+'"'),id+' must have a navigation anchor');
 }
 assert.match(page,/const canManage=isOwner\|\|current\?\.role==='admin'/);
 assert.match(page,/const activeCompanies=companies\.filter/);
 assert.match(page,/const activeMembers=members\.filter/);
 assert.match(page,/aria-label="Contexto persistido da organização"/);
 assert.match(page,/const filteredMembers=members\.filter/);
 assert.match(page,/window\.confirm\('Desativar este vínculo empresarial\?/);
 assert.match(page,/role="note"/);
 assert.match(page,/isolamento dos registros legados por tenant ainda está em migração controlada/);
 assert.match(css,/\.enterprise-governance-panel/);
 assert.match(css,/@media \(max-width: 820px\)/);
 assert.match(css,/@media \(max-width: 480px\)/);
 assert.ok(layout.includes('enterprise-governance.css'));
});

test('stale company and role responses cannot leak across rapid tenant switches',()=>{
 assert.match(page,/const detailRequest=useRef\(0\)/);
 assert.match(page,/const request=\+\+detailRequest\.current/);
 assert.match(page,/detailRequest\.current \+= 1/);
 assert.match(page,/if\(request!==detailRequest\.current\|\|!detailsRead\.current\.isCurrent\(controller\)\)return/);
 assert.match(page,/request===detailRequest\.current&&detailsRead\.current\.isCurrent\(controller\)/);
 assert.match(page,/setDetailError\(reason\)/);
 assert.match(page,/if\(request===detailRequest\.current&&detailsRead\.current\.isCurrent\(controller\)\)setLoadingDetail\(false\)/);
 assert.match(page,/detailsRead\.current\.cancel\(\);auditRead\.current\.cancel\(\)/);
 assert.match(page,/setCompanies\(\[\]\);setMembers\(\[\]\);setTenantId\(e\.target\.value\)/);
});

test('governance and company CNAEs live inside the ERP module shell',async()=>{
 const [catalog,domains,legacy,styles]=await Promise.all([
  'lib/navigation/catalog.ts',
  'app/components/enterprise/EnterpriseGlobalDomainNav.tsx',
  'app/enterprise/page.tsx',
  'app/components/enterprise/enterprise-governance.css',
 ].map(path=>readFile(new URL('../'+path,import.meta.url),'utf8')));
 assert.ok(catalog.includes('item("enterprise-governance","Governança empresarial","building")'));
 assert.ok(domains.includes('import { moduleGroups }'));
 assert.ok(domains.includes('items:group.items.map(item=>item.label)'));
 assert.ok(domains.includes("admin:'Governança'"));
 assert.ok(catalog.includes('id:"admin",label:"ADMINISTRAÇÃO E GOVERNANÇA"'));
 assert.ok(shell.includes('page === "Governança empresarial"'));
 assert.ok(shell.includes('<EnterpriseGovernanceWorkspace />'));
 assert.ok(!shell.includes('href="/enterprise"'));
 assert.ok(page.includes('enterprise-governance-embedded'));
 assert.ok(page.includes('LegalEntityCnaes'));
 assert.ok(!page.includes('Voltar ao ERP'));
 assert.ok(legacy.includes("redirect('/#Governan%C3%A7a%20empresarial')"));
 assert.ok(styles.includes('.enterprise-governance-embedded'));
});

test('object page section navigation stays isolated when duplicate ids are mounted in separate workspaces',async()=>{
 const primitives=await readFile(new URL('../app/components/enterprise/EnterprisePrimitives.tsx',import.meta.url),'utf8');
 assert.match(primitives,/const pageRef\s*=\s*useRef<HTMLElement>\(null\)/);
 assert.match(primitives,/const root\s*=\s*pageRef\.current/);
 assert.match(primitives,/root\.querySelectorAll<HTMLElement>\('\[id\]'\)/);
 assert.doesNotMatch(primitives,/document\.getElementById\(section\.id\)/);
 assert.match(primitives,/ref=\{pageRef\}/);
 assert.match(primitives,/onClick=\{event => navigateToSection\(event, section\.id\)\}/);
 assert.match(primitives,/event\.preventDefault\(\)/);
 assert.match(primitives,/target\.focus\(\{ preventScroll: true \}\)/);
});
