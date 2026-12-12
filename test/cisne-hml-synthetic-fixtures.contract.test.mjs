import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {resolve} from 'node:path';

const root=resolve(import.meta.dirname,'..');
const read=p=>readFileSync(resolve(root,p),'utf8');
const workflow=read('.github/workflows/cisne-hml-synthetic-all-modules.yml');
const crm=read('test/superlote30-hml-synthetic-crm-showcase.spec.mjs');
const nav=read('test/superlote30-hml-synthetic-all-navigation.spec.mjs');

test('HML synthetic data campaign is only enabled on isolated homologation branch and HML environment',()=>{
 assert.match(workflow,/branches:\s*\[feat\/cisne-superlote28-outbox-hml-20261206\]/);
 assert.match(workflow,/environment:\s*homologation/);
 assert.match(workflow,/git diff --quiet "\$approved" "\$actual"/);
 assert.match(workflow,/\.deploymentSha/);
 assert.doesNotMatch(workflow,/railway\.up|railway redeploy|RAILWAY_TOKEN/);
 assert.match(crm,/const base='https:\/\/cisne-erp-hml-homologation\.up\.railway\.app'/);
 assert.match(nav,/const base='https:\/\/cisne-erp-hml-homologation\.up\.railway\.app'/);
 assert.match(crm,/expect\(h\.deploymentSha\)\.toBe\(sha\)/);
 assert.match(nav,/expect\(health\.deploymentSha\)\.toBe\(sha\)/);
});
test('all 12 domain suites exist, run without skipped cases and preserve per-suite evidence',()=>{
 const specs=[...workflow.matchAll(/^\s+spec:\s+(test\/\S+\.spec\.mjs)\s*$/gm)].map(x=>x[1]);
 assert.equal(specs.length,12);
 assert.equal(new Set(specs).size,specs.length);
 for(const spec of specs)assert.ok(existsSync(resolve(root,spec)),spec);
 assert.match(workflow,/--workers=1 --retries=0 --forbid-only/);
 assert.match(workflow,/skipped=/);
 assert.match(workflow,/actions\/upload-artifact@v4/);
});
test('synthetic CRM uses actual authenticated HTTP CRUD, no mocked customer payload, and verifies isolation',()=>{
 assert.match(crm,/\/api\/clients/);
 assert.match(crm,/action:'createLead'/);
 assert.match(crm,/action:'qualifyLead'/);
 assert.match(crm,/action:'createOpportunity'/);
 assert.match(crm,/action:'createDraftProposal'/);
 assert.match(crm,/foreignDetail\.status\(\)\)\.toBe\(404\)/);
 assert.match(crm,/denied\.status\(\)\)\.toBe\(403\)/);
 assert.match(crm,/\.cisne-crm-alert/);
 assert.doesNotMatch(crm,/route\(|mock\(|page\.route\(/);
});
test('all 31 catalog module labels are included in authenticated screenshot-only inventory',()=>{
 const catalog=read('lib/navigation/catalog.ts');
 const labels=[...catalog.matchAll(/item\("[^"]+","([^"]+)","[^"]+"\)/g)].map(m=>m[1]);
 assert.equal(labels.length,31);
 for(const label of labels)assert.ok(nav.includes("'"+label+"'"),label);
 assert.match(nav,/NAVIGATION_VERIFIED_BUSINESS_PENDING/);
 assert.match(nav,/sha256:/);
});

test('all 12 HML evidence suites verify the published SHA and use real, unmocked HTTP',()=>{
 const specs=[...workflow.matchAll(/^\s+spec:\s+(test\/\S+\.spec\.mjs)\s*$/gm)].map(x=>x[1]);
 assert.equal(specs.length,12,'workflow must run all 12 suites');
 for(const spec of specs){
  const source=read(spec);
  assert.ok(source.includes('https://cisne-erp-hml-homologation.up.railway.app'),
    spec+': exactly the isolated HML host must be used');
  assert.match(source,/\/api\/health\/ready/,spec+': must check live HML readiness');
  assert.match(source,/deploymentSha/,spec+': must verify real deployed SHA');
  assert.match(source,/\.request\.(?:get|post)\(/,spec+': must execute real HTTP');
  assert.match(source,/writeFile\(/,spec+': must persist evidence');
  assert.doesNotMatch(source,/\b(?:test\.skip|test\.fixme|page\.route|context\.route|request\.route|mock\()\s*\(/,
    spec+': skipped or mocked business evidence is not admissible');
 }
 assert.match(workflow,/CISNE_HML_APP_SHA:\s*\$\{\{\s*steps\.release\.outputs\.sha\s*\}\}/);
 assert.match(workflow,/--workers=1 --retries=0 --forbid-only/);
 assert.match(workflow,/git diff --quiet "\$approved" "\$actual"/);
});
