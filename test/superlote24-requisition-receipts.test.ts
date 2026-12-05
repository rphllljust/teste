import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmedRequisitionReceipt,validateRequisitionPage,selectableRequisitionOrder} from '../app/components/enterprise/PurchaseRequisitionsPanel';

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

test('purchase requisition list validates page identity, size and authoritative count',()=>{
 const row={id:'req-a',reference:'REQ-001',rowVersion:1,status:'draft'};
 const base={items:[row],pageInfo:{page:1,pageSize:25,total:1,hasMore:false}};
 assert.equal(validateRequisitionPage(base,1),true);
 assert.equal(validateRequisitionPage(base,2),false);
 assert.equal(validateRequisitionPage({...base,pageInfo:{...base.pageInfo,total:0}},1),false);
 assert.equal(validateRequisitionPage({...base,pageInfo:{...base.pageInfo,hasMore:true}},1),false);
 assert.equal(validateRequisitionPage({...base,items:[{...row,rowVersion:0}]},1),false);
 assert.equal(validateRequisitionPage({...base,items:null},1),false);
 assert.equal(validateRequisitionPage({...base,items:[{...row,id:''}]},1),false);
 assert.equal(validateRequisitionPage({items:[],pageInfo:{page:2,pageSize:25,total:26,hasMore:false}},2),false);
 assert.equal(validateRequisitionPage({items:[row],pageInfo:{page:2,pageSize:25,total:26,hasMore:false}},2),true);
 assert.equal(validateRequisitionPage({items:[],pageInfo:{page:1,pageSize:25,total:0,hasMore:false}},1),true);
});
test('purchase requisition OS selector excludes closed states regardless of server case',()=>{
 assert.equal(selectableRequisitionOrder('COMPLETED'),false);
 assert.equal(selectableRequisitionOrder('cancelled'),false);
 assert.equal(selectableRequisitionOrder('CANCELLED'),false);
 assert.equal(selectableRequisitionOrder('IN_PROGRESS'),true);
 assert.equal(selectableRequisitionOrder('PREPARED'),true);
});
