import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const ui=readFileSync(new URL('../app/staging-login/page.tsx',import.meta.url),'utf8');
const api=readFileSync(new URL('../app/api/auth/staging-login/route.ts',import.meta.url),'utf8');
test('individual login readiness is indeterminate until a verified API response',()=>{
 assert.match(ui,/useState<'loading'\|'shared'\|'individual'>\('loading'\)/);
 assert.match(ui,/configured===null\?<p role="status"/);
 assert.match(ui,/Verificando disponibilidade do serviço de autenticação/);
 assert.match(ui,/if\(!r\.ok\)throw Error/);
 assert.match(ui,/signal:abort\.signal/);
 assert.match(ui,/configured===true&&<form/);
 assert.match(ui,/mode==='individual'&&<label/);
 assert.match(ui,/minLength=\{mode==='individual'\?32:24\}/);
 assert.match(ui,/mode==='individual'\?'Conta individual/);
 assert.match(api,/configured:ready/);
 assert.match(api,/authMode:personalMode\(\)\?'individual':'shared'/);
});
test('network and provisioning errors remain visible outside the disabled form',()=>{
 assert.match(ui,/error&&<p role="alert"/);
 assert.match(ui,/configured===false\?<div className="cisne-hml-login-status"/);
 assert.match(ui,/onClick=\{recheck\}/);
 assert.match(ui,/setConfigured\(null\);setMode\('loading'\);setError\(''\)/);
 assert.match(ui,/setRefresh\(n=>n\+1\)/);
 assert.match(ui,/return\(\)=>\{mounted=false;abort\.abort\(\);\}/);
});
