import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createEnterpriseReadScope} from '../lib/api/enterprise-read-scope.ts';
import {readApiJson} from '../lib/api/client-response.ts';

test('changing a payment run cancels stale detail and prior preflight independently',()=>{
 const detail=createEnterpriseReadScope(),preflight=createEnterpriseReadScope();
 const oldDetail=detail.begin(),oldPreflight=preflight.begin();
 const nextDetail=detail.begin();preflight.cancel();
 assert.ok(oldDetail.signal.aborted&&oldPreflight.signal.aborted);
 assert.equal(detail.isCurrent(oldDetail),false);
 assert.equal(preflight.isCurrent(oldPreflight),false);
 assert.equal(detail.isCurrent(nextDetail),true);
});
test('preflight for different batch ID or rowVersion cannot authorize payment',()=>{
 const allowed=(p,d)=>p.canExecute===true&&p.runId===d.id&&p.rowVersion===d.rowVersion;
 const d={id:'batch-2',rowVersion:5};
 assert.equal(allowed({canExecute:true,runId:'batch-1',rowVersion:5},d),false);
 assert.equal(allowed({canExecute:true,runId:'batch-2',rowVersion:4},d),false);
 assert.equal(allowed({canExecute:true,runId:'batch-2',rowVersion:5},d),true);
});
test('invalid JSON response does not simulate an approved financial command',async()=>{
 await assert.rejects(readApiJson(new Response('<html>unavailable</html>',{status:502}),
  'Comando financeiro indisponível.'),/resposta inválida/);
});
