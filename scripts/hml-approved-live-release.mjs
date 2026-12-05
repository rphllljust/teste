/**
 * Authenticated read-only HML release binding, independent of the runner's
 * own Git SHA and independent of an uneditable legacy expected-SHA variable.
 * GitHub branch + completed CI are the release authority; readiness proves
 * the exact application image actually being served. All checks fail closed.
 */
import {assertApprovedStagingRelease,CISNE_GITHUB_API,CISNE_STAGING_BRANCH} from './staging-ci-release-gate.mjs';
import {assertDeployedRelease} from './hml-assert-deployed-sha.mjs';
const SHA=/^[0-9a-f]{40}$/i;
export async function assertApprovedLiveStagingRelease(fetcher=fetch){
 const response=await fetcher(CISNE_GITHUB_API+'git/ref/heads/'+CISNE_STAGING_BRANCH,{
  headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'},
  redirect:'error',signal:AbortSignal.timeout(12000),
 });
 if(!response?.ok)throw Error('NO_GO:HML_RELEASE_AUTHORITY_UNAVAILABLE');
 const data=await response.json();
 const sha=data?.object?.sha;
 if(data?.ref!=='refs/heads/'+CISNE_STAGING_BRANCH||data?.object?.type!=='commit'||!SHA.test(sha||''))
  throw Error('NO_GO:HML_RELEASE_AUTHORITY_INVALID');
 const signed=await assertApprovedStagingRelease(sha,{fetcher});
 const served=await assertDeployedRelease(signed.sha,fetcher);
 // Reconfirm after contacting the live app; a concurrent GitHub push invalidates attestations.
 const final=await fetcher(CISNE_GITHUB_API+'git/ref/heads/'+CISNE_STAGING_BRANCH,{
  headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'},
  redirect:'error',signal:AbortSignal.timeout(12000),
 });
 if(!final?.ok)throw Error('NO_GO:HML_RELEASE_AUTHORITY_UNAVAILABLE');
 const current=await final.json();
 if(current?.ref!=='refs/heads/'+CISNE_STAGING_BRANCH||current?.object?.sha!==served)
  throw Error('NO_GO:HML_RELEASE_MOVED_AFTER_READINESS');
 console.log('CISNE_HML_RELEASE_ATTESTED '+JSON.stringify({sha:served,branch:CISNE_STAGING_BRANCH,ci:signed.checks}));
 return served;
}
