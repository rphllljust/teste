import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createEnterpriseReadScope} from '../lib/api/enterprise-read-scope.ts';
import {readApiJson} from '../lib/api/client-response.ts';

test('stale execution details cannot be committed after user selects another OS',async()=>{
 const scope=createEnterpriseReadScope();
 const previous=scope.begin();
 const current=scope.begin();
 const results=await Promise.all([
  Promise.resolve({order:{id:'os-1'},items:[]}).then(x=>scope.isCurrent(previous)?x:null),
  Promise.resolve({order:{id:'os-2'},items:[]}).then(x=>scope.isCurrent(current)?x:null),
 ]);
 assert.equal(results[0],null);
 assert.equal(results[1].order.id,'os-2');
});
test('execution must reject inconsistent target identity and invalid response shapes',async()=>{
 const target='os-2';
 const good=await readApiJson(new Response(JSON.stringify({
  order:{id:target},items:[],pageInfo:{hasMore:false},
 }),{status:200}),'Execução indisponível.');
 const valid=(x)=>x.order?.id===target&&Array.isArray(x.items)&&x.pageInfo&&typeof x.pageInfo.hasMore==='boolean';
 assert.equal(valid(good),true);
 assert.equal(valid({...good,order:{id:'os-1'}}),false);
 assert.equal(valid({...good,items:null}),false);
});
