import test from 'node:test';
import assert from 'node:assert/strict';
import {provisionS28HmlAbrahim,ABRAHIM_HML_CONFIRM} from './provision-s28-hml-abrahim.mjs';

const env={
 RAILWAY_ENVIRONMENT_NAME:'homologation',
 CISNE_HML_RELEASE_CHANNEL:'superlote28',
 CISNE_HML_NAMED_LOGIN:'rafael',
 CISNE_HML_ABRAHIM_PROVISION_CONFIRM:ABRAHIM_HML_CONFIRM,
 CISNE_HML_OWNER_A_LOGIN_HASH:'a'.repeat(64)
};
function fixture({owner={identity_actor_id:null,identity_state:'unlinked'},
 tenantRows=[{tenant_id:'tenant-hml',rafael_actor:'actor-rafael'}],
 memberRows=[{one:1}],updated=1}={}){
 const calls=[];
 const client={async query(sql,params=[]){
  calls.push({sql,params});
  if(sql.includes('SELECT t.id AS tenant_id'))return {rows:tenantRows};
  if(sql.includes('FROM cisne_erp_owner_declarations')&&sql.includes("owner_key='abrahim'"))return {rows:[owner]};
  if(sql.includes('SELECT 1 FROM enterprise_tenant_memberships'))return {rows:memberRows};
  if(sql.includes('UPDATE cisne_erp_owner_declarations'))return {rowCount:updated,rows:[]};
  return {rows:[],rowCount:1};
 }};
 return {client,calls};
}
test('Abrahim HML bootstrap must be separately approved and never runs in production',async()=>{
 const f=fixture();
 assert.deepEqual(await provisionS28HmlAbrahim(f.client,{...env,CISNE_HML_ABRAHIM_PROVISION_CONFIRM:undefined}),{state:'disabled'});
 assert.equal(f.calls.length,0);
 await assert.rejects(provisionS28HmlAbrahim(f.client,{...env,RAILWAY_ENVIRONMENT_NAME:'production'}),/HML_ABRAHIM_PROVISION_PRECONDITIONS_NOT_MET/);
 assert.equal(f.calls.length,0);
});
test('Abrahim joins only the verified Rafael synthetic tenant with distinct audited actor',async()=>{
 const f=fixture();
 assert.deepEqual(await provisionS28HmlAbrahim(f.client,env),{state:'created_verified_owner'});
 const membership=f.calls.find(c=>c.sql.includes('INSERT INTO enterprise_tenant_memberships'));
 assert.equal(membership.params[0],'tenant-hml');
 assert.match(membership.params[1],/^hml-s28-abrahim-/);
 assert.notEqual(membership.params[1],'actor-rafael');
 assert.ok(f.calls.some(c=>c.sql.includes('INSERT INTO enterprise_permission_events')));
 assert.equal(f.calls.at(-1).sql,'COMMIT');
});
test('Abrahim is rejected without unique verified synthetic tenant',async()=>{
 for(const tenantRows of [[],[{tenant_id:'a',rafael_actor:'r'},{tenant_id:'b',rafael_actor:'r'}]]){
  const f=fixture({tenantRows});
  await assert.rejects(provisionS28HmlAbrahim(f.client,env),/HML_ABRAHIM_REQUIRES_VERIFIED_RAFAEL_SYNTHETIC_TENANT/);
  assert.equal(f.calls.some(c=>c.sql.includes('INSERT INTO enterprise_tenant_memberships')),false);
  assert.equal(f.calls.at(-1).sql,'ROLLBACK');
 }
});
test('Previously verified Abrahim is not changed on startup',async()=>{
 const f=fixture({owner:{identity_actor_id:'actor-abrahim',identity_state:'verified'}});
 assert.deepEqual(await provisionS28HmlAbrahim(f.client,env),{state:'already_verified'});
 assert.equal(f.calls.some(c=>c.sql.includes('INSERT INTO enterprise_tenant_memberships')),false);
 assert.equal(f.calls.at(-1).sql,'COMMIT');
});
test('Conflicting Abrahim identity cannot impersonate Rafael',async()=>{
 const f=fixture({owner:{identity_actor_id:'actor-rafael',identity_state:'verified'}});
 await assert.rejects(provisionS28HmlAbrahim(f.client,env),/HML_ABRAHIM_OWNER_IDENTITY_CONFLICT/);
 assert.equal(f.calls.at(-1).sql,'ROLLBACK');
});
