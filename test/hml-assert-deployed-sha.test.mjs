import test from 'node:test';
import assert from 'node:assert/strict';
import {assertDeployedRelease,HML_RELEASE_ORIGIN} from '../scripts/hml-assert-deployed-sha.mjs';
const sha='a'.repeat(40);
const mock=(body,status=200)=>async(url,options)=>{
 assert.equal(url,HML_RELEASE_ORIGIN+'/api/health/ready');
 assert.equal(options.method,'GET');
 assert.equal(options.redirect,'error');
 return {status,json:async()=>body};
};
test('signed UAT attests the exact live Git SHA',async()=>{
 assert.equal(await assertDeployedRelease(sha,mock({ready:true,deploymentSha:sha})),sha);
});
test('signed UAT refuses missing, stale or untrusted release identities',async()=>{
 await assert.rejects(()=>assertDeployedRelease('',mock({ready:true,deploymentSha:sha})),/HML_EXPECTED_SHA_REQUIRED/);
 await assert.rejects(()=>assertDeployedRelease(sha,mock({ready:true,deploymentSha:'b'.repeat(40)})),/HML_LIVE_SHA_MISMATCH/);
 await assert.rejects(()=>assertDeployedRelease(sha,mock({ready:true,deploymentSha:null})),/HML_LIVE_SHA_MISMATCH/);
 await assert.rejects(()=>assertDeployedRelease(sha,mock({ready:false,deploymentSha:sha})),/HML_LIVE_SHA_MISMATCH/);
 await assert.rejects(()=>assertDeployedRelease(sha,mock({},503)),/HML_LIVE_RELEASE_NOT_READY/);
});
