import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const auth=read('app/api/auth/staging-login/route.ts');
const http=read('lib/api/http.ts');
const boundary=read('lib/api/staging-access.mjs');
const session=read('lib/api/staging-session.mjs');
const origin=read('lib/api/mutation-origin.mjs');
const bridge=read('lib/integrations/nextcrm/config.ts');
const sync=read('lib/integrations/nextcrm/automatic-sync.ts');
const gate=read('scripts/staging-ci-release-gate.mjs');

test('S28 HML refuses untrusted identity headers and retains actual HMAC session boundary',()=>{
 assert.match(http,/\['staging','homologation'\]\.includes/);
 assert.match(http,/validateStagingSession\(request\)/);
 assert.match(boundary,/environment !== 'homologation'/);
 assert.match(session,/\['staging','homologation'\]\.includes/);
 assert.match(auth,/environmentAllowed\(\)/);
 assert.match(auth,/validOrigin\(\)/);
 assert.match(auth,/CISNE_STAGING_LOGIN_HASH/);
 assert.match(origin,/cisne-erp-hml-homologation\.up\.railway\.app/);
});

test('S28 HML uses dedicated private CRM host and allows worker only on owned ERP database',()=>{
 assert.match(bridge,/NEXTCRM_HML28_PRIVATE_ORIGIN = 'http:\/\/nextcrm-gateway-hml\.railway\.internal:8080'/);
 assert.match(sync,/url\.hostname==='cisne-postgres-hml\.railway\.internal'/);
 assert.match(sync,/CISNE_HML_RELEASE_CHANNEL==='superlote28'/);
 assert.match(sync,/CISNE_NEXTCRM_SYNC_WORKER==='enabled'/);
});

test('S28 release verifies exact branch + completed fullstack, PostgreSQL and E2E checks',()=>{
 assert.match(gate,/assertApprovedS28StagingRelease/);
 assert.match(gate,/NO_GO:S28_RELEASE_BRANCH_MOVED/);
 assert.match(gate,/CISNE full-stack checks/);
 assert.match(gate,/PostgreSQL-only gate and real handler integration/);
 assert.match(gate,/NextCRM custom bridge end-to-end image smoke/);
 assert.match(gate,/CISNE_HML_RELEASE_CHANNEL/);
 assert.match(gate,/RAILWAY_ENVIRONMENT_NAME==='homologation'/);
});

test('S28 dedicated MinIO and Inngest HML retain image pins, owned volumes, explicit server entrypoints',()=>{
 const minio=read('integrations/nextcrm-hml-minio/Dockerfile');
 const inngest=read('integrations/nextcrm-hml-inngest/Dockerfile');
 assert.match(minio,/FROM pgsty\/minio:RELEASE\.2026-08-04T00-00-00Z/);
 assert.match(minio,/ENTRYPOINT \["\/usr\/bin\/docker-entrypoint\.sh"\]/);
 assert.match(minio,/CMD \["minio", "server", "\/data", "--console-address", ":9001"\]/);
 assert.match(inngest,/FROM inngest\/inngest:v1\.53\.0/);
 assert.match(inngest,/ENTRYPOINT \["\/bin\/inngest"\]/);
 assert.match(inngest,/CMD \["start", "--host", "0\.0\.0\.0", "--port", "8288"/);
 assert.match(inngest,/nextcrm-web-hml\.railway\.internal:3000\/api\/inngest/);
 assert.match(inngest,/--sqlite-dir", "\/var\/lib\/inngest"/);
 assert.doesNotMatch(minio+inngest,/production\.up\.railway|DATABASE_URL|PASSWORD=|SECRET=/);
});
