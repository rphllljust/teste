import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {objectHash,parseObjectHash} from '../lib/navigation/object-routes.ts';
const read=(file)=>readFileSync(new URL('../'+file,import.meta.url),'utf8');

test('commercial dossier links roundtrip through the same authorized ERP module hash',()=>{
 for(const name of ['Clientes e propostas','Contratos']){
  const deepLink=objectHash(name,'5f2d1ec1-1234-4b01-a250-d3f72e091fb8');
  assert.deepEqual(parseObjectHash(deepLink),{module:name,objectId:'5f2d1ec1-1234-4b01-a250-d3f72e091fb8'});
 }
});
test('client and contract context loaders use real authorized endpoints and ignore stale details',()=>{
 const clients=read('app/ClientsWorkspace.tsx');
 const contracts=read('app/ContractsWorkspace.tsx');
 const page=read('app/page.tsx');
 assert.match(clients,/detailRequest\.current\?\.abort\(\)/);
 assert.match(clients,/signal:controller\.signal,cache:'no-store'/);
 assert.match(clients,/controller\.signal\.aborted/);
 assert.match(clients,/initialClientId/);
 assert.match(contracts,/contextRequest\.current\?\.abort\(\)/);
 assert.match(contracts,/initialContractId/);
 assert.match(page,/initialClientId=\{clientDeepLink\}/);
 assert.match(page,/initialContractId=\{contractDeepLink\}/);
});
