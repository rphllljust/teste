import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {cisneSyncReceiptEventId} from '../integrations/nextcrm-bridge-overlay/lib/erp-bridge/account-sync-receipt-id.ts';
const tenantKey='ci-runtime-2026',erpClientId=randomUUID(),accountId=randomUUID(),sourceEventId=randomUUID();
const base={tenantKey,erpClientId,accountId,sourceEventId,operation:'create',changes:{name:'First name'}};

test('ASYNC-09: one immutable ERP outbox ID survives CREATE to UPDATE retry',()=>{
 const first=cisneSyncReceiptEventId(base);
 const retry=cisneSyncReceiptEventId({...base,operation:'update',changes:{name:'Different name',description:null}});
 const third=cisneSyncReceiptEventId({...base,accountId:randomUUID(),operation:'update',changes:{website:'https://example.invalid'}});
 assert.equal(first,retry);
 assert.equal(retry,third);
 assert.match(first,/^cisne-[a-f0-9]{64}$/);
});

test('ASYNC-09: dedup is scoped to tenant, ERP client, outbox event UUID',()=>{
 const id=cisneSyncReceiptEventId(base);
 assert.notEqual(id,cisneSyncReceiptEventId({...base,tenantKey:'other-valid-hml'}));
 assert.notEqual(id,cisneSyncReceiptEventId({...base,erpClientId:randomUUID()}));
 assert.notEqual(id,cisneSyncReceiptEventId({...base,sourceEventId:randomUUID()}));
});

test('ASYNC-09: UUID letter case cannot create a duplicate event',()=>{
 assert.equal(
  cisneSyncReceiptEventId(base),
  cisneSyncReceiptEventId({...base,sourceEventId:sourceEventId.toUpperCase(),erpClientId:erpClientId.toUpperCase()}));
});

test('ASYNC-09: direct CRM mutations without sourceEventId retain previous content hash contract',()=>{
 const noSource={tenantKey,erpClientId,accountId,operation:'update',changes:{email:'a@example.invalid',name:'Safe'}};
 const before='cisne-'+createHash('sha256').update(JSON.stringify([
  tenantKey,erpClientId,accountId,'update',
  Object.entries(noSource.changes).sort(([a],[b])=>a.localeCompare(b)),
 ])).digest('hex');
 assert.equal(cisneSyncReceiptEventId(noSource),before);
 assert.equal(cisneSyncReceiptEventId(noSource),
  cisneSyncReceiptEventId({...noSource,changes:{name:'Safe',email:'a@example.invalid'}}));
 assert.notEqual(before,cisneSyncReceiptEventId({...noSource,changes:{name:'Changed'}}));
});

test('ASYNC-09: sourceEventId input must be a well formed UUID',()=>{
 assert.throws(()=>cisneSyncReceiptEventId({...base,sourceEventId:'bad'}),/CISNE_SYNC_SOURCE_EVENT_INVALID/);
 assert.throws(()=>cisneSyncReceiptEventId({...base,sourceEventId:123}),/CISNE_SYNC_SOURCE_EVENT_INVALID/);
});

test('ASYNC-09: 1000 distinct durable outbox IDs produce 1000 distinct ingress IDs',()=>{
 const ids=new Set(Array.from({length:1000},()=>cisneSyncReceiptEventId({
  ...base,sourceEventId:randomUUID(),
 })));
 assert.equal(ids.size,1000);
});

test('ASYNC-09: identical event identity is reproducible after 1000 benign changes',()=>{
 const original=cisneSyncReceiptEventId(base);
 for(let i=0;i<1000;i++){
  const current=cisneSyncReceiptEventId({...base,operation:i%2?'create':'update',
   changes:{name:'name'+i,website:'https://example.invalid/'+i}});
  assert.equal(current,original);
 }
});
