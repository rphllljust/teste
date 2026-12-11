import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const get=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('HML-only PDF upload is signed, scoped to ERP-owned order and verified in real NextCRM S3',()=>{
 const erp=get('app/api/orders/[id]/documents/upload/route.ts');
 const crm=get('integrations/nextcrm-bridge-overlay/app/api/internal/erp-document-upload/route.ts');
 const protocol=get('lib/integrations/nextcrm/bridge-protocol.ts');
 const gateway=get('integrations/nextcrm-hml-bridge-gateway/Caddyfile');
 const doc=get('integrations/nextcrm-bridge-overlay/app/api/internal/erp-document-authorization/route.ts');
 assert.match(protocol,/NEXTCRM_UPLOAD_PATH = '\/api\/internal\/erp-document-upload'/);
 assert.match(erp,/requestContext\(request,true\)/);
 assert.match(erp,/findOwnedOrder\(orderId,ctx\.actorId\)/);
 assert.match(erp,/resolveMappedIdentity\(ctx\.actorId\)/);
 assert.match(erp,/findAccountMapping\(owned\.clientId,identity\.tenantKey\)/);
 assert.match(erp,/verifyBridgeResponseForPath/);
 assert.match(erp,/signed\.origin!==HML_MINIO/);
 assert.match(erp,/const HML_BUCKET='cisne-s28-documents'/);
 assert.match(crm,/MINIO_BUCKET!=="cisne-s28-documents"/);
 assert.match(crm,/url\.pathname!=="\/"\+MINIO_BUCKET\+"\/"\+key/);
 assert.match(erp,/signed\.searchParams\.get\('X-Amz-Expires'\)!=='60'/);
 assert.match(erp,/method:'PUT'/);
 assert.match(erp,/authorizeAndPersistOrderDocumentLink/);
 assert.match(crm,/verifyBridgeRequestForPath/);
 assert.match(crm,/assertCanWriteAccount\(actor,d\.accountId\)/);
 assert.match(crm,/processing_status:"PENDING"/);
 assert.match(crm,/presignPut\(key,"application\/pdf",60\)/);
 assert.match(crm,/HeadObjectCommand/);
 assert.match(crm,/GetObjectCommand/);
 assert.match(crm,/processing_status:"READY"/);
 assert.match(crm,/DOCUMENT_IDEMPOTENCY_CONFLICT/);
 assert.match(crm,/createHash\("sha256"\)/);
 assert.match(gateway,/path .*erp-document-upload/);
 assert.match(doc,/document\.processing_status !== 'READY'/);
 for(const s of [erp,crm]){
  assert.match(s,/homologation/);
  assert.match(s,/superlote28/);
  assert.doesNotMatch(s,/ignoreHTTPSErrors|rejectUnauthorized:false|skipAuth|allowAllAccounts/);
 }
});
test('NextCRM overlay copies the same reviewed route into its HML application image',()=>{
 const docker=get('Dockerfile.nextcrm.production');
 const installer=get('scripts/install-nextcrm-bridge-overlay.mjs');
 assert.match(docker,/erp-document-upload\/route\.ts/);
 assert.match(installer,/erp-document-upload\/route\.ts/);
});
