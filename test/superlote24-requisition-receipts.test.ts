import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmedRequisitionReceipt} from '../app/components/enterprise/PurchaseRequisitionsPanel';

test('requisition create and convert require exact IDs, state and versions',()=>{
 const created={action:'create',id:'r1'};
 assert.equal(confirmedRequisitionReceipt({ok:true,resource:{type:'purchaseRequisition',id:'r1',status:'draft',rowVersion:1}},created),true);
 assert.equal(confirmedRequisitionReceipt({ok:true,resource:{type:'purchaseRequisition',id:'wrong',status:'draft',rowVersion:1}},created),false);
 const converted={action:'convert',id:'r1',expectedVersion:3,purchaseOrderId:'p1'};
 const receipt={ok:true,resource:{type:'purchaseRequisition',id:'r1',status:'converted',rowVersion:4},purchaseOrderId:'p1'};
 assert.equal(confirmedRequisitionReceipt(receipt,converted),true);
 assert.equal(confirmedRequisitionReceipt({...receipt,purchaseOrderId:'unrelated'},converted),false);
 assert.equal(confirmedRequisitionReceipt({...receipt,resource:{...receipt.resource,rowVersion:3}},converted),false);
});
test('purchase requisition decision must match reasoned state transition',()=>{
 const body={requisitionId:'r1',expectedVersion:2,decision:'reject'};
 assert.equal(confirmedRequisitionReceipt({ok:true,resource:{type:'purchaseRequisition',id:'r1',rowVersion:3,status:'cancelled'}},body,true),true);
 assert.equal(confirmedRequisitionReceipt({ok:true,resource:{type:'purchaseRequisition',id:'r1',rowVersion:3,status:'approved'}},body,true),false);
});
