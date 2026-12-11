import test from 'node:test';
import assert from 'node:assert/strict';
import {sortEnterprisePage} from '../app/components/enterprise/EnterpriseSmartGrid';
import {validateProcureToPayPortfolio} from '../app/EnterpriseProcureToPayPortfolio';

test('enterprise grid sorts a large authorized page with one key extraction per item and stable ties',()=>{
 const rows=Array.from({length:200},(_,i)=>({id:i,amount:i%10}));
 let calls=0;
 const sorted=sortEnterprisePage(rows,{key:'amount',title:'Amount',render:()=>null,text:()=>'',sortValue:r=>{calls++;return r.amount;}},'desc');
 assert.equal(calls,rows.length);
 assert.deepEqual(sorted.slice(0,3).map(x=>x.id),[9,19,29]);
 assert.deepEqual(rows.slice(0,3).map(x=>x.id),[0,1,2]);
});
test('portfolio refuses unauthoritative source, missing financial fields and mismatched pagination',()=>{
 const row={id:'o1',phase:'payment',flags:[],alerts:[],orderScaled:'100',payableScaled:'100',
  paidScaled:'25',outstandingScaled:'75',attributedScaled:'0'};
 const valid={source:'owner_scoped_postgresql_documentary_evidence',
  items:[row],pageInfo:{page:2,total:50,hasMore:true},summary:{pageOrders:1},warnings:[]};
 assert.equal(validateProcureToPayPortfolio(valid,2),true);
 assert.equal(validateProcureToPayPortfolio({...valid,source:'untrusted'},2),false);
 assert.equal(validateProcureToPayPortfolio(valid,3),false);
 assert.equal(validateProcureToPayPortfolio({...valid,items:[{...row,outstandingScaled:'invalid'}]},2),false);
});
