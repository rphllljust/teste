import {test} from 'node:test';
import assert from 'node:assert/strict';
import {indexAllocationsByResource} from '../lib/ui/allocation-resource-index.ts';
test('100k bookings are indexed without scanning every resource for each booking',()=>{
 const rows=Array.from({length:100000},(_,i)=>({
  id:'a-'+i,resourceType:i%2?'asset':'professional',resourceId:'r-'+(i%500),
 }));
 const start=performance.now(),index=indexAllocationsByResource(rows);
 assert.equal(index.size,500);
 assert.equal([...index.values()].reduce((sum,batch)=>sum+batch.length,0),100000);
 assert.deepEqual(index.get('professional:r-0')?.slice(0,2).map(x=>x.id),['a-0','a-500']);
 assert.ok(performance.now()-start<15000);
});
test('resource identity and order are stable',()=>{
 const rows=[{id:'A',resourceType:'asset',resourceId:'r'},
 {id:'B',resourceType:'professional',resourceId:'r'},
 {id:'C',resourceType:'asset',resourceId:'r'}];
 const index=indexAllocationsByResource(rows);
 assert.deepEqual(index.get('asset:r')?.map(x=>x.id),['A','C']);
 assert.deepEqual(index.get('professional:r')?.map(x=>x.id),['B']);
 assert.equal(index.get('asset:missing'),undefined);
});
