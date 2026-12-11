import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const page=readFileSync(new URL('../../../app/page.tsx',import.meta.url),'utf8');
const catalog=readFileSync(new URL('../../../lib/navigation/catalog.ts',import.meta.url),'utf8');
const workspace=readFileSync(new URL('../../../app/CRMWorkspace.tsx',import.meta.url),'utf8');
const route=readFileSync(new URL('../../../app/api/crm/route.ts',import.meta.url),'utf8');
const styles=readFileSync(new URL('../../../app/globals.css',import.meta.url),'utf8');

test('CRM is part of the Field module router, not a separate window or iframe',()=>{
  assert.match(catalog,/item\("crm",\s*"CRM e Vendas",\s*"people"\)/);
  assert.match(page,/CRMWorkspace/);
  assert.doesNotMatch(page,/NextcrmLaunchLink|crmUrl|window\.open\(/);
  assert.doesNotMatch(workspace,/<iframe|target="_blank"|nextcrm-gateway-staging/);
});

test('native CRM takes facts from authenticated API and never fabricates data',()=>{
  // Read, filter and paginate on the authenticated server, never client-side slices.
  assert.match(workspace,/fetch\(url\('leads'/);
  assert.match(workspace,/fetch\(url\('opportunities'/);
  assert.match(workspace,/fetch\(url\('clients'/);
  assert.match(workspace,/if\(failed!==-1\)/);
  assert.match(workspace,/pageInfo/);
  assert.match(route,/COUNT|count\(\*\)::int/i);
  assert.doesNotMatch(route,/LIMIT 100/);
  assert.match(workspace,/snapshot\?snapshot\.totals\.leads:'—'/);
  assert.match(workspace,/response=await fetch\('\/api\/crm',\{method:'POST'/);
  assert.doesNotMatch(workspace,/localStorage|sessionStorage|demoData|mockData/);
});

test('server owns the tenant identity and mutations use transactional receipts',()=>{
  assert.match(route,/requestContext\(request,true\)/);
  assert.match(route,/database\(\)\.transaction/);
  assert.match(route,/INSERT INTO crm_commands/);
  assert.match(route,/owner_id=\$1/);
  assert.match(route,/context\.actorId/);
  assert.doesNotMatch(route,/request\.headers\.get\('x-actor-id'\)|body\.actorId/);
});

test('OS detail shows only server-authorized NextCRM document metadata',()=>{
  const documents=readFileSync(new URL('../../../app/OrderNextcrmDocuments.tsx',import.meta.url),'utf8');
  assert.match(page,/OrderNextcrmDocuments key=\{selected\.id\}/);
  assert.match(documents,/\/api\/orders\//);
  assert.match(documents,/cache:'no-store'/);
  assert.match(documents,/result\?\.enabled===false/);
  assert.match(documents,/result\?\.enabled===true/);
  assert.doesNotMatch(documents,/localStorage|sessionStorage|<iframe|window\.open|downloadUrl|signedUrl/);
});

test('HML lead registration visually validates and avoids visible duplicate contacts',()=>{
  assert.match(workspace,/aria-labelledby="cisne-crm-action-title"/);
  assert.match(workspace,/id="cisne-crm-action-title"/);
  assert.match(workspace,/e.key==='Escape'/);
  assert.match(workspace,/name="contactName" autoFocus autoComplete="name" required minLength=\{2\} maxLength=\{120\}/);
  assert.match(workspace,/name="companyName" autoComplete="organization" required minLength=\{2\} maxLength=\{160\}/);
  assert.match(workspace,/name="contactEmail" type="email" autoComplete="email" maxLength=\{254\}/);
  assert.match(workspace,/const duplicateLead=snapshot\?\.leads.find/);
  assert.match(workspace,/normalizeLeadValue\(l.contactName\)===normalizeLeadValue\(leadDraft.contactName\)/);
  assert.match(workspace,/disabled=\{sending\|\|Boolean\(duplicateLead\)\|\|Boolean\(error\)\|\|!snapshot\}/);
  assert.match(workspace,/disabled=\{sending\|\|loading\|\|Boolean\(error\)\|\|!snapshot\}/);
  assert.match(styles,/\.cisne-crm-duplicate\{/);
  assert.match(styles,/\.cisne-crm-required\{/);
});

test('HML CRM pagination, authenticated API and owner isolation are preserved',()=>{
  assert.match(workspace,/fetch\(url\('leads'/);
  assert.match(workspace,/fetch\(url\('opportunities'/);
  assert.match(workspace,/fetch\(url\('clients'/);
  assert.match(route,/requestContext\(request,true\)/);
  assert.match(route,/database\(\)\.transaction/);
  assert.match(route,/INSERT INTO crm_commands/);
  assert.match(route,/owner_id=\$1/);
});
