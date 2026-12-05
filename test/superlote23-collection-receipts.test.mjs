import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readApiJson} from '../lib/api/client-response.ts';

test('collections backend receipt is authoritative and must match idempotent submitted case',async()=>{
 const expected='case-123';
 const ok=await readApiJson(new Response(JSON.stringify({id:expected}),{status:201}),'Abertura indisponível.');
 assert.equal(ok.id,expected);
 assert.equal(ok.id==='case-another',false);
});
test('bad gateway or rejected command is not claimed as successful collection event',async()=>{
 await assert.rejects(readApiJson(new Response('bad gateway',{status:502}),'Transição indisponível.'),/resposta inválida/);
 await assert.rejects(readApiJson(new Response('{"error":"Versão alterada"}',{status:409}),'Transição indisponível.'),/Versão alterada/);
});
