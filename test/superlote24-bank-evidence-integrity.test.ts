import test from 'node:test';
import assert from 'node:assert/strict';
import {bankBatchSelectionSignature,confirmedBankBatchReceipt} from '../app/BankReconciliationBatchPanel';
import {confirmedAssistedMatchReceipt,confirmedBankStatementImport} from '../app/BankReconciliationWorkspace';

const selected=[
 {lineId:'line-a',targetType:'receipt' as const,targetId:'receipt-a',amountScaled:'125000'},
 {lineId:'line-b',targetType:'payment' as const,targetId:'payment-b',amountScaled:'-231000'},
];
const reviewed=[
 {lineId:'line-b',targetType:'payment',targetId:'payment-b',amountScaled:'231000',effectiveDate:'2026-12-03'},
 {lineId:'line-a',targetType:'receipt',targetId:'receipt-a',amountScaled:'125000',effectiveDate:'2026-12-04'},
];

test('bank preview verifies exact source, destination, sign-normalized amount and complete set',()=>{
 const preview={mode:'preview',ready:true,count:2,items:reviewed};
 assert.equal(confirmedBankBatchReceipt(preview,'preview','statement-1','key-1',2,selected),true);
 assert.equal(confirmedBankBatchReceipt({...preview,items:[reviewed[0],reviewed[0]]},
  'preview','statement-1','key-1',2,selected),false);
 assert.equal(confirmedBankBatchReceipt({...preview,items:[reviewed[0],{...reviewed[1],targetId:'another'}]},
  'preview','statement-1','key-1',2,selected),false);
 assert.equal(confirmedBankBatchReceipt({...preview,items:[reviewed[0],{...reviewed[1],amountScaled:'126000'}]},
  'preview','statement-1','key-1',2,selected),false);
 assert.equal(confirmedBankBatchReceipt({...preview,items:[reviewed[0],{...reviewed[1],targetType:'payment'}]},
  'preview','statement-1','key-1',2,selected),false);
 assert.equal(confirmedBankBatchReceipt(preview,'preview','statement-1','key-1',2,
  [selected[0],selected[0]]),false);
 assert.equal(confirmedBankBatchReceipt(preview,'preview','statement-1','key-1',2,selected.slice(0,1)),false);
 assert.equal(confirmedBankBatchReceipt({...preview,count:1},'preview','statement-1','key-1',2,selected),false);
});

test('confirmed bank batch refuses mismatched statement, idempotency key and wrong links',()=>{
 const commit={mode:'commit',ok:true,count:2,items:reviewed,batchId:'key-1',statementId:'statement-1'};
 assert.equal(confirmedBankBatchReceipt(commit,'commit','statement-1','key-1',2,selected),true);
 assert.equal(confirmedBankBatchReceipt({...commit,statementId:'other'},'commit','statement-1','key-1',2,selected),false);
 assert.equal(confirmedBankBatchReceipt({...commit,batchId:'other'},'commit','statement-1','key-1',2,selected),false);
 assert.equal(confirmedBankBatchReceipt({...commit,items:[{...reviewed[0],lineId:'other'},reviewed[1]]},
  'commit','statement-1','key-1',2,selected),false);
 assert.equal(confirmedBankBatchReceipt({...commit,ok:false},'commit','statement-1','key-1',2,selected),false);
});

test('bank preview fingerprint changes with source statement, destination or amount',()=>{
 const original=bankBatchSelectionSignature('statement-1',selected);
 assert.notEqual(original,bankBatchSelectionSignature('statement-2',selected));
 assert.notEqual(original,bankBatchSelectionSignature('statement-1',[{...selected[0],amountScaled:'125001'},selected[1]]));
 assert.notEqual(original,bankBatchSelectionSignature('statement-1',[{...selected[0],targetId:'other'},selected[1]]));
 assert.equal(original,bankBatchSelectionSignature('statement-1',selected.map(row=>({...row}))));
});

test('assisted bank receipt must identify exactly every persisted event and financial link',()=>{
 const links=[
 {id:'event-a',lineId:'line-a',targetType:'receipt',targetId:'receipt-a'},
 {id:'event-b',lineId:'line-b',targetType:'payment',targetId:'payment-b'},
 ];
 const receipt={id:'command-1',statementId:'statement-1',matched:2,links};
 assert.equal(confirmedAssistedMatchReceipt(receipt,'command-1','statement-1',selected),true);
 assert.equal(confirmedAssistedMatchReceipt({...receipt,links:[links[1],links[0]]},
  'command-1','statement-1',selected),true);
 assert.equal(confirmedAssistedMatchReceipt({...receipt,matched:undefined},'command-1','statement-1',selected),false);
 assert.equal(confirmedAssistedMatchReceipt({...receipt,matched:1},'command-1','statement-1',selected),false);
 assert.equal(confirmedAssistedMatchReceipt({...receipt,links:[]},'command-1','statement-1',selected),false);
 assert.equal(confirmedAssistedMatchReceipt({...receipt,id:'other'},'command-1','statement-1',selected),false);
 assert.equal(confirmedAssistedMatchReceipt({...receipt,statementId:'other'},'command-1','statement-1',selected),false);
 assert.equal(confirmedAssistedMatchReceipt({...receipt,links:[links[0],links[0]]},
  'command-1','statement-1',selected),false);
 assert.equal(confirmedAssistedMatchReceipt({...receipt,links:[links[0],{...links[1],id:'event-a'}]},
  'command-1','statement-1',selected),false);
 assert.equal(confirmedAssistedMatchReceipt({...receipt,links:[links[0],{...links[1],targetId:'other'}]},
  'command-1','statement-1',selected),false);
});

test('manual bank statement import must confirm exact document identity, not just HTTP success',()=>{
 assert.equal(confirmedBankStatementImport({id:'requested-id'},'requested-id'),true);
 assert.equal(confirmedBankStatementImport({id:'another'},'requested-id'),false);
 assert.equal(confirmedBankStatementImport({},'requested-id'),false);
 assert.equal(confirmedBankStatementImport({ok:true},'requested-id'),false);
});
