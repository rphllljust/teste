import {test} from 'node:test';
import assert from 'node:assert/strict';
import {verifyAllocationPage} from '../lib/ui/allocation-page-guard.ts';
const make=(number,items,total,hasMore)=>({items,pageInfo:{page:number,pageSize:500,total,hasMore}});
test('all server pages are reachable beyond 500 real allocation rows',()=>{
 const page1=verifyAllocationPage(make(1,Array.from({length:500},(_,i)=>i),501,true),1);
 const page2=verifyAllocationPage(make(2,[500],501,false),2);
 assert.equal(page1.pageInfo.hasMore,true);
 assert.equal(page2.items[0],500);
 assert.equal(page2.pageInfo.total,501);
});
test('stale, invalid and nonadvancing calendar pages are rejected',()=>{
 assert.throws(()=>verifyAllocationPage(make(1,[1],501,true),2),/inválida/);
 assert.throws(()=>verifyAllocationPage(make(2,[],501,true),2),/não avançou/);
 assert.throws(()=>verifyAllocationPage(make(1,[],NaN,false),1),/inválida/);
 assert.throws(()=>verifyAllocationPage({items:[],pageInfo:null},1),/inválida/);
});
