import test from 'node:test';
import assert from 'node:assert/strict';
import {parseEnterpriseCents,formatEnterpriseCents,enterpriseCentsDifference} from './enterprise-money.ts';

test('formats R$ values to exact cents without float precision loss',()=>{
 assert.equal(formatEnterpriseCents('450000'),'R$ 4.500,00');
 assert.equal(formatEnterpriseCents('1'),'R$ 0,01');
 assert.equal(formatEnterpriseCents('9007199254740993'),'R$ 90.071.992.547.409,93');
 assert.equal(formatEnterpriseCents('-9007199254740993'),'-R$ 90.071.992.547.409,93');
 assert.equal(formatEnterpriseCents('0'),'R$ 0,00');
});
test('calculates exact signed nominal difference, never clamps unexpected credit',()=>{
 assert.equal(enterpriseCentsDifference('9007199254740993','9007199254740992'),'1');
 assert.equal(enterpriseCentsDifference('100','101'),'-1');
 assert.equal(formatEnterpriseCents(enterpriseCentsDifference('100','101')),'-R$ 0,01');
 assert.equal(enterpriseCentsDifference('100','100'),'0');
});
test('invalid business numbers render unknown, not fake zero or NaN',()=>{
 for(const value of [null,undefined,'','1.5','NaN','1e10',1,Infinity]){
  assert.equal(parseEnterpriseCents(value),null);
  assert.equal(formatEnterpriseCents(value),'Indisponível');
  assert.equal(enterpriseCentsDifference('100',value),null);
 }
});
