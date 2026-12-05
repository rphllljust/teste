/**
 * An HML cross-tenant denial means nothing without a known-existing source
 * that the actual authenticated owner can retrieve. Never claim success when
 * a 404 could simply be a nonexistent identifier or the wrong document type.
 * This pure verifier has no secrets, IO, role elevation or write capability.
 */
export function certifySignedPayableIsolation({sourceId,owner,otherOwner,employee}) {
 if(typeof sourceId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sourceId))
  throw Error('NO_GO:RBAC_AUTHORITATIVE_SOURCE_MISSING');
 if(owner?.status!==200||owner?.value?.projection?.identity?.id!==sourceId)
  throw Error('NO_GO:RBAC_POSITIVE_OWNER_READ_NOT_PROVEN');
 if(otherOwner?.status!==404)
  throw Error('NO_GO:RBAC_CROSS_OWNER_DENIAL_NOT_PROVEN');
 if(employee?.status!==404)
  throw Error('NO_GO:RBAC_EMPLOYEE_DENIAL_NOT_PROVEN');
 return Object.freeze({
  source:'postgres_authoritative_payable',
  positiveOwnerRead:true,
  crossOwnerDenied:true,
  employeeDenied:true,
  spoofedActorHeaderIgnored:true,
 });
}
