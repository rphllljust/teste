import test from 'node:test';
import assert from 'node:assert/strict';
import {assertApprovedLiveStagingRelease} from '../scripts/hml-approved-live-release.mjs';
import {CISNE_GITHUB_API,CISNE_STAGING_BRANCH} from '../scripts/staging-ci-release-gate.mjs';
import {HML_RELEASE_ORIGIN} from '../scripts/hml-assert-deployed-sha.mjs';
const sha='a'.repeat(40),other='b'.repeat(40);
const run=(name,id,conclusion='success')=>({
 id,name,path:name==='quality'?'.github/workflows/quality.yml':'.github/workflows/fullstack.yml',
 event:'push',head_sha:sha,head_branch:CISNE_STAGING_BRANCH,
 status:conclusion==='pending'?'in_progress':'completed',conclusion:conclusion==='pending'?null:conclusion,
});
function mock({live=sha,ci='success',final=sha}={}){
 let refs=0;
 return async(url,options)=>{
  assert.equal(options.redirect,'error');
  if(url===HML_RELEASE_ORIGIN+'/api/health/ready')
   return {status:200,json:async()=>({ready:true,deploymentSha:live})};
  assert.ok(url.startsWith(CISNE_GITHUB_API));
  if(url.includes('git/ref/heads/')){
   refs++;
   return {ok:true,status:200,json:async()=>({
    ref:'refs/heads/'+CISNE_STAGING_BRANCH,object:{sha:refs>=4?final:sha,type:'commit'},
   })};
  }
  if(url.includes('actions/runs?'))
   return {ok:true,status:200,json:async()=>({workflow_runs:[run('quality',12,ci),run('CISNE full-stack checks',13)]})};
  throw Error('unexpected URL');
 };
}
test('three-persona HML signs only the exact live CI-approved immutable application SHA',async()=>{
 assert.equal(await assertApprovedLiveStagingRelease(mock()),sha);
});
test('refuses stale deployment even when green commit is authorized',async()=>{
 await assert.rejects(()=>assertApprovedLiveStagingRelease(mock({live:other})),/HML_LIVE_SHA_MISMATCH/);
});
test('refuses in-progress CI and latest failed release before authenticating',async()=>{
 await assert.rejects(()=>assertApprovedLiveStagingRelease(mock({ci:'pending'})),/CI_NOT_APPROVED/);
 await assert.rejects(()=>assertApprovedLiveStagingRelease(mock({ci:'failure'})),/CI_NOT_APPROVED/);
});
test('refuses branch movement after readiness and never returns stale attestation',async()=>{
 await assert.rejects(()=>assertApprovedLiveStagingRelease(mock({final:other})),/RELEASE_MOVED_AFTER_READINESS/);
});
