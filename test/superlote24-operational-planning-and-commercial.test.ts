import test from 'node:test';
import assert from 'node:assert/strict';
import {retainServiceOrderSelection} from '../app/ServiceOperationsWorkspace';
import {confirmedWorkPackageReceipt,validateWorkPlan} from '../app/EnterpriseServiceOrderWorkPlan';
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

test('OS planning accepts only its own authorized page and coherent server totals',()=>{
 const row={id:'package-1',reference:'WP-1',title:'Entrega',state:'ready',rowVersion:2,
  plannedHoursScaled:'20000',plannedCostScaled:'450000'};
 const summary={total:1,active:1,done:0,running:0,drafts:0,cancelled:0,overdue:0,
  plannedCostScaled:'450000',plannedHoursScaled:'20000',attributedCostScaled:'0',varianceScaled:'450000'};
 const report={orderId:'order-1',orderStatus:'PREPARED',items:[row],
  pageInfo:{page:1,pageSize:25,total:1,hasMore:false,filter:'all'},summary,
  history:[],professionals:[],warnings:[]};
 assert.equal(validateWorkPlan(report,'order-1',1,'all'),true);
 assert.equal(validateWorkPlan(report,'another',1,'all'),false);
 assert.equal(validateWorkPlan(report,'order-1',2,'all'),false);
 assert.equal(validateWorkPlan({...report,items:[]},'order-1',1,'all'),false);
 assert.equal(validateWorkPlan({...report,pageInfo:{...report.pageInfo,hasMore:true}},'order-1',1,'all'),false);
 assert.equal(validateWorkPlan({...report,items:[{...row,rowVersion:0}]},'order-1',1,'all'),false);
 assert.equal(validateWorkPlan({...report,items:[{...row,plannedCostScaled:'NaN'}]},'order-1',1,'all'),false);
 assert.equal(validateWorkPlan({...report,items:[{...row,state:'done'}]},'order-1',1,'ready'),false);
 assert.equal(validateWorkPlan({...report,summary:{...summary,varianceScaled:'err'}},'order-1',1,'all'),false);
 assert.equal(validateWorkPlan({...report,history:null},'order-1',1,'all'),false);
});
