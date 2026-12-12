import {createHash,timingSafeEqual} from 'node:crypto';

/**
 * Fail closed for the HML-only synthetic owner credential. A length check on
 * the deployment secret is not authorization; match the complete secret without
 * leaking the length of a common prefix through early-exit string equality.
 * There is intentionally no public example/default credential.
 */
export function verifySyntheticOwnerSessionProof(submitted,configured){
 if(typeof submitted!=='string'||typeof configured!=='string'||
    submitted.length<32||submitted.length>160||
    configured.length<32||configured.length>160)return false;
 const a=createHash('sha256').update(submitted,'utf8').digest();
 const b=createHash('sha256').update(configured,'utf8').digest();
 return timingSafeEqual(a,b);
}
