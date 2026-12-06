import test from 'node:test';
import assert from 'node:assert/strict';
import {provisionS28HmlRafael,RAFAEL_HML_CONFIRM} from './provision-s28-hml-rafael.mjs';

const base={
 RAILWAY_ENVIRONMENT_NAME:'homologation',
 CISNE_HML_RELEASE_CHANNEL:'superlote28',
 CISNE_HML_NAMED_LOGIN:'rafael',
 CISNE_STAGING_ACTOR_ID:'hml-shared-owner-A',
 CISNE_STAGING_LOGIN_HASH:'a'.repeat(64),
 CISNE_HML_RAFAEL_PROVISION_CONFIRM:RAFAEL_HML_CONFIRM
};
function fake({identity={identity_state:'unlinked',identity_actor_id:null},tenants=['tenant-a']}={}){
 const calls=[];
 const client={async query(sql,params=[]){
  calls.push({sql,params});
  if(sql.includes('SELECT identity_actor_id,identity_state'))
   return {rows:[identity]};
  if(sql.includes('SELECT DISTINCT m.tenant_id'))
   return {rows:tenants.map(tenant_id=>({tenant_id}))};
  if(sql.includes('SELECT 1 FROM enterprise_tenant_memberships'))
   return {rows:[{one:1}]};
  if(sql.includes('UPDATE cisne_erp_owner_declarations'))
   return {rowCount:1,rows:[]};
  return {rows:[],rowCount:1};
 }};
 return {client,calls};
}
test('explicit HML-only confirmation is mandatory, never production',async()=>{
 const a=fake();
 assert.deepEqual(await provisionS28HmlRafael(a.client,{...base,CISNE_HML_RAFAEL_PROVISION_CONFIRM:undefined}),{state:'disabled'});
 assert.equal(a.calls.length,0);
 await assert.rejects(provisionS28HmlRafael(a.client,{...base,RAILWAY_ENVIRONMENT_NAME:'production'}),
  /HML_RAFAEL_PROVISION_PRECONDITIONS_NOT_MET/);
 assert.equal(a.calls.length,0);
});
test('explicit HML provisioning creates separate owner and audit in one transaction',async()=>{
 const a=fake();
 assert.deepEqual(await provisionS28HmlRafael(a.client,base),{state:'created_verified_owner'});
 const membership=a.calls.find(x=>x.sql.includes('INSERT INTO enterprise_tenant_memberships'));
 const update=a.calls.find(x=>x.sql.includes('UPDATE cisne_erp_owner_declarations'));
 assert.equal(membership.params[0],'tenant-a');
 assert.ok(membership.params[1].startsWith('hml-s28-rafael-'));
 assert.notEqual(membership.params[1],base.CISNE_STAGING_ACTOR_ID);
 assert.equal(update.params[0],membership.params[1]);
 assert.ok(a.calls.some(x=>x.sql.includes('INSERT INTO enterprise_permission_events')));
 assert.equal(a.calls.at(-1).sql,'COMMIT');
});
test('ambiguous tenant membership refuses all role writes and rolls back',async()=>{
 const a=fake({tenants:['tenant-a','tenant-b']});
 await assert.rejects(provisionS28HmlRafael(a.client,base),
  /HML_RAFAEL_REQUIRES_ONE_AUTHORIZED_OWNER_TENANT/);
 assert.equal(a.calls.some(x=>x.sql.includes('INSERT INTO enterprise_tenant_memberships')),false);
 assert.equal(a.calls.at(-1).sql,'ROLLBACK');
});
test('verified existing owner is never reassigned or overwritten',async()=>{
 const a=fake({identity:{identity_state:'verified',identity_actor_id:'existing-owner-B'}});
 assert.deepEqual(await provisionS28HmlRafael(a.client,base),{state:'already_verified'});
 assert.equal(a.calls.some(x=>x.sql.includes('INSERT INTO enterprise_tenant_memberships')),false);
 assert.equal(a.calls.at(-1).sql,'COMMIT');
});
