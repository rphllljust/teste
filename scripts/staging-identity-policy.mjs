import {normalizeHandle,eligiblePassword} from '../lib/api/personal-login.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const BOOTSTRAP_CONFIRMATION='NEW_IDENTITIES_ONLY';

/**
 * This command is solely for initial provisioning and MUST NOT be run at
 * application boot. A password change, reactivation, owner change, or
 * administrative recovery requires a separate audited process.
 */
export function validateStagingIdentityBootstrap(env){
 if(env.RAILWAY_ENVIRONMENT_NAME!=='staging'||
    env.CISNE_STAGING_AUTH_MODE!=='individual'||
    env.CISNE_HML_IDENTITY_BOOTSTRAP_CONFIRM!==BOOTSTRAP_CONFIRMATION)
  throw new Error('HML_BOOTSTRAP_EXPLICIT_STAGING_CONFIRMATION_REQUIRED');
 const identities=[
  {key:'abrahim',actor:env.CISNE_HML_OWNER_A_ACTOR_ID,login:env.CISNE_HML_OWNER_A_LOGIN,
   password:env.CISNE_HML_OWNER_A_PASSPHRASE,role:'owner'},
  {key:'rafael',actor:env.CISNE_HML_OWNER_B_ACTOR_ID,login:env.CISNE_HML_OWNER_B_LOGIN,
   password:env.CISNE_HML_OWNER_B_PASSPHRASE,role:'owner'},
  {key:null,actor:env.CISNE_HML_EMPLOYEE_ACTOR_ID,login:env.CISNE_HML_EMPLOYEE_LOGIN,
   password:env.CISNE_HML_EMPLOYEE_PASSPHRASE,role:'operator'},
 ];
 for(const identity of identities){
  if(typeof identity.actor!=='string'||identity.actor.length<8||
     identity.actor.length>200||!normalizeHandle(identity.login)||
     normalizeHandle(identity.login)!==identity.login||
     !eligiblePassword(identity.password))
   throw new Error('HML_BOOTSTRAP_INVALID_IDENTITY');
 }
 if(new Set(identities.map(x=>x.actor)).size!==identities.length||
    new Set(identities.map(x=>x.login)).size!==identities.length)
  throw new Error('HML_BOOTSTRAP_DUPLICATED_IDENTITY');
 if(env.CISNE_HML_UAT_TENANT_ID&&!UUID.test(env.CISNE_HML_UAT_TENANT_ID))
  throw new Error('HML_BOOTSTRAP_INVALID_TENANT');
 return identities;
}
