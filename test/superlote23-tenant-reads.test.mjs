import test from 'node:test';
import assert from 'node:assert/strict';
import {createEnterpriseReadScope} from '../lib/api/enterprise-read-scope.ts';
import {readApiJson,ApiResponseError} from '../lib/api/client-response.ts';

test('tenant switch aborts active detail and audit reads before new context is displayed',()=>{
 const detail=createEnterpriseReadScope(),audit=createEnterpriseReadScope();
 const olderDetail=detail.begin(),olderAudit=audit.begin();
 const currentDetail=detail.begin();
 audit.cancel();
 assert.ok(olderDetail.signal.aborted&&olderAudit.signal.aborted);
 assert.equal(detail.isCurrent(olderDetail),false);
 assert.equal(audit.isCurrent(olderAudit),false);
 assert.equal(detail.isCurrent(currentDetail),true);
 detail.cancel();
 assert.equal(detail.isCurrent(currentDetail),false);
});
test('response arriving last cannot overwrite the selected company after 200 rapid searches',async()=>{
 const scope=createEnterpriseReadScope();
 const reads=[];
 for(let i=0;i<200;i++){
  const controller=scope.begin();
  reads.push(Promise.resolve(i).then(value=>scope.isCurrent(controller)?value:null));
 }
 assert.deepEqual((await Promise.all(reads)).filter(x=>x!==null),[199]);
});
test('invalid/forbidden response is never interpreted as an empty authorized enterprise portfolio',async()=>{
 await assert.rejects(
  readApiJson(new Response('{"error":"Empresa não autorizada"}',{status:403}),'Falha de consulta.'),
  error=>error instanceof ApiResponseError&&error.status===403&&/não autorizada/.test(error.message),
 );
 await assert.rejects(
  readApiJson(new Response('<html>bad gateway</html>',{status:502}),'Falha de consulta.'),
  error=>error instanceof ApiResponseError&&error.status===502&&/resposta inválida/.test(error.message),
 );
 assert.deepEqual(await readApiJson(new Response('{"items":[]}',{status:200}),'Consulta.'),{items:[]});
});
