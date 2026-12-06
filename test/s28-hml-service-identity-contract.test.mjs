import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('S28 synthetic CRM service principal exists only behind HML and verified HMAC',()=>{
 const route=read('integrations/nextcrm-bridge-overlay/app/api/internal/erp-hml-service-identity/route.ts');
 assert.match(route,/RAILWAY_ENVIRONMENT_NAME==="homologation"/);
 assert.match(route,/CISNE_HML_RELEASE_CHANNEL==="superlote28"/);
 assert.match(route,/CISNE_HML_NEXTCRM_SYNTHETIC_SERVICE_CONFIRM===APPROVAL/);
 assert.match(route,/verifyBridgeRequestForPath\(secret,raw,proof,NEXTCRM_HML_SERVICE_IDENTITY_PATH\)/);
 assert.match(route,/signBridgeResponseForPath\(/);
 assert.match(route,/userStatus:"ACTIVE"/);
 assert.match(route,/role:"user"/);
 assert.match(route,/password:null/);
 assert.match(route,/emailVerified:false/);
 assert.match(route,/user\.password!==null/);
 assert.doesNotMatch(route,/role:"admin"|role:"manager"/);
 const gateway=read('integrations/nextcrm-hml-bridge-gateway/Caddyfile');
 assert.match(gateway,/\/api\/internal\/erp-hml-service-identity/);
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
