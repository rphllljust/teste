/**
 * Staging UAT release binding. A configured SHA is not deployment evidence:
 * the actual Railway app must expose the exact immutable Git commit that
 * its container was built from. No external hosts or mutable redirects.
 */
export const HML_RELEASE_ORIGIN='https://cisne-web-staging-staging.up.railway.app';
export async function assertDeployedRelease(expectedSha,fetcher=fetch){
 if(!/^[0-9a-f]{40}$/i.test(expectedSha||''))
  throw Error('NO_GO:HML_EXPECTED_SHA_REQUIRED');
 const res=await fetcher(HML_RELEASE_ORIGIN+'/api/health/ready',{
  method:'GET',redirect:'error',cache:'no-store',
  signal:AbortSignal.timeout(15000),headers:{Accept:'application/json'},
 });
 if(res.status!==200)throw Error('NO_GO:HML_LIVE_RELEASE_NOT_READY');
 const body=await res.json().catch(()=>({}));
 if(body?.ready!==true||body?.deploymentSha!==expectedSha.toLowerCase())
  throw Error('NO_GO:HML_LIVE_SHA_MISMATCH');
 return expectedSha.toLowerCase();
}
