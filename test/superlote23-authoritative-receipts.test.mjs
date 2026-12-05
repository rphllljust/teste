import {test} from 'node:test';
import assert from 'node:assert/strict';
import {verifyDocumentReceipt,verifyDocumentStatusReceipt,verifyResourceReceipt,verifyCollectionEventReceipt} from '../lib/ui/enterprise-command-receipt.ts';

const allocation=(id,version=1)=>({ok:true,resource:{type:'resourceAllocation',id,rowVersion:version}});
test('allocation requires the correct confirmed resource and row version',()=>{
 verifyResourceReceipt(allocation('alloc-1'),'alloc-1');
 for(const response of [
  allocation('different'),{ok:false,resource:{type:'resourceAllocation',id:'alloc-1',rowVersion:1}},
  {ok:true,resource:{type:'asset',id:'alloc-1',rowVersion:1}},
  allocation('alloc-1',0),undefined
 ])assert.throws(()=>verifyResourceReceipt(response,'alloc-1'),/confirmação divergente/);
});
test('payment preparation and execution reject mismatched or false HTTP-200 receipts',()=>{
 verifyDocumentReceipt({id:'batch-1'},'batch-1','Preparação');
 verifyDocumentStatusReceipt({id:'batch-1',status:'posted'},'batch-1','posted','Lote');
 assert.throws(()=>verifyDocumentReceipt({id:'another'},'batch-1','Preparação'),/divergente/);
 assert.throws(()=>verifyDocumentStatusReceipt({id:'batch-1',status:'prepared'},'batch-1','posted','Lote'),/estado final/);
});
test('collections require persisted case id, state and version',()=>{
 verifyCollectionEventReceipt({id:'case-1',status:'promised',rowVersion:2},'case-1');
 assert.throws(()=>verifyCollectionEventReceipt({id:'case-2',status:'promised',rowVersion:2},'case-1'),/divergente/);
 assert.throws(()=>verifyCollectionEventReceipt({id:'case-1',status:'unknown',rowVersion:2},'case-1'),/situação/);
 assert.throws(()=>verifyCollectionEventReceipt({id:'case-1',status:'open',rowVersion:NaN},'case-1'),/versão/);
});
