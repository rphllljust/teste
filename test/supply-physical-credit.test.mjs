import test from 'node:test';
import assert from 'node:assert/strict';
import {creditPhysicalReceiptMilli as credit} from '../lib/domain/supply-receipt-credit.ts';

const v=(allocatedMilli,earlierAllocatedMilli,acceptedMilli,postedStockMilli)=>
 credit({allocatedMilli,earlierAllocatedMilli,acceptedMilli,postedStockMilli});

test('no physical credit for zero receipts, unreconciled stock and negative claims',()=>{
 assert.equal(v('5500','0','0','0'),'0');
 assert.equal(v('5500','0','5500','0'),'0');
 assert.equal(v('5500','0','5500','5400'),'0');
 assert.throws(()=>v('-1','0','1','1'),/NEGATIVE_SUPPLY_EVIDENCE/);
});
test('two OS claims cannot both credit the same partially received PO line',()=>{
 assert.equal(v('4000','0','5000','5000'),'4000');
 assert.equal(v('4000','4000','5000','5000'),'1000');
 assert.equal(v('4000','8000','5000','5000'),'0');
 const total=BigInt(v('4000','0','5000','5000'))+
  BigInt(v('4000','4000','5000','5000'));
 assert.equal(total,5000n);
});
test('full receipt credits every claim only once, including identical timestamps',()=>{
 assert.equal(v('3500','0','8000','8000'),'3500');
 assert.equal(v('4500','3500','8000','8000'),'4500');
});
