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
 const response=await fetcher(CISNE_GITHUB_API+path,{
  headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'},
  redirect:'error',signal:AbortSignal.timeout(12000),
 });
 if(!response?.ok)throw Error('NO_GO:RELEASE_GITHUB_UNAVAILABLE');
 return response.json();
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
export async function gateStagingPredeploy(env=process.env,options={}){
 if(env.RAILWAY_ENVIRONMENT_NAME!=='staging')return null;
 const result=await assertApprovedStagingRelease(env.RAILWAY_GIT_COMMIT_SHA,options);
 console.log('CISNE_STAGING_RELEASE_GATE_APPROVED '+JSON.stringify(result));
 return result;
}
