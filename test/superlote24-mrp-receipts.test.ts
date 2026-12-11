import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmedMrpDecision,confirmedMrpConversion,validateMrpSnapshot} from '../app/MRPWorkspace';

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

test('MRP refuses malformed stock projection instead of calling an unavailable carteira empty',()=>{
 const rec={recommendationId:'rec-1',runId:'run-1',materialId:'material-1',approvalStatus:'draft',
  rowVersion:1,available:1000,minimum:2000,netRequirement:1000};
 const projection={materialId:'material-1',physicalMilli:1000,reservedMilli:250,
  openOsDemandMilli:500,approvedPoForecastMilli:0,netReplenishmentMilli:1750,safetyStockMilli:2000};
 const snapshot={recommendations:[rec],runs:[{id:'run-1',evaluatedMaterials:1}],currentProjection:[projection]};
 assert.equal(validateMrpSnapshot(snapshot),true);
 assert.equal(validateMrpSnapshot({...snapshot,currentProjection:undefined}),false);
 assert.equal(validateMrpSnapshot({...snapshot,recommendations:null}),false);
 assert.equal(validateMrpSnapshot({...snapshot,recommendations:[{...rec,rowVersion:0}]}),false);
 assert.equal(validateMrpSnapshot({...snapshot,recommendations:[{...rec,approvalStatus:'unexpected'}]}),false);
 assert.equal(validateMrpSnapshot({...snapshot,recommendations:[{...rec,available:Infinity}]}),false);
 assert.equal(validateMrpSnapshot({...snapshot,currentProjection:[{...projection,openOsDemandMilli:NaN}]}),false);
 assert.equal(validateMrpSnapshot({...snapshot,currentProjection:[{...projection,reservedMilli:'200'}]}),false);
 assert.equal(validateMrpSnapshot({...snapshot,runs:[{id:'',evaluatedMaterials:1}]}),false);
});
