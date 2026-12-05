import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectHmlWriteGates} from '../scripts/hml-gate-diagnostics.mjs';
const sha='a'.repeat(40);
const ready={
 RAILWAY_ENVIRONMENT_NAME:'staging',
 RAILWAY_ENVIRONMENT_ID:'c241a855-68b7-4d75-a722-b6a42c8581e9',
 CISNE_STAGING_AUTH_MODE:'individual',
 CISNE_HML_JOB_CONFIRM:'STAGING_ONLY_SIGNED_UAT',
 CISNE_HML_JOB_WRITE:'EXECUTE',
 CISNE_HML_EXPECT_SHA:sha,
 CISNE_HML_FLEET_WRITE:'DISABLED',
 CISNE_HML_FINANCE_WRITE:'DISABLED',
 CISNE_HML_PROCUREMENT_WRITE:'DISABLED',
 CISNE_HML_INVENTORY_WRITE:'DISABLED',
};
test('fleet and finance policies each accept only their own isolated write flag',()=>{
 assert.deepEqual(inspectHmlWriteGates('fleet',{...ready,CISNE_HML_FLEET_WRITE:'APPROVED'}),[]);
 assert.deepEqual(inspectHmlWriteGates('finance',{...ready,CISNE_HML_FINANCE_WRITE:'APPROVED'}),[]);
 assert.deepEqual(inspectHmlWriteGates('fleet',{...ready,CISNE_HML_FINANCE_WRITE:'APPROVED'}).map(x=>x.name),['CISNE_HML_FLEET_WRITE']);
 assert.deepEqual(inspectHmlWriteGates('finance',{...ready,CISNE_HML_FLEET_WRITE:'APPROVED',CISNE_HML_FINANCE_WRITE:'APPROVED'}).map(x=>x.name),['CISNE_HML_FLEET_WRITE']);
});
test('read-only flags cannot silently authorize any financial or fleet business write',()=>{
 for(const kind of ['fleet','finance']){
  const missing=inspectHmlWriteGates(kind,{...ready,CISNE_HML_JOB_WRITE:'DISABLED'});
  assert.ok(missing.some(x=>x.name==='CISNE_HML_JOB_WRITE'));
  assert.ok(missing.every(x=>x.reason==='policy_mismatch'));
 }
});
test('stale identity, missing flags and wrong staging environment are fail-closed',()=>{
 const errors=inspectHmlWriteGates('fleet',{
  ...ready,RAILWAY_ENVIRONMENT_ID:'wrong',
  CISNE_HML_EXPECT_SHA:undefined,
  CISNE_HML_FLEET_WRITE:undefined,
 });
 assert.deepEqual(errors,[
  {name:'RAILWAY_ENVIRONMENT_ID',reason:'policy_mismatch'},
  {name:'CISNE_HML_EXPECT_SHA',reason:'absent'},
  {name:'CISNE_HML_FLEET_WRITE',reason:'absent'},
 ]);
});
test('diagnostics include only allowlisted policy key names; never environment values',()=>{
 const secret='CANARY_SECRET_NO_SHOW_'+sha;
 const result=inspectHmlWriteGates('finance',{
  ...ready,CISNE_HML_JOB_WRITE:secret,CISNE_HML_FINANCE_WRITE:secret,
  CISNE_HML_P2P_DEPLOY_TOKEN:secret,DATABASE_URL:secret,
  CISNE_HML_OWNER_A_PASSPHRASE:secret,
 });
 const json=JSON.stringify(result);
 assert.equal(json.includes(secret),false);
 assert.equal(json.includes('DATABASE_URL'),false);
 assert.equal(json.includes('PASSPHRASE'),false);
 assert.deepEqual(result.map(x=>x.name),['CISNE_HML_JOB_WRITE','CISNE_HML_FINANCE_WRITE']);
 assert.throws(()=>inspectHmlWriteGates('production',ready),/UNRECOGNIZED_HML_GATE_KIND/);
});
