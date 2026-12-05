import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmedPayableCreation,confirmedPayablePayment} from '../app/payables-command-receipt';

test('payable creation confirms the exact persisted obligation ID',()=>{
 assert.equal(confirmedPayableCreation({id:'expected'},'expected'),true);
 assert.equal(confirmedPayableCreation({id:'other'},'expected'),false);
 assert.equal(confirmedPayableCreation({},'expected'),false);
});

test('payment and reversal require the authoritative resource and command key',()=>{
 const receipt={ok:true,resource:{type:'payablePayment',id:'key',payableId:'payable'}};
 assert.equal(confirmedPayablePayment(receipt,'record_payment','key','payable'),true);
 assert.equal(confirmedPayablePayment(receipt,'reverse_payment','key','payable'),false);
 assert.equal(confirmedPayablePayment(receipt,'record_payment','different','payable'),false);
 assert.equal(confirmedPayablePayment(receipt,'record_payment','key','other'),false);
 assert.equal(confirmedPayablePayment({...receipt,ok:false},'record_payment','key','payable'),false);
});
