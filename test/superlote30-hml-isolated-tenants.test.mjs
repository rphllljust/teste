import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {provisionS30HmlIsolatedTenants} from '../lib/integrations/nextcrm/hml-tenant-identity-provision.ts';
import {
 NEXTCRM_HML_SERVICE_IDENTITY_PATH,verifyBridgeRequestForPath,
 signBridgeResponseForPath,
} from '../lib/integrations/nextcrm/bridge-protocol.ts';

const IDs={tenants:[randomUUID(),randomUUID()],actors:[randomUUID(),randomUUID()],
 subjects:[randomUUID(),randomUUID()]};
const KEY='cisne-s30-tenants-ci';
const SECRET=randomBytes(32).toString('hex');
const CONFIRM='HML_ONLY_NEXTCRM_TENANT_IDENTITY_V1';
const snapshot={...process.env};
const originalFetch=globalThis.fetch;
function setEnvironment(){
 Object.assign(process.env,{
  RAILWAY_ENVIRONMENT_NAME:'homologation',CISNE_HML_RELEASE_CHANNEL:'superlote28',
  CISNE_NEXTCRM_SYNC_WORKER:'enabled',
  CISNE_HML_NEXTCRM_ISOLATED_TENANTS_CONFIRM:CONFIRM,
  CISNE_HML_NEXTCRM_ISOLATED_TENANT_IDS:IDs.tenants.join(','),
  CISNE_NEXTCRM_BASE_URL:'http://nextcrm-gateway-hml.railway.internal:8080',
  CISNE_NEXTCRM_INSTANCE_KEY:KEY,CISNE_NEXTCRM_BRIDGE_SECRET:SECRET,
 });
}
function makePool({sharedOwner=false,multipleMembership=false,legacyMap=false,
 failAfterFirstInsert=false,existingSubjectClaim=null}={}){
 const state={began:false,committed:false,rolledBack:false,inserts:[],outbox:[]};
 const owners=IDs.tenants.map((id,i)=>({tenant_id:id,actor_id:sharedOwner?IDs.actors[0]:IDs.actors[i]}));
 const old=legacyMap?[{erp_actor_id:IDs.actors[0],nextcrm_subject_id:IDs.subjects[0],
  instance_key:KEY,active:true,verified_at:new Date(),verified_by:'cisne-s28-hml-bridge'}]:[];
 const query=async(sql,args=[])=>{
  sql=sql.trim().replace(/\s+/g,' ');
  if(sql.includes('SELECT t.id AS tenant_id,d.identity_actor_id AS actor_id'))
   return {rows:owners,rowCount:owners.length};
  if(sql.includes('count(DISTINCT tenant_id)'))
   return {rows:[{count:multipleMembership?'2':'1'}],rowCount:1};
  if(sql.includes('WHERE nextcrm_subject_id=ANY(')){
   const rows=existingSubjectClaim?[{erp_actor_id:randomUUID(),
    nextcrm_subject_id:IDs.subjects[0],instance_key:KEY,
    active:existingSubjectClaim==='active'}]:[];
   return {rows,rowCount:rows.length};
  }
  if(sql.includes('FROM nextcrm_erp_identity_mappings'))
   return {rows:old,rowCount:old.length};
  if(sql.startsWith('SELECT t.id FROM enterprise_tenants'))
   return {rows:[{id:args[0]}],rowCount:1};
  if(sql.includes('pg_advisory_xact_lock'))return {rows:[{}],rowCount:1};
  if(sql.startsWith('BEGIN')){state.began=true;return {rows:[],rowCount:null};}
  if(sql.startsWith('COMMIT')){state.committed=true;return {rows:[],rowCount:null};}
  if(sql.startsWith('ROLLBACK')){state.rolledBack=true;return {rows:[],rowCount:null};}
  if(sql.includes('INSERT INTO nextcrm_erp_identity_mappings')){
   state.inserts.push(args);
   if(failAfterFirstInsert&&state.inserts.length===2)throw Error('CI_SYNTHETIC_DB_FAILURE');
   return {rows:[{erp_actor_id:args[0]}],rowCount:1};
  }
  if(sql.includes('UPDATE nextcrm_erp_sync_outbox')){
   state.outbox.push(args[0]);return {rows:[],rowCount:1};
  }
  throw Error('UNEXPECTED_SQL '+sql.trim().slice(0,90));
 };
 return {state,query,connect:async()=>({query,release:()=>{}})};
}
function installSignedCrm({collision=false}={}){
 const records=[];
 globalThis.fetch=async(input,options)=>{
  assert.equal(String(input),'http://nextcrm-gateway-hml.railway.internal:8080'+NEXTCRM_HML_SERVICE_IDENTITY_PATH);
  assert.equal(options.method,'POST');
  assert.equal(options.redirect,'error');
  const request=JSON.parse(options.body);
  const proof={timestamp:options.headers['X-Cisne-Bridge-Timestamp'],
   nonce:options.headers['X-Cisne-Bridge-Nonce'],
   signature:options.headers['X-Cisne-Bridge-Signature']};
  assert.equal(verifyBridgeRequestForPath(SECRET,options.body,proof,NEXTCRM_HML_SERVICE_IDENTITY_PATH),true);
  assert.equal(request.tenantKey,KEY);
  assert.equal(request.purpose,'cisne-s30-hml-isolated-tenant');
  assert.ok(IDs.tenants.includes(request.erpTenantId));
  records.push(request.erpTenantId);
  const n=IDs.tenants.indexOf(request.erpTenantId);
  const data={authorized:true,purpose:request.purpose,tenantKey:KEY,
   erpTenantId:request.erpTenantId,serviceSubjectId:IDs.subjects[collision?0:n]};
  const body=JSON.stringify(data);
  return new Response(body,{status:200,headers:{
   'x-cisne-bridge-response-signature':
    signBridgeResponseForPath(SECRET,body,200,proof,NEXTCRM_HML_SERVICE_IDENTITY_PATH),
  }});
 };
 return records;
}
test.after(()=>{globalThis.fetch=originalFetch;
 for(const key of Object.keys(process.env))if(!(key in snapshot))delete process.env[key];
 Object.assign(process.env,snapshot);
});
test('S30 isolated tenant enrollment stays completely inactive without operator opt-in',async()=>{
 setEnvironment();
 delete process.env.CISNE_HML_NEXTCRM_ISOLATED_TENANTS_CONFIRM;
 const pool=makePool();
 assert.deepEqual(await provisionS30HmlIsolatedTenants(pool),{state:'disabled'});
 assert.equal(pool.state.inserts.length,0);
});
test('S30 isolated tenant never runs on production or with invalid tenant cardinality',async()=>{
 setEnvironment();
 const pool=makePool();
 process.env.RAILWAY_ENVIRONMENT_NAME='production';
 await assert.rejects(()=>provisionS30HmlIsolatedTenants(pool),/S30_TENANT_PROVISION_NOT_HML/);
 process.env.RAILWAY_ENVIRONMENT_NAME='homologation';
 process.env.CISNE_HML_NEXTCRM_ISOLATED_TENANT_IDS=IDs.tenants[0];
 await assert.rejects(()=>provisionS30HmlIsolatedTenants(pool),/S30_TENANT_EXACT_TWO_IDS_REQUIRED/);
 assert.equal(pool.state.inserts.length,0);
});
test('S30 rejects shared owners, multi-membership and legacy identity before CRM attestation',async()=>{
 setEnvironment();
 for(const variant of [
  {sharedOwner:true,code:/S30_TENANT_OWNER_NOT_INDEPENDENT/},
  {multipleMembership:true,code:/S30_TENANT_OWNER_MULTIPLE_ACTIVE_MEMBERSHIPS/},
  {legacyMap:true,code:/S30_TENANT_EXISTING_MAPPING_REQUIRES_GOVERNED_MIGRATION/},
 ]){
  let fetchCount=0;
  globalThis.fetch=async()=>{fetchCount++;throw Error('CRM SHOULD NOT HAVE BEEN CALLED');};
  const pool=makePool(variant);
  await assert.rejects(()=>provisionS30HmlIsolatedTenants(pool),variant.code);
  assert.equal(fetchCount,0);
  assert.equal(pool.state.inserts.length,0);
 }
});
test('S30 attests two distinct CRM subjects and commits two tenant-bound, independent ERP mappings',async()=>{
 setEnvironment();
 const requests=installSignedCrm();
 const pool=makePool();
 const result=await provisionS30HmlIsolatedTenants(pool);
 assert.deepEqual(result,{state:'verified',tenants:2,created:2,alreadyVerified:0,requeued:2});
 assert.equal(pool.state.committed,true);
 assert.equal(pool.state.rolledBack,false);
 assert.equal(requests.length,2);
 assert.deepEqual(new Set(requests),new Set(IDs.tenants));
 assert.equal(pool.state.inserts.length,2);
 assert.deepEqual(new Set(pool.state.inserts.map(x=>x[1])),new Set(IDs.subjects));
 for(const [index,tenantId] of IDs.tenants.entries()){
  const inserted=pool.state.inserts.find(x=>x[0]===IDs.actors[index]);
  assert.equal(inserted[1],IDs.subjects[index]);
  assert.equal(inserted[3],'cisne-s30-tenant:'+tenantId);
 }
});
test('S30 rejects CRM principal collision before writing any ERP mapping',async()=>{
 setEnvironment();
 installSignedCrm({collision:true});
 const pool=makePool();
 await assert.rejects(()=>provisionS30HmlIsolatedTenants(pool),/S30_TENANT_PRINCIPAL_COLLISION/);
 assert.equal(pool.state.inserts.length,0);
});
test('S30 rejects CRM subject claimed by another ERP owner, even when revoked',async()=>{
 setEnvironment();
 installSignedCrm();
 for(const existingSubjectClaim of ['active','revoked']){
  const pool=makePool({existingSubjectClaim});
  await assert.rejects(()=>provisionS30HmlIsolatedTenants(pool),
   /S30_TENANT_PRINCIPAL_ALREADY_BOUND/);
  assert.equal(pool.state.began,true);
  assert.equal(pool.state.committed,false);
  assert.equal(pool.state.rolledBack,true);
  assert.equal(pool.state.inserts.length,0);
  assert.equal(pool.state.outbox.length,0);
 }
});
test('S30 refuses partial SQL commit and rolls back when second tenant insert fails',async()=>{
 setEnvironment();
 installSignedCrm();
 const pool=makePool({failAfterFirstInsert:true});
 await assert.rejects(()=>provisionS30HmlIsolatedTenants(pool),/CI_SYNTHETIC_DB_FAILURE/);
 assert.equal(pool.state.began,true);
 assert.equal(pool.state.committed,false);
 assert.equal(pool.state.rolledBack,true);
});

test('S30 signed-denial vs unsigned failure is diagnosed without accepting an invalid principal',async()=>{
 setEnvironment();
 const variants=[
  {signed:true,status:404,code:/S30_TENANT_ATTESTATION_SIGNED_DENIAL_HTTP_404/},
  {signed:true,status:503,code:/S30_TENANT_ATTESTATION_SIGNED_DENIAL_HTTP_503/},
  {signed:false,status:404,code:/S30_TENANT_ATTESTATION_UNVERIFIED_HTTP_404/},
  {signed:false,status:200,code:/S30_TENANT_ATTESTATION_UNVERIFIED_HTTP_200/},
 ];
 for(const variant of variants){
  globalThis.fetch=async(_url,options)=>{
   const proof={timestamp:options.headers['X-Cisne-Bridge-Timestamp'],
    nonce:options.headers['X-Cisne-Bridge-Nonce']};
   const body=JSON.stringify({authorized:false});
   const signature=variant.signed
    ? signBridgeResponseForPath(SECRET,body,variant.status,proof,NEXTCRM_HML_SERVICE_IDENTITY_PATH)
    : 'v1='+('0'.repeat(64));
   return new Response(body,{status:variant.status,
    headers:{'x-cisne-bridge-response-signature':signature}});
  };
  const db=makePool();
  await assert.rejects(()=>provisionS30HmlIsolatedTenants(db),variant.code);
  assert.equal(db.state.committed,false);
  assert.equal(db.state.inserts.length,0);
  assert.equal(db.state.outbox.length,0);
 }
});
