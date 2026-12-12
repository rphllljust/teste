/**
 * Release gate for the EXISTING Railway staging service.
 * A SUCCESS deployment must not be confused with completed GitHub CI.
 * Never fetch workflow conclusions from the untrusted application host.
 */
export const CISNE_STAGING_BRANCH='feat/cisne-superlote-operacional-0025';
export const CISNE_GITHUB_API='https://api.github.com/repos/rphllljust/teste/';
const SHA=/^[a-f0-9]{40}$/i;
const REQUIRED=[
 {name:'quality',path:'.github/workflows/quality.yml'},
 {name:'CISNE full-stack checks',path:'.github/workflows/fullstack.yml'},
];
const api=async(fetcher,path)=>{
 // GitHub metadata is read-only. Retry bounded transient network/5xx/429
 // failures; never soften SHA, branch, CI or redirect validation.
 for(let attempt=0;attempt<3;attempt++){
  let response;
  try{
   response=await fetcher(CISNE_GITHUB_API+path,{
    headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'},
    redirect:'error',signal:AbortSignal.timeout(12000),
   });
  }catch{
   // Network error is retryable, but the gate stays closed after the budget.
   if(attempt===2)throw Error('NO_GO:RELEASE_GITHUB_UNAVAILABLE');
  }
  if(response?.ok)return response.json();
  if(response && response.status!==429 &&
     !(Number.isInteger(response.status)&&response.status>=500&&response.status<=599))
   throw Error('NO_GO:RELEASE_GITHUB_UNAVAILABLE');
  if(attempt===2)throw Error('NO_GO:RELEASE_GITHUB_UNAVAILABLE');
  await new Promise(resolve=>setTimeout(resolve,200*(attempt+1)));
 }
 throw Error('NO_GO:RELEASE_GITHUB_UNAVAILABLE');
};
/** Public GitHub metadata, exact immutable SHA, branch and required CI outcomes.
 * Does not mutate a deployment, expose credentials, approve a PR or skip reviewers.
 */
export async function assertApprovedStagingRelease(sha,{fetcher=fetch}={}){
 if(!SHA.test(sha||''))throw Error('NO_GO:RELEASE_SHA_REQUIRED');
 const expected=sha.toLowerCase();
 const refPath='git/ref/heads/'+CISNE_STAGING_BRANCH;
 const branch=await api(fetcher,refPath);
 if(branch?.ref!=='refs/heads/'+CISNE_STAGING_BRANCH ||
    branch?.object?.type!=='commit'||branch?.object?.sha!==expected)
  throw Error('NO_GO:RELEASE_BRANCH_MOVED');
 const query='actions/runs?head_sha='+expected+'&event=push&per_page=100';
 const listing=await api(fetcher,query);
 if(!Array.isArray(listing?.workflow_runs))throw Error('NO_GO:RELEASE_RUNS_INVALID');
 const checks=[];
 for(const required of REQUIRED){
  const matches=listing.workflow_runs.filter(run=>
   run.name===required.name &&
   (run.path===required.path||String(run.path||'').startsWith(required.path+'@')) &&
   run.head_sha===expected && run.head_branch===CISNE_STAGING_BRANCH &&
   run.event==='push' && Number.isSafeInteger(run.id));
  matches.sort((a,b)=>b.id-a.id);
  const latest=matches[0];
  if(!latest)throw Error('NO_GO:RELEASE_CI_MISSING_'+required.name.replace(/[^a-z0-9]/gi,'_'));
  if(latest.status!=='completed'||latest.conclusion!=='success')
   throw Error('NO_GO:RELEASE_CI_NOT_APPROVED_'+required.name.replace(/[^a-z0-9]/gi,'_'));
  checks.push({workflow:required.name,runId:latest.id});
 }
 // A concurrent push invalidates all earlier approvals, even if CI is green.
 const current=await api(fetcher,refPath);
 if(current?.ref!=='refs/heads/'+CISNE_STAGING_BRANCH||
    current?.object?.type!=='commit'||current?.object?.sha!==expected)
  throw Error('NO_GO:RELEASE_BRANCH_MOVED');
 return {sha:expected,branch:CISNE_STAGING_BRANCH,checks};
}

// Superlote 28 has its own fail-closed release channel. The original staging
// branch and its CI gate above remain unchanged for pre-existing deployments.
export const CISNE_S28_HML_BRANCH='feat/cisne-superlote28-outbox-hml-20261206';
const S28_REQUIRED=[
 {name:'CISNE full-stack checks',path:'.github/workflows/fullstack.yml'},
 {name:'PostgreSQL-only gate and real handler integration',path:'.github/workflows/postgres-only-integration.yml'},
 {name:'NextCRM custom bridge end-to-end image smoke (ephemeral)',path:'.github/workflows/nextcrm-bridge-image-build.yml'},
];
export async function assertApprovedS28StagingRelease(sha,{fetcher=fetch}={}){
 if(!SHA.test(sha||''))throw Error('NO_GO:S28_RELEASE_SHA_REQUIRED');
 const expected=sha.toLowerCase();
 const refPath='git/ref/heads/'+CISNE_S28_HML_BRANCH;
 // The deployment is immutable even when subsequent test, documentation or
 // workflow-only commits advance the PR. Refusing to restart that already
 // CI-approved application would create an availability fault. Accept such
 // descendants ONLY after the GitHub compare API proves every changed path
 // is non-application content, and pin the branch head for the whole check.
 const allowNonRuntimePath=path=>typeof path==='string'&&
   (path.startsWith('test/')||path.startsWith('docs/')||
    path.startsWith('.github/workflows/'));
 const readHead=async()=>{
   const ref=await api(fetcher,refPath);
   if(ref?.ref!=='refs/heads/'+CISNE_S28_HML_BRANCH||
      ref?.object?.type!=='commit'||!SHA.test(ref?.object?.sha??''))
     throw Error('NO_GO:S28_RELEASE_BRANCH_MOVED');
   return ref.object.sha.toLowerCase();
 };
 const head=await readHead();
 if(head!==expected){
   const diff=await api(fetcher,'compare/'+expected+'...'+head);
   if(diff?.status!=='ahead'||diff?.base_commit?.sha!==expected||
      !Number.isSafeInteger(diff.ahead_by)||diff.ahead_by<1||diff.ahead_by>50||
      !Number.isSafeInteger(diff.total_commits)||diff.total_commits<1||
      diff.total_commits>50||!Array.isArray(diff.commits)||
      diff.commits.length!==diff.total_commits||
      diff.commits.at(-1)?.sha!==head||
      !Array.isArray(diff.files)||diff.files.length<1||diff.files.length>=300||
      diff.files.some(file=>!allowNonRuntimePath(file.filename)||
        (file.previous_filename!==undefined&&!allowNonRuntimePath(file.previous_filename))))
     throw Error('NO_GO:S28_RELEASE_RUNTIME_TREE_CHANGED');
 }

 const listing=await api(fetcher,'actions/runs?head_sha='+expected+'&per_page=100');
 if(!Array.isArray(listing?.workflow_runs))throw Error('NO_GO:S28_RELEASE_RUNS_INVALID');
 const checks=[];
 for(const required of S28_REQUIRED){
  const candidates=listing.workflow_runs.filter(run=>
    run.name===required.name &&
    (run.path===required.path||String(run.path||'').startsWith(required.path+'@')) &&
    run.head_sha===expected && run.head_branch===CISNE_S28_HML_BRANCH &&
    (run.event==='push'||run.event==='pull_request') &&
    Number.isSafeInteger(run.id));
  candidates.sort((a,b)=>b.id-a.id);
  if(!candidates.length)throw Error('NO_GO:S28_RELEASE_CI_MISSING_'+required.name.replace(/[^a-z0-9]/gi,'_'));
  if(candidates[0].status!=='completed'||candidates[0].conclusion!=='success')
   throw Error('NO_GO:S28_RELEASE_CI_NOT_APPROVED_'+required.name.replace(/[^a-z0-9]/gi,'_'));
  checks.push({workflow:required.name,runId:candidates[0].id});
 }
 // A moving branch cannot authorize a stale diff or a substituted CI result.
 if(await readHead()!==head)throw Error('NO_GO:S28_RELEASE_BRANCH_MOVED');
 return {sha:expected,branch:CISNE_S28_HML_BRANCH,checks,channel:'superlote28'};
}

export async function gateStagingPredeploy(env=process.env,options={}){
 if(env.RAILWAY_ENVIRONMENT_NAME==='homologation' && env.CISNE_HML_RELEASE_CHANNEL!=='superlote28')throw Error('NO_GO:HML28_RELEASE_CHANNEL_REQUIRED');
 if(!['staging','homologation'].includes(env.RAILWAY_ENVIRONMENT_NAME))return null;
 const channel=env.CISNE_HML_RELEASE_CHANNEL;
 if(channel!==undefined && channel!=='superlote28')throw Error('NO_GO:UNKNOWN_HML_RELEASE_CHANNEL');
 const result=channel==='superlote28'
   ? await assertApprovedS28StagingRelease(env.RAILWAY_GIT_COMMIT_SHA,options)
   : await assertApprovedStagingRelease(env.RAILWAY_GIT_COMMIT_SHA,options);
 console.log('CISNE_STAGING_RELEASE_GATE_APPROVED '+JSON.stringify(result));
 return result;
}
