import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmedMrpDecision,confirmedMrpConversion} from '../app/MRPWorkspace';

test('MRP decision preserves recommendation ownership and version',()=>{
 assert.equal(confirmedMrpDecision({recommendationId:'r1',approvalStatus:'approved',rowVersion:6},'r1',5,'approve'),true);
 assert.equal(confirmedMrpDecision({recommendationId:'r2',approvalStatus:'approved',rowVersion:6},'r1',5,'approve'),false);
 assert.equal(confirmedMrpDecision({recommendationId:'r1',approvalStatus:'approved',rowVersion:5},'r1',5,'approve'),false);
 assert.equal(confirmedMrpDecision({recommendationId:'r1',approvalStatus:'approved',rowVersion:6},'r1',5,'reject'),false);
});
test('MRP conversion only navigates to the confirmed purchase order',()=>{
 assert.equal(confirmedMrpConversion({ok:true,recommendationId:'r1',purchaseOrderId:'p1'},'r1','p1'),true);
 assert.equal(confirmedMrpConversion({ok:true,recommendationId:'r1',purchaseOrderId:'p2'},'r1','p1'),false);
 assert.equal(confirmedMrpConversion({recommendationId:'r1',purchaseOrderId:'p1'},'r1','p1'),false);
});
