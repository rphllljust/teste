import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const ui=readFileSync(new URL('../app/staging-login/page.tsx',import.meta.url),'utf8');
const api=readFileSync(new URL('../app/api/auth/staging-login/route.ts',import.meta.url),'utf8');
test('individual login readiness is indeterminate until a verified API response',()=>{
 assert.match(ui,/useState<'loading'\|'shared'\|'individual'\|'named_shared'>\('loading'\)/);
 assert.match(ui,/configured===null\?<p role="status"/);
 assert.match(ui,/Verificando disponibilidade da autenticação individual/);
 assert.match(ui,/if\(!r\.ok\)throw Error/);
 assert.match(ui,/signal:abort\.signal/);
 assert.match(ui,/configured===true&&<form/);
 assert.match(ui,/mode==='individual'\|\|mode==='named_shared'/);
 assert.match(ui,/minLength=\{mode==='individual'\?32:24\}/);
 assert.match(ui,/mode==='individual'\?'Conta individual/);
 assert.match(api,/configured:ready/);
 assert.match(api,/authMode:personalMode\(\)\?'individual':namedHmlMode\(\)\?'named_shared':'shared'/);
});
test('network and provisioning errors remain visible outside the disabled form',()=>{
 assert.match(ui,/error&&<p role="alert"/);
 assert.match(ui,/configured===false\?<div className="cisne-hml-login-status"/);
 assert.match(ui,/onClick=\{recheck\}/);
 assert.match(ui,/setConfigured\(null\);setMode\('loading'\);setError\(''\)/);
 assert.match(ui,/setRefresh\(n=>n\+1\)/);
 assert.match(ui,/return\(\)=>\{mounted=false;abort\.abort\(\);\}/);
});

test('S28 named owner requires verified owner identity and never embeds a passphrase',()=>{
 assert.match(api,/CISNE_HML_NAMED_LOGIN==='rafael'/);
 assert.match(api,/RAILWAY_ENVIRONMENT_NAME==='homologation'/);
 assert.match(api,/d.owner_key=\? AND d.identity_state='verified'/);
 assert.match(api,/login:z.enum\(\['rafael','abrahim'\]\)/);
 assert.match(api,/CISNE_HML_OWNER_A_LOGIN_HASH/);
 assert.match(ui,/ownerALoginEnabled/);
 assert.match(api,/d.identity_actor_id IS NOT NULL LIMIT 1/);
 assert.match(api,/issuePersonalStagingSession\(String\(owner.actorId\)/);
 assert.match(api,/timingSafeEqual\(submitted,expected\)/);
 assert.match(ui,/named_shared/);
});

test('S28 HML co-owner client reads require verified actors sharing an active tenant',()=>{
 const client=readFileSync(new URL('../app/api/clients/[id]/route.ts',import.meta.url),'utf8');
 assert.match(client,/RAILWAY_ENVIRONMENT_NAME==='homologation'/);
 assert.match(client,/CISNE_HML_RELEASE_CHANNEL==='superlote28'/);
 assert.match(client,/viewer\.actor_id=\?/);
 assert.match(client,/viewer\.role='owner' AND viewer\.status='active'/);
 assert.match(client,/owner_member\.role='owner' AND owner_member\.status='active'/);
 assert.match(client,/owner_member\.tenant_id=viewer\.tenant_id/);
 assert.match(client,/t\.status='active'/);
 assert.match(client,/viewer_decl\.identity_state='verified'/);
 assert.match(client,/owner_decl\.identity_state='verified'/);
 assert.match(client,/if\(!row\)throw new ApiError\(404,'NOT_FOUND'/);
 assert.doesNotMatch(client,/UPDATE clients|DELETE FROM clients/i);
});

test('S30 synthetic owner mode is explicit and preserves only verified legacy login paths',()=>{
 assert.match(api,/syntheticOwnerLoginEnabled:syntheticOwnerMode\(\)/);
 assert.ok(api.includes('const syntheticRequested='));
 assert.ok(api.includes("(parsed as Record<string,unknown>).login==='s30-synthetic-owner'"));
 assert.match(api,/if\(syntheticOwnerMode\(\)&&syntheticRequested\)/);
 assert.match(api,/if\(syntheticOwnerMode\(\)&&!personalMode\(\)&&!namedHmlMode\(\)\)/);
});
