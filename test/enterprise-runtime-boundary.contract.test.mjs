import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateStagingIdentityBootstrap,BOOTSTRAP_CONFIRMATION} from '../scripts/staging-identity-policy.mjs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const valid={
 RAILWAY_ENVIRONMENT_NAME:'staging',
 CISNE_STAGING_AUTH_MODE:'individual',
 CISNE_HML_IDENTITY_BOOTSTRAP_CONFIRM:BOOTSTRAP_CONFIRMATION,
 CISNE_HML_OWNER_A_ACTOR_ID:'11111111-1111-4111-8111-111111111111',
 CISNE_HML_OWNER_A_LOGIN:'owner_a',
 CISNE_HML_OWNER_A_PASSPHRASE:'a'.repeat(32),
 CISNE_HML_OWNER_B_ACTOR_ID:'22222222-2222-4222-8222-222222222222',
 CISNE_HML_OWNER_B_LOGIN:'owner_b',
 CISNE_HML_OWNER_B_PASSPHRASE:'b'.repeat(32),
 CISNE_HML_EMPLOYEE_ACTOR_ID:'33333333-3333-4333-8333-333333333333',
 CISNE_HML_EMPLOYEE_LOGIN:'operator_1',
 CISNE_HML_EMPLOYEE_PASSPHRASE:'c'.repeat(32),
};
test('identity creation requires a deliberate action in staging, never a runtime restart',()=>{
 for(const patch of [
  {RAILWAY_ENVIRONMENT_NAME:'production'},
  {CISNE_STAGING_AUTH_MODE:'shared'},
  {CISNE_HML_IDENTITY_BOOTSTRAP_CONFIRM:undefined},
 ]){
  assert.throws(()=>validateStagingIdentityBootstrap({...valid,...patch}),
   /HML_BOOTSTRAP_EXPLICIT_STAGING_CONFIRMATION_REQUIRED/);
 }
 assert.deepEqual(validateStagingIdentityBootstrap(valid).map(x=>x.role),
  ['owner','owner','operator']);
});
test('identity bootstrap cannot alias, duplicate, or use weak credentials',()=>{
 for(const patch of [
  {CISNE_HML_OWNER_B_ACTOR_ID:valid.CISNE_HML_OWNER_A_ACTOR_ID},
  {CISNE_HML_EMPLOYEE_LOGIN:valid.CISNE_HML_OWNER_A_LOGIN},
  {CISNE_HML_OWNER_A_PASSPHRASE:'weak'},
  {CISNE_HML_OWNER_B_LOGIN:'owner alias'},
  {CISNE_HML_UAT_TENANT_ID:'not-a-uuid'},
 ])assert.throws(()=>validateStagingIdentityBootstrap({...valid,...patch}),/HML_BOOTSTRAP_/);
});
test('container boot cannot modify identities or reset lockouts',()=>{
 const start=read('scripts/start-staging-with-hml-identities.mjs');
 assert.match(start,/spawn\('pnpm'/);
 assert.match(start,/HML_START_REQUIRES_INDIVIDUAL_AUTH/);
 assert.doesNotMatch(start,/from 'pg'|hashPersonalPassword|\.query\(|provision\(|DELETE FROM|UPDATE enterprise_tenant_memberships/);
 const bootstrap=read('scripts/bootstrap-staging-identities.mjs');
 assert.match(bootstrap,/validateStagingIdentityBootstrap\(process\.env\)/);
 assert.match(bootstrap,/SELECT role,status FROM enterprise_tenant_memberships/);
 assert.match(bootstrap,/HML_BOOTSTRAP_EXISTING_MEMBERSHIP_REQUIRES_MANUAL_REVIEW/);
 assert.match(bootstrap,/HML_BOOTSTRAP_EXISTING_LOGIN_REQUIRES_MANUAL_REVIEW/);
 assert.doesNotMatch(bootstrap,/DELETE FROM cisne_login_attempts|ON CONFLICT\(actor_id\) DO UPDATE/);
});
test('Railway readiness checks schema and ledger, not fixed tenant or business data',()=>{
 const health=read('app/api/health/ready/route.ts');
 assert.match(health,/to_regclass/);
 assert.match(health,/0042_cash_transfer_reversal_dates/);
 assert.match(health,/0036_cisne_individual_auth_and_evidence/);
 assert.match(health,/status:503/);
 assert.doesNotMatch(health,/COUNT\(\*\)=49|COUNT\(\*\)=1|owner_key='abrahim'|owner_key='rafael'/);
});
