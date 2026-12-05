import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmedExecutionReceipt} from '../app/ExecutionWorkspace';

const key='11111111-1111-4111-8111-111111111111';
const original='22222222-2222-4222-8222-222222222222';
const reversal='33333333-3333-4333-8333-333333333333';
const report={key,command:'report' as const,entry:null};
const voidAction={key,command:'void' as const,entry:{id:original} as never};

test('report accepts only the persisted entry matching the idempotency key',()=>{
 assert.doesNotThrow(()=>confirmedExecutionReceipt({ok:true,resource:{type:'executionEntry',id:key}},report));
 assert.throws(()=>confirmedExecutionReceipt({ok:true},report));
 assert.throws(()=>confirmedExecutionReceipt({ok:true,resource:{type:'executionEntry',id:original}},report));
});

test('reversal must identify the original entry and a valid reversal document',()=>{
 assert.doesNotThrow(()=>confirmedExecutionReceipt({ok:true,resource:{type:'executionReversal',id:reversal,reversesId:original}},voidAction));
 assert.throws(()=>confirmedExecutionReceipt({ok:true,resource:{type:'executionReversal',id:reversal,reversesId:key}},voidAction));
 assert.throws(()=>confirmedExecutionReceipt({ok:true,resource:{type:'executionReversal',id:'invalid',reversesId:original}},voidAction));
});
