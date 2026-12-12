import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {getNextcrmBridgeConfig} from './config.ts';
import {
  NEXTCRM_HML_SERVICE_IDENTITY_PATH,
  signBridgeRequestForPath,verifyBridgeResponseForPath,
} from './bridge-protocol.ts';

/**
 * S30: explicitly scoped, HML-only enrollment for TWO independent ERP tenants.
 * Never overwrite the historical S28 shared-tenant synthetic identity.
 * Inactive unless BOTH the exact opt-in and exactly two target tenant IDs exist.
 * Does not create ERP tenants, owners, accounts, or change production state.
 */
const CONFIRM='HML_ONLY_NEXTCRM_TENANT_IDENTITY_V1';
const SYNTHETIC_OWNER_CONFIRM='HML_ONLY_S30_SYNTHETIC_OWNERS_V1';
const PURPOSE='cisne-s30-hml-isolated-tenant';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

type Owner={actor_id:string;tenant_id:string};
type Mapping={erp_actor_id:string;nextcrm_subject_id:string;instance_key:string;
 active:boolean;verified_at:Date|string|null;verified_by:string};
export type S30TenantProvision={state:'disabled'|'verified';tenants?:number;created?:number;
 alreadyVerified?:number;requeued?:number};

async function bootstrapSyntheticOwners(db:Pool,ids:string[]):Promise<Owner[]|null>{
 const enabled=process.env.CISNE_HML_S30_SYNTHETIC_OWNER_CONFIRM;
 if(!enabled)return null;
 if(enabled!==SYNTHETIC_OWNER_CONFIRM||
    process.env.RAILWAY_ENVIRONMENT_NAME!=='homologation'||
    process.env.CISNE_HML_RELEASE_CHANNEL!=='superlote28'||
    process.env.CISNE_NEXTCRM_SYNC_WORKER!=='enabled')
  throw Error('S30_SYNTHETIC_OWNER_PROVISION_NOT_HML');
 const conn=await db.connect();
 try{
  await conn.query('BEGIN');
  await conn.query('SELECT pg_advisory_xact_lock($1)',[510230332]);
  const owners:Owner[]=[];
  for(const tenantId of ids){
   const actorId='hml-s30-owner-'+tenantId;
   const slug='cisne-s30-hml-'+tenantId.slice(0,8);
   const name='CISNE S30 HML - '+tenantId.slice(0,8);
   const tenant=await conn.query(`
    SELECT id,slug,name,status FROM enterprise_tenants WHERE id=$1 FOR UPDATE`,[tenantId]);
   if(tenant.rows.length){
    const row=tenant.rows[0];
    if(row.slug!==slug||row.name!==name||row.status!=='active')
     throw Error('S30_SYNTHETIC_TENANT_ID_REUSED');
   }else{
    await conn.query(`
     INSERT INTO enterprise_tenants(id,slug,name,status,created_by,created_at)
     VALUES($1,$2,$3,'active',$4,now()::text)`,
     [tenantId,slug,name,actorId]);
   }
   const memberships=await conn.query(`
    SELECT tenant_id,role,status FROM enterprise_tenant_memberships
    WHERE actor_id=$1 AND status='active' FOR UPDATE`,[actorId]);
   if(memberships.rows.some(row=>row.tenant_id!==tenantId)||
      memberships.rows.some(row=>row.role!=='owner'))
    throw Error('S30_SYNTHETIC_OWNER_MEMBERSHIP_CONFLICT');
   if(!memberships.rows.length){
    await conn.query(`
     INSERT INTO enterprise_tenant_memberships(tenant_id,actor_id,role,status,created_at)
     VALUES($1,$2,'owner','active',now()::text)`,[tenantId,actorId]);
   }
   const count=await conn.query(`
    SELECT count(DISTINCT tenant_id)::text AS count
    FROM enterprise_tenant_memberships WHERE actor_id=$1 AND status='active'`,[actorId]);
   if(count.rows[0]?.count!=='1')throw Error('S30_SYNTHETIC_OWNER_NOT_SINGLE_TENANT');
   owners.push({tenant_id:tenantId,actor_id:actorId});
  }
  await conn.query('COMMIT');
  return owners;
 }catch(error){await conn.query('ROLLBACK').catch(()=>{});throw error;}
 finally{conn.release();}
}

async function attestTenant(tenantId:string):Promise<string>{
 const config=getNextcrmBridgeConfig();
 const body=JSON.stringify({tenantKey:config.instanceKey,erpTenantId:tenantId,
  requestId:randomUUID(),purpose:PURPOSE});
 const proof=signBridgeRequestForPath(config.secret,body,NEXTCRM_HML_SERVICE_IDENTITY_PATH);
 let response:Response;
 try{
  response=await fetch(new URL(NEXTCRM_HML_SERVICE_IDENTITY_PATH,config.baseUrl),{
   method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000),
   headers:{'Content-Type':'application/json',
    'X-Cisne-Bridge-Timestamp':proof.timestamp,'X-Cisne-Bridge-Nonce':proof.nonce,
    'X-Cisne-Bridge-Signature':proof.signature},body});
 }catch{throw Error('S30_TENANT_ATTESTATION_UNAVAILABLE');}
 const raw=await response.text();
 // Distinguish an authenticated NextCRM denial (mis-scoped tenant/configuration)
 // from an unsigned proxy/transport error, without exposing response data or keys.
 // All non-200, oversized or unsigned responses are still rejected before any ERP write.
 if(Buffer.byteLength(raw,'utf8')>2048)
  throw Error('S30_TENANT_ATTESTATION_RESPONSE_OVERSIZE');
 const signed=verifyBridgeResponseForPath(config.secret,raw,response.status,proof,
   response.headers.get('x-cisne-bridge-response-signature')||'',
   NEXTCRM_HML_SERVICE_IDENTITY_PATH);
 if(!signed)throw Error('S30_TENANT_ATTESTATION_UNVERIFIED_HTTP_'+response.status);
 if(response.status!==200)throw Error('S30_TENANT_ATTESTATION_SIGNED_DENIAL_HTTP_'+response.status);
 let v:Record<string,unknown>;
 try{v=JSON.parse(raw);}catch{throw Error('S30_TENANT_ATTESTATION_MALFORMED');}
 if(v.authorized!==true||v.purpose!==PURPOSE||v.tenantKey!==config.instanceKey||
    v.erpTenantId!==tenantId||typeof v.serviceSubjectId!=='string'||
    !UUID.test(v.serviceSubjectId))
  throw Error('S30_TENANT_ATTESTATION_SCOPE_MISMATCH');
 return v.serviceSubjectId;
}

export async function provisionS30HmlIsolatedTenants(db:Pool):Promise<S30TenantProvision>{
 const enabled=process.env.CISNE_HML_NEXTCRM_ISOLATED_TENANTS_CONFIRM;
 if(!enabled)return {state:'disabled'};
 if(enabled!==CONFIRM||process.env.RAILWAY_ENVIRONMENT_NAME!=='homologation'||
    process.env.CISNE_HML_RELEASE_CHANNEL!=='superlote28'||
    process.env.CISNE_NEXTCRM_SYNC_WORKER!=='enabled')
  throw Error('S30_TENANT_PROVISION_NOT_HML');
 const raw=process.env.CISNE_HML_NEXTCRM_ISOLATED_TENANT_IDS||'';
 const ids=raw.split(',').map(x=>x.trim());
 if(ids.length!==2||new Set(ids).size!==2||ids.some(x=>!UUID.test(x)))
  throw Error('S30_TENANT_EXACT_TWO_IDS_REQUIRED');
 const config=getNextcrmBridgeConfig();
 // Default path remains fail-closed for legacy owners with multiple memberships.
 // The opt-in HML bootstrap creates two fresh actor+tenant contexts without
 // touching any existing membership or owner declaration.
 const syntheticOwners=await bootstrapSyntheticOwners(db,ids);
 let owners:Owner[];
 if(syntheticOwners){
  owners=syntheticOwners;
 }else{
  const result=await db.query<Owner>(`
   SELECT t.id AS tenant_id,d.identity_actor_id AS actor_id
   FROM enterprise_tenants t
   JOIN enterprise_tenant_memberships m ON m.tenant_id=t.id
    AND m.role='owner' AND m.status='active'
   JOIN cisne_erp_owner_declarations d ON d.identity_actor_id=m.actor_id
    AND d.identity_state='verified'
   WHERE t.id=ANY($1::text[]) AND t.status='active'
  `,[ids]);
  owners=result.rows;
  if(owners.length!==2||new Set(owners.map(x=>x.tenant_id)).size!==2||
     new Set(owners.map(x=>x.actor_id)).size!==2)
   throw Error('S30_TENANT_OWNER_NOT_INDEPENDENT');
 }
 for(const owner of owners){
  const count=await db.query<{count:string}>(`
    SELECT count(DISTINCT tenant_id)::text AS count
    FROM enterprise_tenant_memberships
    WHERE actor_id=$1 AND status='active'`,[owner.actor_id]);
  if(count.rows[0]?.count!=='1')
   throw Error('S30_TENANT_OWNER_MULTIPLE_ACTIVE_MEMBERSHIPS');
 }
 // Preflight all existing mappings before ANY CRM principal is created.
 const preexisting=await db.query<Mapping>(`
   SELECT erp_actor_id,nextcrm_subject_id,instance_key,active,verified_at,verified_by
   FROM nextcrm_erp_identity_mappings
   WHERE erp_actor_id=ANY($1::text[])`,[owners.map(x=>x.actor_id)]);
 if(preexisting.rows.some(x=>!x.active||!x.verified_at||
    x.instance_key!==config.instanceKey||
    !owners.some(y=>y.actor_id===x.erp_actor_id &&
      x.verified_by==='cisne-s30-tenant:'+y.tenant_id)))
  throw Error('S30_TENANT_EXISTING_MAPPING_REQUIRES_GOVERNED_MIGRATION');

 // Attestation is HMAC-signed and tenant-ID bound; no customer record is sent.
 const subjectByTenant=new Map<string,string>();
 for(const owner of owners)subjectByTenant.set(owner.tenant_id,await attestTenant(owner.tenant_id));
 if(new Set(subjectByTenant.values()).size!==2)
  throw Error('S30_TENANT_PRINCIPAL_COLLISION');
 const conn=await db.connect();
 try{
  await conn.query('BEGIN');
  await conn.query('SELECT pg_advisory_xact_lock($1)',[510230331]);
  // Frappe-style company isolation: a NextCRM subject must never be
  // silently reused by a different ERP owner, including a revoked link.
  // The two freshly attested subjects may be distinct from one another but
  // still collide with a historical owner outside this enrollment set.
  const intendedOwnerBySubject=new Map(owners.map(owner=>[
   subjectByTenant.get(owner.tenant_id),owner.actor_id,
  ]));
  const claims=await conn.query<{
   erp_actor_id:string;nextcrm_subject_id:string;instance_key:string;active:boolean;
  }>(`
   SELECT erp_actor_id,nextcrm_subject_id,instance_key,active
   FROM nextcrm_erp_identity_mappings
   WHERE nextcrm_subject_id=ANY($1::text[])
   FOR SHARE`,[[...subjectByTenant.values()]]);
  if(claims.rows.some(claim=>
    claim.erp_actor_id!==intendedOwnerBySubject.get(claim.nextcrm_subject_id)||
    claim.instance_key!==config.instanceKey||!claim.active))
   throw Error('S30_TENANT_PRINCIPAL_ALREADY_BOUND');
  let created=0,requeued=0,alreadyVerified=0;
  for(const owner of owners){
   const inScope=await conn.query(
    syntheticOwners
     ? `
       SELECT t.id FROM enterprise_tenants t
       JOIN enterprise_tenant_memberships m ON m.tenant_id=t.id
        AND m.actor_id=$2 AND m.role='owner' AND m.status='active'
       WHERE t.id=$1 AND t.status='active' FOR SHARE OF t,m`
     : `
       SELECT t.id FROM enterprise_tenants t
       JOIN enterprise_tenant_memberships m ON m.tenant_id=t.id
        AND m.actor_id=$2 AND m.role='owner' AND m.status='active'
       JOIN cisne_erp_owner_declarations d ON d.identity_actor_id=$2
        AND d.identity_state='verified'
       WHERE t.id=$1 AND t.status='active' FOR SHARE OF t,m,d`,
    [owner.tenant_id,owner.actor_id]);
   if(inScope.rowCount!==1)throw Error('S30_TENANT_OWNER_SCOPE_CHANGED');
   const membership=await conn.query<{count:string}>(`
    SELECT count(DISTINCT tenant_id)::text AS count
    FROM enterprise_tenant_memberships
    WHERE actor_id=$1 AND status='active'`,[owner.actor_id]);
   if(membership.rows[0]?.count!=='1')throw Error('S30_TENANT_MEMBERSHIP_CHANGED');
   const old=await conn.query<Mapping>(`
    SELECT erp_actor_id,nextcrm_subject_id,instance_key,active,verified_at,verified_by
    FROM nextcrm_erp_identity_mappings WHERE erp_actor_id=$1 FOR UPDATE`,[owner.actor_id]);
   const subject=subjectByTenant.get(owner.tenant_id);
   if(!subject)throw Error('S30_TENANT_PRINCIPAL_MISSING');
   if(old.rows.length){
    const v=old.rows[0];
    if(v.nextcrm_subject_id!==subject||v.instance_key!==config.instanceKey||
       !v.active||!v.verified_at||
       v.verified_by!=='cisne-s30-tenant:'+owner.tenant_id)
      throw Error('S30_TENANT_MAPPING_CONFLICT');
    alreadyVerified++;continue;
   }
   const inserted=await conn.query(`
    INSERT INTO nextcrm_erp_identity_mappings
      (erp_actor_id,nextcrm_subject_id,instance_key,active,verified_source,verified_by,verified_at)
    VALUES($1,$2,$3,true,'nextcrm-hmac-s30-isolated-tenant',$4,now())
    ON CONFLICT (erp_actor_id) DO NOTHING RETURNING erp_actor_id`,
    [owner.actor_id,subject,config.instanceKey,'cisne-s30-tenant:'+owner.tenant_id]);
   if(inserted.rowCount!==1)throw Error('S30_TENANT_MAPPING_RACE');
   created++;
   const replay=await conn.query(`
    UPDATE nextcrm_erp_sync_outbox SET status='pending',attempts=0,
     available_at=now(),last_error_code=NULL,lease_until=NULL
    WHERE erp_owner_id=$1 AND status='blocked'
     AND last_error_code='IDENTITY_MAPPING_REQUIRED'`,[owner.actor_id]);
   requeued+=replay.rowCount??0;
  }
  await conn.query('COMMIT');
  return {state:'verified',tenants:2,created,alreadyVerified,requeued};
 }catch(e){await conn.query('ROLLBACK').catch(()=>{});throw e;}
 finally{conn.release();}
}
