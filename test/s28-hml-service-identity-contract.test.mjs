import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('S28 synthetic CRM service principal exists only behind HML and verified HMAC',()=>{
 const route=read('integrations/nextcrm-bridge-overlay/app/api/internal/erp-hml-service-identity/route.ts');
 assert.match(route,/RAILWAY_ENVIRONMENT_NAME==="homologation"/);
 assert.match(route,/CISNE_HML_RELEASE_CHANNEL==="superlote28"/);
 assert.match(route,/CISNE_HML_NEXTCRM_SYNTHETIC_SERVICE_CONFIRM!==APPROVAL/);
 assert.match(route,/verifyBridgeRequestForPath\(secret,raw,proof,NEXTCRM_HML_SERVICE_IDENTITY_PATH\)/);
 assert.match(route,/signBridgeResponseForPath\(/);
 assert.match(route,/userStatus:"ACTIVE"/);
 assert.match(route,/role:"user"/);
 assert.match(route,/password:null/);
 assert.match(route,/emailVerified:false/);
 assert.match(route,/user\.password!==null/);
 assert.match(route,/user\.name!==name/);
 assert.match(route,/const NAME="CISNE S28 HML Synthetic Integration Principal"/);
 assert.match(route,/ISOLATED_APPROVAL/);
 assert.match(route,/erpTenantId:z\.string\(\)\.uuid\(\)\.optional\(\)/);
 assert.match(route,/const isolated=parsed\.data\.purpose===ISOLATED_PURPOSE/);
 assert.doesNotMatch(route,/role:"admin"|role:"manager"/);
 const gateway=read('integrations/nextcrm-hml-bridge-gateway/Caddyfile');
 assert.match(gateway,/\/api\/internal\/erp-hml-service-identity/);
 const runtimeImage=read('Dockerfile.nextcrm.production');
 assert.match(runtimeImage,/COPY integrations\/nextcrm-bridge-overlay\/app\/api\/internal\/erp-hml-service-identity\/route\.ts \.\/app\/api\/internal\/erp-hml-service-identity\/route\.ts/);
 const installer=read('scripts/install-nextcrm-bridge-overlay.mjs');
 assert.match(installer,/erp-hml-service-identity\/route\.ts/);
});
test('HML identity attestation never overwrites existing CRM identity, revocation, or tenant rules',()=>{
 const provision=read('lib/integrations/nextcrm/hml-service-identity-provision.ts');
 assert.match(provision,/RAILWAY_ENVIRONMENT_NAME!=='homologation'/);
 assert.match(provision,/NEXTCRM_HML_SERVICE_IDENTITY_PATH/);
 assert.match(provision,/verifyBridgeResponseForPath\(/);
 assert.match(provision,/cisne-s28-hml-uat-synthetic/);
 assert.match(provision,/rows\.length!==2/);
 assert.match(provision,/rows\[0\]\.actor_id===rows\[1\]\.actor_id/);
 assert.match(provision,/S28_HML_SERVICE_EXISTING_IDENTITY_CONFLICT/);
 assert.match(provision,/ON CONFLICT \(erp_actor_id\) DO NOTHING/);
 assert.match(provision,/o\.last_error_code='IDENTITY_MAPPING_REQUIRED'/);
 assert.match(provision,/await conn\.query\('ROLLBACK'\)/);
 const worker=read('scripts/nextcrm-automatic-sync.ts');
 assert.ok(worker.indexOf('provisionS28HmlServiceIdentity(db)')<worker.indexOf('processOutbox(db)'));
});

test('S30 HML denial logging remains HMAC-scoped, explicit and secret-free',()=>{
 const route=read('integrations/nextcrm-bridge-overlay/app/api/internal/erp-hml-service-identity/route.ts');
 const verified=route.indexOf('if(!verifyBridgeRequestForPath(secret,raw,proof,NEXTCRM_HML_SERVICE_IDENTITY_PATH))');
 for(const code of [
  'CISNE_HML_SERVICE_IDENTITY_DENIED_INVALID_SCOPE',
  'CISNE_HML_SERVICE_IDENTITY_DENIED_ISOLATED_OPT_IN',
  'CISNE_HML_SERVICE_IDENTITY_DENIED_ISOLATED_ALLOWLIST'
 ]){
  const at=route.indexOf(code);
  assert.ok(at>verified,'denial '+code+' must be reachable only after HMAC verification');
  assert.equal((route.match(new RegExp(code,'g'))||[]).length,1);
 }
 assert.doesNotMatch(route,/console\.(?:log|warn|error)\([^\n]*(?:secret|tenantId|erpTenantId|requestId|headers|raw)/i);
 assert.match(route,/!allowed\.includes\(parsed\.data\.erpTenantId\?\?""\)/);
 assert.match(route,/return reply\(404,\{authorized:false\}\)/);
});
