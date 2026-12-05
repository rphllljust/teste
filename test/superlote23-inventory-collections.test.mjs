import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createEnterpriseReadScope} from '../lib/api/enterprise-read-scope.ts';
import {readApiJson,ApiResponseError} from '../lib/api/client-response.ts';

test('fast clicks on two collection cases cannot show stale financial debtor details',async()=>{
 const scope=createEnterpriseReadScope();
 const old=scope.begin();
 const current=scope.begin();
 const values=await Promise.all([
  Promise.resolve({case:{id:'case-a'}}).then(d=>scope.isCurrent(old)?d:null),
  Promise.resolve({case:{id:'case-b'}}).then(d=>scope.isCurrent(current)?d:null),
 ]);
 assert.deepEqual(values,[null,{case:{id:'case-b'}}]);
});
test('failed inventory endpoint cannot be confused with an empty but valid portfolio',async()=>{
 const deny=new Response('{"error":"Sem permissão no estoque"}',{status:403});
 await assert.rejects(readApiJson(deny,'Estoque indisponível.'),
  e=>e instanceof ApiResponseError&&e.status===403);
 const partial=new Response('<html>gateway error</html>',{status:502});
 await assert.rejects(readApiJson(partial,'Estoque indisponível.'),/resposta inválida/);
 assert.deepEqual(await readApiJson(new Response('{"items":[]}',{status:200}),'Estoque.'),{items:[]});
});
