import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {requireCommittedDocumentId} from '../lib/application/receipt-confirmation';
test('measurement receipt must carry actual database document id and type',()=>{
 const id=randomUUID();
 assert.equal(requireCommittedDocumentId({ok:true,resource:{type:'measurement',id}},'measurement','id'),id);
 for(const response of [null,undefined,{ok:false,resource:{type:'measurement',id}},
  {ok:true,resource:{type:'invoice',id}},
  {ok:true,resource:{type:'measurement',id:''}},
  {ok:true,resource:{type:'measurement',id:'not-a-uuid'}},
  {ok:true}])
  assert.throws(()=>requireCommittedDocumentId(response,'measurement','id'),/não confirmou/);
});
test('billing does not navigate to request key instead of persisted invoice',()=>{
 const invoiceId=randomUUID(),commandKey=randomUUID();
 assert.equal(requireCommittedDocumentId({ok:true,resource:{type:'billingDocument',invoiceId}},'billingDocument','invoiceId'),invoiceId);
 assert.throws(()=>requireCommittedDocumentId({ok:true,resource:{type:'billingDocument',id:commandKey}},'billingDocument','invoiceId'),/não confirmou/);
 assert.throws(()=>requireCommittedDocumentId({ok:true,resource:{type:'billingDocument',invoiceId:commandKey}},'measurement','id'),/não confirmou/);
});
