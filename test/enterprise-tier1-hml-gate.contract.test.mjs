import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve,dirname} from 'node:path';

const script=resolve(dirname(fileURLToPath(import.meta.url)),'hml-strict-three-persona-uat.mjs');
const keys=[
 'CISNE_HML_OWNER_A_LOGIN','CISNE_HML_OWNER_A_PASSPHRASE',
 'CISNE_HML_OWNER_B_LOGIN','CISNE_HML_OWNER_B_PASSPHRASE',
 'CISNE_HML_EMPLOYEE_LOGIN','CISNE_HML_EMPLOYEE_PASSPHRASE',
 'CISNE_HML_UAT_TENANT_ID','CISNE_HML_UAT_NEED_ID',
];
const launch=(extra={})=>{
 const env={...process.env,CI:'true',CISNE_HML_INDIVIDUAL_UAT_REQUIRED:'1'};
 for(const key of keys)delete env[key];
 return spawnSync(process.execPath,[script],{env:{...env,...extra},encoding:'utf8',timeout:3500});
};
test('three-persona UAT gate never emits a green verdict without provisioned identities',()=>{
 const r=launch();
 assert.notEqual(r.status,0);
 assert.match(r.stderr,/NO_GO: three distinct fully provisioned user credentials/);
 assert.doesNotMatch(r.stdout,/PROOF_COMPLETE/);
});
test('duplicate login names are rejected before any network request',()=>{
 const r=launch({
  CISNE_HML_OWNER_A_LOGIN:'owner-same',
  CISNE_HML_OWNER_B_LOGIN:'owner-same',
  CISNE_HML_EMPLOYEE_LOGIN:'employee',
  CISNE_HML_OWNER_A_PASSPHRASE:'a'.repeat(32),
  CISNE_HML_OWNER_B_PASSPHRASE:'b'.repeat(32),
  CISNE_HML_EMPLOYEE_PASSPHRASE:'c'.repeat(32),
 });
 assert.notEqual(r.status,0);
 assert.match(r.stderr,/NO_GO: three distinct fully provisioned user credentials/);
});
test('a fixture-less 3-persona probe fails before contacting Railway',()=>{
 const r=launch({
  CISNE_HML_OWNER_A_LOGIN:'owner-a',
  CISNE_HML_OWNER_B_LOGIN:'owner-b',
  CISNE_HML_EMPLOYEE_LOGIN:'employee',
  CISNE_HML_OWNER_A_PASSPHRASE:'a'.repeat(32),
  CISNE_HML_OWNER_B_PASSPHRASE:'b'.repeat(32),
  CISNE_HML_EMPLOYEE_PASSPHRASE:'c'.repeat(32),
 });
 assert.notEqual(r.status,0);
 assert.match(r.stderr,/NO_GO: an approved tenant and a persisted service-need fixture/);
});
