import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectSignedHmlPrerequisites} from '../scripts/hml-superlote22-preflight.mjs';

const tenant='12345678-1234-4234-8234-123456789abc';
const need='98765432-4321-4432-8432-123456789abc';
const complete=()=>({
  CISNE_HML_TENANT_ID:tenant,
  CISNE_HML_UAT_TENANT_ID:tenant,
  CISNE_HML_UAT_NEED_ID:need,
  CISNE_HML_OWNER_A_LOGIN:'owner-test-a',
  CISNE_HML_OWNER_A_PASSPHRASE:'test-only-A'.repeat(4),
  CISNE_HML_OWNER_B_LOGIN:'owner-test-b',
  CISNE_HML_OWNER_B_PASSPHRASE:'test-only-B'.repeat(4),
  CISNE_HML_EMPLOYEE_LOGIN:'operator-test',
  CISNE_HML_EMPLOYEE_PASSPHRASE:'test-only-C'.repeat(4),
});

test('missing secret manager mapping blocks all signed probes, without misclassifying as failed',()=>{
  assert.deepEqual(inspectSignedHmlPrerequisites({}),
    {personal_ready:false,domains_ready:false,journey_ready:false});
});
test('all required inputs authorize execution, never imply successful login or acceptance',()=>{
  assert.deepEqual(inspectSignedHmlPrerequisites(complete()),
    {personal_ready:true,domains_ready:true,journey_ready:true});
});
test('missing persisted need blocks 26-stage job but not authorized individual and domain probes',()=>{
  const env=complete();delete env.CISNE_HML_UAT_NEED_ID;
  assert.deepEqual(inspectSignedHmlPrerequisites(env),
    {personal_ready:true,domains_ready:true,journey_ready:false});
});
test('signed domain inspection can use UAT tenant, but strict personal UAT requires its explicit tenant',()=>{
  const env=complete();delete env.CISNE_HML_TENANT_ID;
  assert.deepEqual(inspectSignedHmlPrerequisites(env),
    {personal_ready:false,domains_ready:true,journey_ready:true});
});
test('duplicate logins, inadequate passphrases, and malformed IDs fail closed',()=>{
  const duplicate=complete();duplicate.CISNE_HML_OWNER_B_LOGIN=duplicate.CISNE_HML_OWNER_A_LOGIN;
  assert.ok(Object.values(inspectSignedHmlPrerequisites(duplicate)).every(x=>!x));
  const short=complete();short.CISNE_HML_EMPLOYEE_PASSPHRASE='too-short';
  assert.ok(Object.values(inspectSignedHmlPrerequisites(short)).every(x=>!x));
  const invalid=complete();invalid.CISNE_HML_TENANT_ID='fabricated';
  invalid.CISNE_HML_UAT_TENANT_ID='fabricated';
  assert.ok(Object.values(inspectSignedHmlPrerequisites(invalid)).every(x=>!x));
});
test('preflight output contains only disposition booleans, never account or secret values',()=>{
  const env=complete(),serialized=JSON.stringify(inspectSignedHmlPrerequisites(env));
  for(const value of Object.values(env))assert.ok(!serialized.includes(value));
  assert.deepEqual(Object.keys(inspectSignedHmlPrerequisites(env)),
    ['personal_ready','domains_ready','journey_ready']);
});
