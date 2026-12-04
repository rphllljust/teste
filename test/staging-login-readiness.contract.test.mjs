import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('staging auth policy reports readiness and unavailable login hides credentials form',()=>{
 const route=read('app/api/auth/staging-login/route.ts');
 const page=read('app/staging-login/page.tsx');
 assert.match(route,/const ready=configured\(\);/);
 assert.match(route,/configured:ready/);
 assert.match(page,/configured\?:boolean/);
 assert.match(page,/setConfigured\(x.configured===true\)/);
 assert.match(page,/configured!==false&&<form/);
 assert.match(page,/Solicite ao administrador a ativação do modo individual e o provisionamento da sua conta/);
});