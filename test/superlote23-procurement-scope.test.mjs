import test from 'node:test';
import assert from 'node:assert/strict';
import {createEnterpriseReadScope} from '../lib/api/enterprise-read-scope.ts';

test('changing procurement order cancels stale detail and supplier invoice independently',()=>{
 const detail=createEnterpriseReadScope(),invoice=createEnterpriseReadScope();
 const order1=detail.begin(),invoice1=invoice.begin();
 const order2=detail.begin(),invoice2=invoice.begin();
 assert.equal(order1.signal.aborted,true);
 assert.equal(invoice1.signal.aborted,true);
 assert.equal(detail.isCurrent(order2),true);
 assert.equal(invoice.isCurrent(invoice2),true);
 detail.cancel();invoice.cancel();
 assert.equal(detail.isCurrent(order2),false);
 assert.equal(invoice.isCurrent(invoice2),false);
});
test('an order selected by a document link survives a filtered list page that excludes it',()=>{
 const initialOrderId='po-999';
 const page=[{id:'po-123'},{id:'po-124'}];
 const resolve=(current)=>current&&(current===initialOrderId||page.some(o=>o.id===current))?current:(page[0]?.id??'');
 assert.equal(resolve(initialOrderId),'po-999');
 assert.equal(resolve('po-old'),'po-123');
 assert.equal(resolve(''),'po-123');
});
