import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {randomUUID} from 'node:crypto';

// Exercise the production function body, not a reimplemented decision tree.
// The Prisma and Inngest boundary is substituted; no real tenant records are touched.
const raw=readFileSync(new URL('../integrations/nextcrm-bridge-overlay/inngest/functions/cisne-account-sync-receipt.ts',import.meta.url),'utf8');
assert.match(raw,/export const cisneAccountSyncReceipt=/);
const executable=raw.replace(/^import .*\r?\n/gm,'')
 .replace('export const cisneAccountSyncReceipt=','const cisneAccountSyncReceipt=')
 +'\n cisneAccountSyncReceipt;';
class NonRetriableError extends Error {constructor(message){super(message);this.name='NonRetriableError';}}
const tenant='s30-test-hml',erpClientId=randomUUID(),accountId=randomUUID(),erpEventId=randomUUID();
function instance(account){
 let calls=0;
 const handler=runInNewContext(executable,{
  inngest:{createFunction:(_configuration,fn)=>fn},
  NonRetriableError,
  prismadb:{crm_Accounts:{findUnique:async()=>{calls++;return account;}}},
  process:{env:{CISNE_NEXTCRM_INSTANCE_KEY:tenant}},
  console:{info:()=>{}},
 });
 const event={id:randomUUID(),data:{erp_client_id:erpClientId,account_id:accountId,
  tenant_key:tenant,erp_event_id:erpEventId,operation:'create',schema_version:1}};
 const run=(overrides={})=>handler({event:{...event,...overrides,
   data:{...event.data,...(overrides.data||{})}},
  runId:'0123456789ABCDEFGHIJ',attempt:0,
  step:{run:async(_name,fn)=>fn()}});
 return {run,get calls(){return calls;}};
}
test('ASYNC-08 missing persisted account stays retriable for eventual creation',async()=>{
 const app=instance(null);
 await assert.rejects(app.run(),error=>error.name==='Error'&&
  error.message==='CISNE_SYNC_ACCOUNT_NOT_PERSISTED');
 assert.equal(app.calls,1);
});
test('ASYNC-10 revoked account cannot trigger retry or fake success',async()=>{
 const app=instance({id:accountId,external_ref:erpClientId,deletedAt:new Date().toISOString()});
 await assert.rejects(app.run(),error=>error.name==='NonRetriableError'&&
  error.message==='CISNE_SYNC_ACCOUNT_REVOKED');
 assert.equal(app.calls,1);
});
test('ASYNC-10 conflicting ERP reference is a terminal authorization mismatch',async()=>{
 const app=instance({id:accountId,external_ref:randomUUID(),deletedAt:null});
 await assert.rejects(app.run(),error=>error.name==='NonRetriableError'&&
  error.message==='CISNE_SYNC_ACCOUNT_REFERENCE_MISMATCH');
 assert.equal(app.calls,1);
});
test('ASYNC-10 tenant mismatch is rejected before any Prisma read',async()=>{
 const app=instance({id:accountId,external_ref:erpClientId,deletedAt:null});
 await assert.rejects(app.run({data:{tenant_key:'wrong-hml-tenant'}}),
  error=>error.name==='NonRetriableError'&&error.message==='CISNE_SYNC_TENANT_SCOPE_MISMATCH');
 assert.equal(app.calls,0);
});
test('ASYNC-10 malformed event is rejected before any Prisma read',async()=>{
 const app=instance({id:accountId,external_ref:erpClientId,deletedAt:null});
 await assert.rejects(app.run({data:{erp_client_id:'invalid'}}),
  error=>error.name==='NonRetriableError'&&error.message==='CISNE_SYNC_EVENT_SCHEMA_INVALID');
 assert.equal(app.calls,0);
});
test('ASYNC-08/10 valid receipt only succeeds after matching persisted active account',async()=>{
 const app=instance({id:accountId,external_ref:erpClientId,deletedAt:null});
 const result=await app.run();
 assert.equal(result.accepted,true);
 assert.equal(result.account_id,accountId);
 assert.equal(result.erp_event_id,erpEventId);
 assert.equal(app.calls,1);
});
