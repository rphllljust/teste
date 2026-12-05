import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const get=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const ui=get('app/EnterpriseDossierWorkspace.tsx'),css=get('app/components/enterprise/cisne-dossier-reference-v2.css');
test('real dossier uses four KPI cells, tabs, protected table and server data',()=>{
 for(const cls of ['enterprise-dossier-metrics','enterprise-dossier-board','enterprise-dossier-tabs','enterprise-dossier-locked-head'])assert.ok(ui.includes(cls));
 assert.ok(ui.includes('list!.pageInfo.total'));
 assert.ok(ui.includes("fetch('/api/enterprise/journeys?'+params"));
 assert.ok(ui.includes('<EnterpriseSmartGrid viewId="enterprise-dossiers"'));
 assert.doesNotMatch(ui,/OS-2641|Construtora Rio Madeira|Math\.random|mockData/);
});
test('HML remains secure without a second access error banner',()=>{
 assert.ok(ui.includes('needsAuth&&<details className="cisne-dossier-auth-disclosure"'));
 assert.ok(ui.includes('<section className="enterprise-dossier-auth"'));
 assert.ok(ui.includes('</section></details>}'));

 assert.ok(ui.includes("hmlMode==='individual'?{login,passphrase}:{passphrase}"));
 assert.ok(ui.includes('error&&!needsAuth &&'));
 assert.ok(ui.includes('disabled={needsAuth}'));
 assert.equal((css.match(/\{/g)||[]).length,(css.match(/\}/g)||[]).length);
});
