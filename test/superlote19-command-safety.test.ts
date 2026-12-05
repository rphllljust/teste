import test from 'node:test';
import assert from 'node:assert/strict';
import {createEnterpriseMutationController,EnterpriseRequestError} from '../app/components/enterprise/useEnterpriseCommand';

test('concurrent identical commands send one POST and share the server receipt',async()=>{
 let resolve!:(v:{ok:boolean})=>void;
 const calls:Array<{url:string;payload:Record<string,unknown>}>=[];
 const controller=createEnterpriseMutationController(async <T,>(url:string,payload:Record<string,unknown>):Promise<T>=>{
  calls.push({url,payload});
  return await new Promise<{ok:boolean}>(r=>{resolve=r;}) as T;
 },()=> '11111111-1111-4111-8111-111111111111');
 const one=controller.run<{ok:boolean}>('/api/test',{action:'approve',expectedVersion:2});
 const two=controller.run<{ok:boolean}>('/api/test',{action:'approve',expectedVersion:2});
 assert.strictEqual(one,two);
 await Promise.resolve();
 assert.equal(calls.length,1);
 assert.equal(calls[0].payload.key,'11111111-1111-4111-8111-111111111111');
 resolve({ok:true});
 assert.deepEqual(await one,{ok:true});
 assert.deepEqual(await two,{ok:true});
});

test('an ambiguous network response retries the same key and payload',async()=>{
 let count=0;
 const payloads:Record<string,unknown>[]=[];
 const controller=createEnterpriseMutationController(async <T,>(_url:string,payload:Record<string,unknown>):Promise<T>=>{
  payloads.push(payload);count++;
  if(count===1)throw new EnterpriseRequestError('network',0,'NETWORK_ERROR');
  return {ok:true} as T;
 },()=> '22222222-2222-4222-8222-222222222222');
 await assert.rejects(controller.run('/api/test',{action:'record'}),/network/);
 assert.deepEqual(await controller.run('/api/test',{action:'record'}),{ok:true});
 assert.equal(payloads.length,2);
 assert.deepEqual(payloads[0],payloads[1]);
});

test('definitive 409 invalidates the retry key, while distinct commands remain isolated',async()=>{
 let counter=0;
 const seen:string[]=[];
 const controller=createEnterpriseMutationController(async <T,>(_url:string,payload:Record<string,unknown>):Promise<T>=>{
  seen.push(String(payload.key));
  if(seen.length===1)throw new EnterpriseRequestError('stale version',409,'VERSION_CONFLICT');
  return {ok:true} as T;
 },()=>String(++counter).padStart(8,'0')+'-1111-4111-8111-111111111111');
 await assert.rejects(controller.run('/api/test',{expectedVersion:1}),/stale version/);
 await controller.run('/api/test',{expectedVersion:1});
 await controller.run('/api/test',{expectedVersion:2});
 assert.equal(new Set(seen).size,3);
});

test('creating a resource preserves an explicit document ID',async()=>{
 let payload:Record<string,unknown>={};
 const controller=createEnterpriseMutationController(async <T,>(_url:string,p:Record<string,unknown>):Promise<T>=>{
  payload=p;return {ok:true} as T;
 },()=> '33333333-3333-4333-8333-333333333333');
 await controller.run('/api/test',{id:'real-document',action:'create'},{createId:true});
 assert.equal(payload.id,'real-document');
 assert.equal(payload.key,'33333333-3333-4333-8333-333333333333');
});
