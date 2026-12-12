import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import {database} from '../../../../db/raw';
import {verifyPersonalLogin,resolveStagingPersonalLogin} from '../../../../lib/api/personal-login.mjs';
import {verifySyntheticOwnerSessionProof} from '../../../../lib/api/synthetic-session-proof.mjs';
import {
  issueStagingSession, stagingSessionCookieHeader,
  issuePersonalStagingSession,personalStagingSessionCookieHeader,
  clearedStagingSessionCookie, validateStagingSession,
} from '../../../../lib/api/staging-session.mjs';

export const dynamic='force-dynamic';
const jsonHeaders={'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'};
const loginInput=z.object({passphrase:z.string().min(24).max(160)}).strict();
const personalInput=z.object({login:z.string().trim().min(3).max(80),passphrase:z.string().min(32).max(160)}).strict();
const syntheticOwnerInput=z.object({login:z.literal('s30-synthetic-owner'),tenantId:z.string().uuid(),proof:z.string().min(32).max(160)}).strict();
// HML-only named shared authentication; must never impersonate another actor.
const namedHmlInput=z.object({login:z.enum(['rafael','abrahim']),passphrase:z.string().min(24).max(160)}).strict();
const namedHmlMode=()=>process.env.RAILWAY_ENVIRONMENT_NAME==='homologation'&&
  process.env.CISNE_HML_RELEASE_CHANNEL==='superlote28'&&
  process.env.CISNE_HML_NAMED_LOGIN==='rafael'&&
  process.env.CISNE_STAGING_AUTH_MODE!=='individual';
const personalMode=()=>process.env.CISNE_STAGING_AUTH_MODE==='individual';
const syntheticOwnerMode=()=>process.env.RAILWAY_ENVIRONMENT_NAME==='homologation'&&
  process.env.CISNE_HML_RELEASE_CHANNEL==='superlote28'&&
  process.env.CISNE_HML_S30_SYNTHETIC_OWNER_CONFIRM==='HML_ONLY_S30_SYNTHETIC_OWNERS_V1'&&
  typeof process.env.CISNE_HML_S30_SYNTHETIC_SESSION_CONFIRM==='string'&&
  process.env.CISNE_HML_S30_SYNTHETIC_SESSION_CONFIRM.length>=32&&
  process.env.CISNE_HML_S30_SYNTHETIC_SESSION_CONFIRM.length<=160;
const syntheticTenantIds=()=> (process.env.CISNE_HML_NEXTCRM_ISOLATED_TENANT_IDS||'').split(',').map(x=>x.trim()).filter(x=>/^[0-9a-f-]{36}$/.test(x));
const namedHmlOwnerAReady=()=>namedHmlMode()&&/^[a-f0-9]{64}$/.test(process.env.CISNE_HML_OWNER_A_LOGIN_HASH||'');
const legacyAuthMode=()=>personalMode()?'individual':namedHmlMode()?'named_shared':'shared';
const legacyAuthModeContract=()=>({authMode:personalMode()?'individual':namedHmlMode()?'named_shared':'shared'});
function publicOrigin(){return process.env.CISNE_STAGING_PUBLIC_ORIGIN;}
function environmentAllowed(){return process.env.RAILWAY_ENVIRONMENT_NAME==='staging'||(process.env.RAILWAY_ENVIRONMENT_NAME==='homologation'&&process.env.CISNE_HML_RELEASE_CHANNEL==='superlote28');}
function validOrigin(){return publicOrigin()===(process.env.RAILWAY_ENVIRONMENT_NAME==='homologation'?'https://cisne-erp-hml-homologation.up.railway.app':'https://cisne-web-staging-staging.up.railway.app');}
function configured(){
  const hash=process.env.CISNE_STAGING_LOGIN_HASH;
  return environmentAllowed()&&
    typeof publicOrigin()==='string'&&
    validOrigin()&&
    (personalMode()||syntheticOwnerMode()||typeof hash==='string'&&/^[a-f0-9]{64}$/.test(hash))&&
    typeof process.env.CISNE_STAGING_SESSION_SECRET==='string'&&
    process.env.CISNE_STAGING_SESSION_SECRET.length>=32&&
    (personalMode()||syntheticOwnerMode()||typeof process.env.CISNE_STAGING_ACTOR_ID==='string'&&
    process.env.CISNE_STAGING_ACTOR_ID.length>=8);
}
function allowedOrigin(request:Request){
  return request.headers.get('origin')===publicOrigin();
}
function json(data:object,status=200,extra:Record<string,string>={}){
  return Response.json(data,{status,headers:{...jsonHeaders,...extra}});
}
export async function GET(request:Request){
  if(!environmentAllowed())
    return json({error:'Not found'},404);
  const ready=configured();
  return json({authenticated:ready&&Boolean(validateStagingSession(request)),authMode:legacyAuthModeContract().authMode,configured:ready,ownerALoginEnabled:namedHmlOwnerAReady(),syntheticOwnerLoginEnabled:syntheticOwnerMode()});
}
export async function POST(request:Request){
  if(!environmentAllowed())
    return json({error:'Not found'},404);
  if(!configured())return json({error:'Autenticação de homologação não configurada.'},503);
  if(!allowedOrigin(request))return json({error:'Origem não autorizada.'},403);
  // Extremely high-entropy passphrase is mandatory; never log it, its hash,
  // session values, caller identity or the contents of invalid requests.
  const raw=await request.text();
  if(raw.length>1024)return json({error:'Credencial inválida.'},400);
  let parsed:unknown;
  try{parsed=JSON.parse(raw);}catch{return json({error:'Credencial inválida.'},400);}
  const syntheticRequested=Boolean(parsed)&&typeof parsed==='object'&&
    (parsed as Record<string,unknown>).login==='s30-synthetic-owner';
  if(syntheticOwnerMode()&&syntheticRequested){
    const check=syntheticOwnerInput.safeParse(parsed);
    if(!check.success)return json({error:'Credencial inválida.'},400);
    const allowed=syntheticTenantIds();
    if(allowed.length!==2||!allowed.includes(check.data.tenantId)||
      !verifySyntheticOwnerSessionProof(check.data.proof,
       process.env.CISNE_HML_S30_SYNTHETIC_SESSION_CONFIRM))
      return json({error:'Credencial não autorizada.'},401);
    try{
      const owner=await database().prepare(`
        SELECT m.actor_id AS "actorId"
        FROM enterprise_tenant_memberships m
        JOIN enterprise_tenants t ON t.id=m.tenant_id AND t.status='active'
        WHERE m.tenant_id=? AND m.status='active' AND m.role='owner'
        GROUP BY m.actor_id
        HAVING count(*)=1
          AND NOT EXISTS (
            SELECT 1 FROM enterprise_tenant_memberships other
            WHERE other.actor_id=m.actor_id AND other.status='active'
              AND other.tenant_id<>?
          )
      `).bind(check.data.tenantId,check.data.tenantId).all();
      if(owner.results.length!==1)return json({error:'Identidade sintética ambígua.'},409);
      const token=issuePersonalStagingSession(String(owner.results[0].actorId),
        process.env.CISNE_STAGING_SESSION_SECRET!);
      return json({authenticated:true,tenantId:check.data.tenantId},200,
        {'Set-Cookie':personalStagingSessionCookieHeader(token)});
    }catch{
      return json({error:'Identidade sintética indisponível.'},503);
    }
  }
  if(syntheticOwnerMode()&&!personalMode()&&!namedHmlMode())
    return json({error:'Autenticação sintética não autoriza login compartilhado.'},503);
  if(personalMode()){
    const check=personalInput.safeParse(parsed);
    if(!check.success)return json({error:'Credencial inválida.'},400);
    try{
      const handle=resolveStagingPersonalLogin(check.data.login);
      const result=await database().transaction(q=>verifyPersonalLogin(q,handle,check.data.passphrase));
      if(!result.ok||!result.actorId)return json({error:'Credencial não autorizada.'},401);
      const token=issuePersonalStagingSession(result.actorId,process.env.CISNE_STAGING_SESSION_SECRET!);
      return json({authenticated:true},200,{'Set-Cookie':personalStagingSessionCookieHeader(token)});
    }catch{
      return json({error:'Autenticação individual indisponível.'},503);
    }
  }
  const input=namedHmlMode()?namedHmlInput.safeParse(parsed):loginInput.safeParse(parsed);
  if(!input.success)return json({error:'Credencial inválida.'},400);
  const namedOwner=namedHmlMode()&&'login' in input.data?input.data.login:null;
  if(namedOwner==='abrahim'&&!namedHmlOwnerAReady())return json({error:'Credencial não autorizada.'},401);
  const chosenHash=namedOwner==='abrahim'?process.env.CISNE_HML_OWNER_A_LOGIN_HASH:process.env.CISNE_STAGING_LOGIN_HASH;
  if(!chosenHash||!/^[a-f0-9]{64}$/.test(chosenHash))return json({error:'Credencial não autorizada.'},401);
  const submitted=createHash('sha256').update(input.data.passphrase,'utf8').digest();
  const expected=Buffer.from(chosenHash,'hex');
  if(submitted.length!==expected.length||!timingSafeEqual(submitted,expected)){
    // Homologation-only diagnostic: NEVER log supplied credentials, hashes or actor IDs.
    if(namedHmlMode())console.warn('CISNE_HML_OWNER_LOGIN_REJECTED:credential_digest_mismatch');
    return json({error:'Credencial não autorizada.'},401);
  }
  if(namedHmlMode()){
    // The fixed handle does not grant access to the configured actor unless
    // that actor is independently verified as the exact owner in PostgreSQL.
    try{
      const owner=await database().prepare(`
        SELECT d.identity_actor_id AS "actorId" FROM cisne_erp_owner_declarations d
        JOIN enterprise_tenant_memberships m ON m.actor_id=d.identity_actor_id
          AND m.status='active' AND m.role='owner'
        JOIN enterprise_tenants t ON t.id=m.tenant_id AND t.status='active'
        WHERE d.owner_key=? AND d.identity_state='verified'
          AND d.identity_actor_id IS NOT NULL LIMIT 1
      `).bind(namedOwner).first();
      if(!owner){
        // Inspect only authorization state in internal Railway logs, never IDs or PII.
        const record=await database().prepare(`
          SELECT d.identity_state AS state,
            d.identity_actor_id IS NOT NULL AS linked,
            EXISTS(SELECT 1 FROM enterprise_tenant_memberships m
              JOIN enterprise_tenants t ON t.id=m.tenant_id AND t.status='active'
              WHERE m.actor_id=d.identity_actor_id
                AND m.status='active' AND m.role='owner') AS active_owner
          FROM cisne_erp_owner_declarations d WHERE d.owner_key=?
        `).bind(namedOwner).first();
        const reason=!record?'owner_declaration_absent':
          record.state!=='verified'?'owner_declaration_unlinked':
          record.active_owner!==true?'owner_membership_inactive':'owner_authorization_unknown';
        console.warn('CISNE_HML_OWNER_LOGIN_REJECTED:'+reason);
        return json({error:'Credencial não autorizada.'},401);
      }
      // The authenticated subject is the verified B actor, never the shared
      // staging actor. The signed personal session expires after 30 minutes.
      const token=issuePersonalStagingSession(String(owner.actorId),
        process.env.CISNE_STAGING_SESSION_SECRET!);
      return json({authenticated:true},200,
        {'Set-Cookie':personalStagingSessionCookieHeader(token)});
    }catch{
      console.warn('CISNE_HML_OWNER_LOGIN_REJECTED:owner_lookup_unavailable');
      return json({error:'Identidade empresarial indisponível.'},503);
    }
  }
  const token=issueStagingSession(process.env.CISNE_STAGING_ACTOR_ID!,
    process.env.CISNE_STAGING_SESSION_SECRET!);
  return json({authenticated:true},200,{'Set-Cookie':stagingSessionCookieHeader(token)});
}
export async function DELETE(request:Request){
  if(!environmentAllowed())
    return json({error:'Not found'},404);
  if(!allowedOrigin(request))return json({error:'Origem não autorizada.'},403);
  return json({authenticated:false},200,{'Set-Cookie':clearedStagingSessionCookie()});
}
