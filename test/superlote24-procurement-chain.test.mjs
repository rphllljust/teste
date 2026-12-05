import test from 'node:test';
import assert from 'node:assert/strict';
import {chooseProcurementSelection,confirmedProcurementReceipt} from '../app/ProcurementWorkspace.tsx';

const order={id:'order-a',rowVersion:3,supplierId:'supplier-a'};

test('a linked purchase order remains selected when an unrelated queue page refreshes',()=>{
 assert.equal(chooseProcurementSelection('order-a',[{id:'other'}],'','order-a'),'order-a','linked order survives refresh');
 assert.equal(chooseProcurementSelection('order-a',[{id:'other'}],'',''),'other','ordinary selection follows visible queue');
 assert.equal(chooseProcurementSelection('order-a',[],'order-a',''),'order-a','deep link survives empty page');
});

test('stock receipt requires the server to confirm originating purchase order',()=>{
 const action={type:'receive',order};
 const valid={ok:true,resource:{type:'procurementReceipt',id:'receipt-a',orderId:order.id}};
 assert.equal(confirmedProcurementReceipt(valid,action,'idempotency-key'),true);
 assert.equal(confirmedProcurementReceipt({...valid,resource:{...valid.resource,orderId:'other'}},action,'idempotency-key'),false);
 assert.equal(confirmedProcurementReceipt({ok:true,resource:{id:'receipt-a'}},action,'idempotency-key'),false);
});

test('purchase order commands and supplier invoice require authoritative version or payable linkage',()=>{
 const command={type:'command',command:'approve',order};
 assert.equal(confirmedProcurementReceipt({ok:true,resource:{type:'supplierPurchaseOrder',id:order.id,rowVersion:4}},command,'key'),true);
 assert.equal(confirmedProcurementReceipt({ok:true,resource:{type:'supplierPurchaseOrder',id:order.id,rowVersion:3}},command,'key'),false);
 const invoice={type:'supplierInvoice',order};
 assert.equal(confirmedProcurementReceipt({ok:true,resource:{type:'procurementSupplierInvoice',id:'key',payableId:'key',orderId:order.id}},invoice,'key'),true);
 assert.equal(confirmedProcurementReceipt({ok:true,resource:{type:'procurementSupplierInvoice',id:'key',payableId:'other',orderId:order.id}},invoice,'key'),false);
});
