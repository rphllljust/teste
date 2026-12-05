import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmedBillingChain} from '../app/BillingPreparation';
const measurementId='11111111-1111-4111-8111-111111111111';
const orderId='22222222-2222-4222-8222-222222222222';
const invoiceId='33333333-3333-4333-8333-333333333333';
const receivableId='44444444-4444-4444-8444-444444444444';
const receipt={ok:true,resource:{type:'billingDocument',measurementId,orderId,invoiceId,receivableId}};
test('billing confirms invoice, source measurement, OS and receivable together',()=>{
 assert.equal(confirmedBillingChain(receipt,measurementId,orderId),invoiceId);
 for(const resource of [{...receipt.resource,measurementId:orderId},{...receipt.resource,orderId:measurementId},
  {...receipt.resource,receivableId:undefined},{...receipt.resource,type:'measurement'}])
  assert.throws(()=>confirmedBillingChain({ok:true,resource},measurementId,orderId));
});
