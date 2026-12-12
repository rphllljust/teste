import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
 assertApprovedStagingRelease,assertApprovedS28StagingRelease,gateStagingPredeploy,CISNE_GITHUB_API,CISNE_STAGING_BRANCH,CISNE_S28_HML_BRANCH,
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
test('transient GitHub 503 is retried with exact-branch verification; persistent failures stay NO_GO',async()=>{
 const stable=fixture(),calls=[];
 const recover=async(url,options)=>{
  calls.push({url,redirect:options.redirect});
  if(calls.length<=2)return {ok:false,status:503};
  return stable(url,options);
 };
 const ok=await assertApprovedStagingRelease(SHA,{fetcher:recover});
 assert.equal(ok.sha,SHA);
 assert.equal(ok.checks.length,2);
 assert.equal(calls.length,5); // Two retry attempts, then ref/list/ref checks.
 assert.ok(calls.every(call=>call.redirect==='error'&&call.url.startsWith(CISNE_GITHUB_API)));
 let exhausted=0;
 await assert.rejects(()=>assertApprovedStagingRelease(SHA,{
  fetcher:async()=>{exhausted++;return {ok:false,status:503};},
 }),/NO_GO:RELEASE_GITHUB_UNAVAILABLE/);
 assert.equal(exhausted,3);
 let unauthorized=0;
 await assert.rejects(()=>assertApprovedStagingRelease(SHA,{
  fetcher:async()=>{unauthorized++;return {ok:false,status:403};},
 }),/NO_GO:RELEASE_GITHUB_UNAVAILABLE/);
 assert.equal(unauthorized,1);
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


const HML_SHA='c'.repeat(40),HML_HEAD='d'.repeat(40);
const hmlRequired=[
 ['CISNE full-stack checks','.github/workflows/fullstack.yml'],
 ['PostgreSQL-only gate and real handler integration','.github/workflows/postgres-only-integration.yml'],
 ['NextCRM custom bridge end-to-end image smoke (ephemeral)','.github/workflows/nextcrm-bridge-image-build.yml'],
];
function hmlGateFixture({head=HML_SHA,afterHead=head,
 files=[{filename:'.github/workflows/test.yml',status:'modified'}],
 compareStatus='ahead',baseSha=HML_SHA,diffCommits=1,
 runs=hmlRequired.map(([name,path],i)=>({
  name,path,head_sha:HML_SHA,head_branch:CISNE_S28_HML_BRANCH,
  event:'pull_request',status:'completed',conclusion:'success',id:100+i,
 }))}={}){
 let refReads=0;
 return async(url,options)=>{
  assert.ok(url.startsWith(CISNE_GITHUB_API));
  assert.equal(options.redirect,'error');
  const path=url.slice(CISNE_GITHUB_API.length);
  let result;
  if(path==='git/ref/heads/'+CISNE_S28_HML_BRANCH){
   refReads++;
   const current=refReads===1?head:afterHead;
   result={ref:'refs/heads/'+CISNE_S28_HML_BRANCH,
    object:{type:'commit',sha:current}};
  }else if(path==='actions/runs?head_sha='+HML_SHA+'&per_page=100'){
   result={workflow_runs:runs};
  }else if(path==='compare/'+HML_SHA+'...'+head){
   result={status:compareStatus,
    base_commit:{sha:baseSha},ahead_by:diffCommits,
    total_commits:diffCommits,
    commits:Array.from({length:diffCommits},
     (_,i)=>({sha:i===diffCommits-1?head:('e'.repeat(40))})),
    files,
   };
  }else throw Error('Unexpected HML release-gate API request '+path);
  return {ok:true,status:200,json:async()=>result};
 };
}
test('S28 already-approved release stays restartable after only workflow/document/test PR commits',async()=>{
 const approved=await assertApprovedS28StagingRelease(HML_SHA,{
  fetcher:hmlGateFixture({head:HML_HEAD,
   files:[{filename:'docs/homologation/report.md',status:'modified'},
    {filename:'test/evidence.spec.mjs',status:'added'},
    {filename:'.github/workflows/evidence.yml',status:'modified'}]})});
 assert.equal(approved.sha,HML_SHA);
 assert.equal(approved.branch,CISNE_S28_HML_BRANCH);
 assert.equal(approved.channel,'superlote28');
 assert.equal(approved.checks.length,3);
 const exact=await assertApprovedS28StagingRelease(HML_SHA,{fetcher:hmlGateFixture()});
 assert.equal(exact.checks.length,3);
});
test('S28 immutable release refuses modified runtime, renamed sources and divergent history',async()=>{
 for(const files of [
  [{filename:'app/api/clients/route.ts',status:'modified'}],
  [{filename:'scripts/migrate-postgres.mjs',status:'modified'}],
  [{filename:'test/renamed.ts',previous_filename:'lib/application/finance.ts',status:'renamed'}],
  [{filename:'.github/workflows/build.yml',previous_filename:'app/api/orders/route.ts',status:'renamed'}],
 ]){
  await assert.rejects(()=>assertApprovedS28StagingRelease(HML_SHA,{
   fetcher:hmlGateFixture({head:HML_HEAD,files})}),/RUNTIME_TREE_CHANGED/);
 }
 for(const options of [
  {head:HML_HEAD,compareStatus:'diverged'},
  {head:HML_HEAD,baseSha:'b'.repeat(40)},
  {head:HML_HEAD,diffCommits:51},
  {head:HML_HEAD,files:[]},
 ]){
  await assert.rejects(()=>assertApprovedS28StagingRelease(HML_SHA,{
   fetcher:hmlGateFixture(options)}),/RUNTIME_TREE_CHANGED/);
 }
});
test('S28 immutable gate rejects branch movement during attestation and failed or wrong-source CI',async()=>{
 await assert.rejects(()=>assertApprovedS28StagingRelease(HML_SHA,{
  fetcher:hmlGateFixture({head:HML_HEAD,afterHead:HML_SHA})}),/BRANCH_MOVED/);
 await assert.rejects(()=>assertApprovedS28StagingRelease(HML_SHA,{
  fetcher:hmlGateFixture({runs:hmlRequired.map(([name,path],i)=>({
   name,path,head_sha:HML_SHA,head_branch:CISNE_S28_HML_BRANCH,
   event:'pull_request',status:'completed',conclusion:i===0?'failure':'success',id:100+i,
  }))})}),/CI_NOT_APPROVED/);
 await assert.rejects(()=>assertApprovedS28StagingRelease(HML_SHA,{
  fetcher:hmlGateFixture({runs:hmlRequired.slice(1).map(([name,path],i)=>({
   name,path,head_sha:HML_SHA,head_branch:CISNE_S28_HML_BRANCH,
   event:'pull_request',status:'completed',conclusion:'success',id:100+i,
  }))})}),/CI_MISSING/);
});

test('S28 required release workflows execute on a real HML runtime push',()=>{
 const hml = 'feat/cisne-superlote28-outbox-hml-20261206';
 const postgres=readFileSync(new URL('../.github/workflows/postgres-only-integration.yml',import.meta.url),'utf8');
 const bridge=readFileSync(new URL('../.github/workflows/nextcrm-bridge-image-build.yml',import.meta.url),'utf8');
 assert.match(postgres,/push:\s*\n\s*branches:\s*\[main, 'feat\/cisne-superlote28-outbox-hml-20261206'\]/);
 assert.match(bridge,/push:\s*\n\s*branches:\s*\['feat\/cisne-superlote28-outbox-hml-20261206'\]/);
 assert.match(bridge,/\s+- 'app\/\*\*'/);
 assert.match(bridge,/\s+- 'lib\/\*\*'/);
 assert.match(bridge,/\s+- '\.github\/workflows\/nextcrm-bridge-image-build\.yml'/);
 assert.ok(postgres.includes(hml) && bridge.includes(hml));
});
