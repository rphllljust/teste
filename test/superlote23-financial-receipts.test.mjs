import {test} from 'node:test';
import assert from 'node:assert/strict';
import {verifyServiceNeedFinancialReceipt as verify} from '../lib/ui/service-need-financial-receipt.ts';

const base='/api/enterprise/tenants/tenant/service-needs/need/measurements';
test('measurement preparation requires matching server-generated record and draft state',()=>{
 const p={action:'prepare',id:'m1',commandKey:'k1'};
 assert.doesNotThrow(()=>verify(base,p,{ok:true,measurementId:'m1',status:'draft'}));
 assert.throws(()=>verify(base,p,{ok:true,measurementId:'m2',status:'draft'}),/divergente/);
 assert.throws(()=>verify(base,p,{ok:true,measurementId:'m1',status:'approved'}),/divergente/);
});
test('approval requires document identity and authoritative approved status',()=>{
 const p={action:'approve',measurementId:'m1',expectedVersion:3,commandKey:'k1'};
 verify(base,p,{ok:true,measurementId:'m1',status:'approved'});
 assert.throws(()=>verify(base,p,{ok:true,measurementId:'m1',status:'draft'}),/divergente/);
});
test('invoicing cannot claim success if the server returned a different document',()=>{
 const p={command:'invoice',id:'m1',key:'c1'};
 verify('/api/commands',p,{ok:true,resource:{type:'invoice',measurementId:'m1',id:'i1',receivableId:'r1'}});
 assert.throws(()=>verify('/api/commands',p,{ok:true,resource:{type:'invoice',measurementId:'m2',id:'i1',receivableId:'r1'}}),/divergente/);
});
test('financial receipt and reversal must confirm original idempotency key',()=>{
 const payment={commandKey:'k1',receivableId:'r1'};
 verify('/api/finance/receivables/settlements',payment,{ok:true,resource:{type:'receivableSettlement',id:'k1',receivableId:'r1'}});
 assert.throws(()=>verify('/api/finance/receivables/settlements',payment,{ok:true,resource:{type:'receivableSettlement',id:'another',receivableId:'r1'}}),/divergente/);
 verify('/api/finance/receivables/settlements/s1/reverse',{commandKey:'k2'},{ok:true,resource:{type:'receivableReversal',id:'k2'}});
});
test('unexpected success-shaped JSON and unknown routes fail closed',()=>{
 assert.throws(()=>verify(base,{action:'prepare',id:'m1'},{ok:true}),/divergente/);
 assert.throws(()=>verify('/api/unknown',{}, {ok:true}),/divergente/);
 assert.throws(()=>verify(base,{},{}),/divergente/);
});
