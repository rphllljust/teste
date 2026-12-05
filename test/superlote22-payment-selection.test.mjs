import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPaymentRunDraft,updatePayableSelection} from '../lib/ui/payment-run-selection.ts';

const payable=(n)=>({id:'title-'+n,supplier:'Fornecedor '+n,sourceReference:'DOC-'+n,
 outstandingScaled:String(n*10000),dueDate:'2026-12-20'});
test('selection carries only 50 explicit payables across 100k available server records',()=>{
 let selected={};
 for(let n=1;n<=100000;n++){
  if(n<=51)selected=updatePayableSelection(selected,payable(n),true);
 }
 assert.equal(Object.keys(selected).length,50);
 assert.ok(selected['title-1']);
 assert.ok(!selected['title-51']);
 selected=updatePayableSelection(selected,payable(1),false);
 selected=updatePayableSelection(selected,payable(51),true);
 assert.equal(Object.keys(selected).length,50);
 assert.ok(selected['title-51']);
});
test('draft retains financial input and source identity when server page changes',()=>{
 let selected=updatePayableSelection({},payable(7),true);
 selected=updatePayableSelection(selected,payable(201),true);
 const draft=buildPaymentRunDraft(selected,{'title-7':'12.5000'},n=>n);
 assert.deepEqual(draft,[{payableId:'title-7',amount:'12.5000'},
  {payableId:'title-201',amount:'2010000'}]);
 assert.equal(Object.keys(selected).length,2);
});
test('removing a document cannot accidentally remove another selected document',()=>{
 const one=payable(3),two=payable(5);
 const both=updatePayableSelection(updatePayableSelection({},one,true),two,true);
 const after=updatePayableSelection(both,one,false);
 assert.deepEqual(Object.keys(after),['title-5']);
 assert.equal(Object.keys(both).length,2);
});
