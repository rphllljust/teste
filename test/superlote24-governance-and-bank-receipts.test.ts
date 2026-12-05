import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmedApprovalDecision} from '../lib/ui/approval-decision-receipt';
import {confirmedBankReconciliationCommand} from '../app/BankReconciliationWorkspace';
import {confirmedBankBatchReceipt} from '../app/BankReconciliationBatchPanel';

test('workflow approval rejects HTTP 2xx for wrong request, state or version',()=>{
 assert.equal(confirmedApprovalDecision({id:'a',state:'approved',rowVersion:2},'a',1,'approve'),true);
 assert.equal(confirmedApprovalDecision({id:'b',state:'approved',rowVersion:2},'a',1,'approve'),false);
 assert.equal(confirmedApprovalDecision({id:'a',state:'approved',rowVersion:1},'a',1,'approve'),false);
 assert.equal(confirmedApprovalDecision({id:'a',state:'rejected',rowVersion:2},'a',1,'approve'),false);
});
test('bank single command confirms persisted event ID, including replay',()=>{
 assert.equal(confirmedBankReconciliationCommand({id:'key',replayed:true},'key'),true);
 assert.equal(confirmedBankReconciliationCommand({id:'other'},'key'),false);
 assert.equal(confirmedBankReconciliationCommand({},'key'),false);
});
test('bank preview and commit require exactly the submitted count and batch identity',()=>{
 const items=[{lineId:'l1'}];
 assert.equal(confirmedBankBatchReceipt({mode:'preview',ready:true,count:1,items},'preview','s1','k1',1),true);
 assert.equal(confirmedBankBatchReceipt({mode:'preview',ready:true,count:0,items},'preview','s1','k1',1),false);
 assert.equal(confirmedBankBatchReceipt({mode:'commit',ok:true,count:1,items,batchId:'k1',statementId:'s1'},'commit','s1','k1',1),true);
 assert.equal(confirmedBankBatchReceipt({mode:'commit',ok:true,count:1,items,batchId:'k2',statementId:'s1'},'commit','s1','k1',1),false);
 assert.equal(confirmedBankBatchReceipt({mode:'commit',ok:true,count:1,items,batchId:'k1',statementId:'s2'},'commit','s1','k1',1),false);
});
