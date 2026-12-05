import test from 'node:test';
import assert from 'node:assert/strict';
import {
 assertApprovedStagingRelease,gateStagingPredeploy,CISNE_GITHUB_API,CISNE_STAGING_BRANCH,
} from '../scripts/staging-ci-release-gate.mjs';

const SHA='a'.repeat(40),NEXT='b'.repeat(40);
const approved=(name,id)=>({
 name,path:name==='quality'?'.github/workflows/quality.yml':'.github/workflows/fullstack.yml',
 head_sha:SHA,head_branch:CISNE_STAGING_BRANCH,event:'push',
 id,status:'completed',conclusion:'success',
});
function fixture({ref=SHA,afterRef=ref,runs=[approved('quality',10),approved('CISNE full-stack checks',11)],http=200}={}){
 let reads=0;
 const fetcher=async(url,options)=>{
  assert.ok(url.startsWith(CISNE_GITHUB_API));
  assert.equal(options.redirect,'error');
  const path=url.slice(CISNE_GITHUB_API.length);
  let payload;
  if(path.startsWith('git/ref/heads/')){
   reads++;
   payload={ref:'refs/heads/'+CISNE_STAGING_BRANCH,object:{type:'commit',sha:reads===1?ref:afterRef}};
  }else if(path.startsWith('actions/runs?')){
   assert.ok(path.includes('head_sha='+SHA));
   payload={workflow_runs:runs};
  }else throw Error('unexpected URL');
  return {ok:http===200,status:http,json:async()=>payload};
 };
 return fetcher;
}
test('requires exact successful quality and full-stack runs from staging commit',async()=>{
 const result=await assertApprovedStagingRelease(SHA,{fetcher:fixture()});
 assert.deepEqual(result,{sha:SHA,branch:CISNE_STAGING_BRANCH,
  checks:[{workflow:'quality',runId:10},{workflow:'CISNE full-stack checks',runId:11}]});
});
test('rejects malformed sha, missing workflow, and any pending or failed latest run',async()=>{
 await assert.rejects(()=>assertApprovedStagingRelease('',{fetcher:fixture()}),/SHA_REQUIRED/);
 await assert.rejects(()=>assertApprovedStagingRelease(SHA,{fetcher:fixture({runs:[approved('quality',10)]})}),/CI_MISSING/);
 const queued={...approved('quality',12),status:'in_progress',conclusion:null};
 await assert.rejects(()=>assertApprovedStagingRelease(SHA,{fetcher:fixture({runs:[approved('quality',10),queued,approved('CISNE full-stack checks',11)]})}),/CI_NOT_APPROVED/);
 const failed={...approved('CISNE full-stack checks',13),conclusion:'failure'};
 await assert.rejects(()=>assertApprovedStagingRelease(SHA,{fetcher:fixture({runs:[approved('quality',10),failed]})}),/CI_NOT_APPROVED/);
});
test('fails closed for other branches, wrong SHA, spoofed checks, CI network and branch races',async()=>{
 await assert.rejects(()=>assertApprovedStagingRelease(SHA,{fetcher:fixture({ref:NEXT})}),/BRANCH_MOVED/);
 await assert.rejects(()=>assertApprovedStagingRelease(SHA,{fetcher:fixture({afterRef:NEXT})}),/BRANCH_MOVED/);
 await assert.rejects(()=>assertApprovedStagingRelease(SHA,{fetcher:fixture({http:403})}),/GITHUB_UNAVAILABLE/);
 const forged={...approved('quality',20),head_branch:'main'};
 await assert.rejects(()=>assertApprovedStagingRelease(SHA,{fetcher:fixture({runs:[forged,approved('CISNE full-stack checks',11)]})}),/CI_MISSING/);
 const wrongPath={...approved('quality',20),path:'.github/workflows/lookalike.yml'};
 await assert.rejects(()=>assertApprovedStagingRelease(SHA,{fetcher:fixture({runs:[wrongPath,approved('CISNE full-stack checks',11)]})}),/CI_MISSING/);
});
test('staging predeploy enforces SHA; disposable CI is never bound to Railway',async()=>{
 assert.equal(await gateStagingPredeploy({NODE_ENV:'test'}),null);
 await assert.rejects(()=>gateStagingPredeploy({RAILWAY_ENVIRONMENT_NAME:'staging'}, {fetcher:fixture()}),/SHA_REQUIRED/);
 const approvedGate=await gateStagingPredeploy({RAILWAY_ENVIRONMENT_NAME:'staging',RAILWAY_GIT_COMMIT_SHA:SHA},{fetcher:fixture()});
 assert.equal(approvedGate.sha,SHA);
});
