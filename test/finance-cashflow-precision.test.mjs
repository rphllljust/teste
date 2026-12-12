import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildDailyFinancialFlow} from '../lib/domain/finance-cashflow.mjs';
test('cash uses exact integers beyond double precision and preserves BRL 4 decimals',()=>{
 const amount='900719925474099312345678';
 const result=buildDailyFinancialFlow({
  receivables:[{date:'2027-01-20',amount}],payables:[{date:'2027-01-20',amount:'2'}],
  receipts:[{date:'2027-01-20',amount:'50001'},{date:'2027-01-20',amount:'-20001'}],
  payments:[{date:'2027-01-20',amount:'5000'},{date:'2027-01-20',amount:'-2000'}],
 });
 assert.equal(result.items[0].projectedIn,amount);
 assert.equal(result.items[0].netProjected,(BigInt(amount)-2n).toString());
 assert.equal(result.summary.realizedIn,'30000');
 assert.equal(result.summary.realizedOut,'3000');
 assert.equal(result.items[0].netRealized,'27000');
});
test('reversal-only days remain signed instead of incorrectly increasing cash realization',()=>{
 const result=buildDailyFinancialFlow({receivables:[],payables:[],
  receipts:[{date:'2027-01-21',amount:'-10000'}],payments:[{date:'2027-01-21',amount:'-2000'}]});
 assert.equal(result.items[0].netRealized,'-8000');
 assert.equal(result.summary.realizedIn,'-10000');
 assert.throws(()=>buildDailyFinancialFlow({receivables:[{date:'invalid',amount:'3'}],payables:[],receipts:[],payments:[]}));
});
test('internal transfers are visible on each event date and do not alter consolidated net cash',()=>{
 const result=buildDailyFinancialFlow({receivables:[{date:'2027-02-01',amount:'700'}],payables:[],
  receipts:[{date:'2027-02-01',amount:'100'}],payments:[],transfers:[
   {date:'2027-02-01',direction:'out',amount:'250'},{date:'2027-02-01',direction:'in',amount:'250'},
   {date:'2027-02-03',direction:'in',amount:'250'},{date:'2027-02-03',direction:'out',amount:'250'},
  ]});
 assert.equal(result.items[0].netRealized,'100');
 assert.equal(result.items[0].internalTransferOut,'250');
 assert.equal(result.items[0].internalTransferIn,'250');
 assert.equal(result.items[1].date,'2027-02-03');
 assert.equal(result.items[1].internalTransferOut,'250');
 assert.equal(result.items[1].internalTransferIn,'250');
 assert.equal(result.items[1].netRealized,'0');
 assert.equal(result.summary.internalTransferIn,'500');
 assert.equal(result.summary.internalTransferOut,'500');
 assert.equal(result.summary.netRealized,'100');
});

// The reversal implementation must keep PostgreSQL BIGINT values as decimal
// strings until compared by BigInt. A Number conversion silently rounds old
// ledger amounts beyond 2^53 and could create a misvalued reversal journal.
test('REL-06 financial reversals preserve historical BIGINT exactness without Number rounding',()=>{
 const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
 const finance=read('lib/application/finance.ts');
 assert.equal((finance.match(/amount:String\(row\.amount\)/g)||[]).length>=2,true);
 assert.doesNotMatch(finance,/reversal(?:Settlement|Payment)Id:input\.[^\n]*amount:Number\(row\.amount\)/);
 for(const [path,id] of [
  ['lib/application/receivable-posting.ts','reverseReceiptPostingIfAny'],
  ['lib/application/payable-posting.ts','reversePayablePaymentPostingIfAny'],
 ]){
  const code=read(path);
  const start=code.indexOf('export async function '+id);
  assert.ok(start>0,id+' must exist');
  const handler=code.slice(start);
  assert.match(handler,/amount:string;effectiveDate:string;requestHash:string/);
  assert.match(handler,/BigInt\(String\(row\.amount\)\)!==BigInt\(input\.amount\)/);
  assert.match(handler,/BigInt\(String\(l\.debit\)\)/);
  assert.match(handler,/BigInt\(String\(l\.credit\)\)/);
  assert.doesNotMatch(handler,/Number\(row\.amount\)|Number\(l\.debit\)|Number\(l\.credit\)/);
 }
 const huge='9007199254740993';
 assert.equal(BigInt(huge).toString(),huge);
 assert.notEqual(String(Number(huge)),huge,'historical bigint would round through Number');
});
