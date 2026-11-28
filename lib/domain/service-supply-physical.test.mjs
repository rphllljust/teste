import test from 'node:test';
import assert from 'node:assert/strict';
import {reconciledReceiptCapMilli as cap} from './service-supply-physical.mjs';

test('approved supplier PO is not evidence of physical receipt',()=>{
 assert.equal(cap('5500','0','0','0'),0n);
 assert.equal(cap('5500','2000','0','0'),0n);
 assert.equal(cap('5500','2000','1500','0'),0n);
});
test('partial reconciled delivery cannot be overstated as fully delivered',()=>{
 assert.equal(cap('5500','2000','2000','0'),2000n);
 assert.equal(cap('1500','2000','2000','0'),1500n);
});
test('the same receipt cannot be counted twice across chronologically prior allocations',()=>{
 assert.equal(cap('5500','2000','2000','1500'),500n);
 assert.equal(cap('5500','2000','2000','2000'),0n);
 assert.equal(cap('5500','2000','2000','3500'),0n);
});
test('bigint milli-unit precision is preserved without floating point approximation',()=>{
 assert.equal(cap('9007199254740994','9007199254740995','9007199254740995','1'),9007199254740994n);
});
