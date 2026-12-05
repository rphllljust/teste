import test from 'node:test';
import assert from 'node:assert/strict';
import {retainServiceOrderSelection} from '../app/ServiceOperationsWorkspace';
import {confirmedWorkPackageReceipt} from '../app/EnterpriseServiceOrderWorkPlan';
import {confirmedCommercialCommandReceipt} from '../app/ProposalsWorkspace';
import {validateEmployeeInbox} from '../app/ServiceNeedsWorkspace';

test('service order selection survives refresh only when still authorized',()=>{
 assert.equal(retainServiceOrderSelection('b',[{id:'a'},{id:'b'}]),'b');
 assert.equal(retainServiceOrderSelection('missing',[{id:'a'}]),'a');
 assert.equal(retainServiceOrderSelection('b',[]),'');
});
test('work package receipt confirms OS, document, next version and transition',()=>{
 const command={action:'complete' as const,key:'k',packageId:'p',expectedVersion:3,evidenceReference:'evidence'};
 const receipt={ok:true,action:'complete',resource:{type:'osWorkPackage',id:'p',orderId:'o',rowVersion:4,state:'done'}};
 assert.equal(confirmedWorkPackageReceipt(receipt,'o',command),true);
 assert.equal(confirmedWorkPackageReceipt({...receipt,resource:{...receipt.resource,orderId:'other'}},'o',command),false);
 assert.equal(confirmedWorkPackageReceipt({...receipt,resource:{...receipt.resource,rowVersion:3}},'o',command),false);
 assert.equal(confirmedWorkPackageReceipt({...receipt,resource:{...receipt.resource,state:'ready'}},'o',command),false);
});
test('customer purchase order registration must confirm initial version',()=>{
 const r={ok:true,resource:{type:'purchaseOrder',id:'po',rowVersion:1}};
 assert.equal(confirmedCommercialCommandReceipt(r,'po','purchase-orders',1),true);
 assert.equal(confirmedCommercialCommandReceipt({...r,resource:{...r.resource,rowVersion:2}},'po','purchase-orders',1),false);
 assert.equal(confirmedCommercialCommandReceipt({...r,resource:{...r.resource,type:'proposal'}},'po','purchase-orders',1),false);
});
test('newly assigned personal inbox work remains visible before the first event is recorded',()=>{
 const original={items:[{assignmentId:'assignment-a',needId:'need-a',orderId:null,events:null,status:'released'}]};
 const normalized=validateEmployeeInbox(original);
 assert.equal(normalized.length,1);
 assert.deepEqual(normalized[0].events,[]);
 assert.equal(normalized[0].assignmentId,'assignment-a');
 assert.equal(original.items[0].events,null);
 assert.deepEqual(validateEmployeeInbox({items:[{assignmentId:'a',needId:'n',events:['received'],status:'released'}]})[0].events,['received']);
});
test('employee inbox fails closed on missing identity or invalid event data',()=>{
 assert.throws(()=>validateEmployeeInbox({items:null}),/Caixa pessoal/);
 assert.throws(()=>validateEmployeeInbox({items:[{assignmentId:'a',events:[],status:'released'}]}),/Caixa pessoal/);
 assert.throws(()=>validateEmployeeInbox({items:[{assignmentId:'a',needId:'n',status:'released'}]}),/Caixa pessoal/);
 assert.throws(()=>validateEmployeeInbox({items:[{assignmentId:'a',needId:'n',events:['received',42],status:'released'}]}),/Caixa pessoal/);
});
