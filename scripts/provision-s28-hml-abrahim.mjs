import {randomUUID} from 'node:crypto';

export const ABRAHIM_HML_CONFIRM='PROVISION_VERIFIED_ABRAHIM_HML_ONLY';

/**
 * Explicit HML-only enrollment of the declared co-owner Abrahim into the
 * same already-provisioned synthetic CISNE tenant as the verified Rafael.
 * This never alters production, existing identities or tenant permissions.
 */
export async function provisionS28HmlAbrahim(client,env=process.env){
 if(!env.CISNE_HML_ABRAHIM_PROVISION_CONFIRM)return {state:'disabled'};
 if(env.CISNE_HML_ABRAHIM_PROVISION_CONFIRM!==ABRAHIM_HML_CONFIRM||
    env.RAILWAY_ENVIRONMENT_NAME!=='homologation'||
    env.CISNE_HML_RELEASE_CHANNEL!=='superlote28'||
    env.CISNE_HML_NAMED_LOGIN!=='rafael'||
    env.CISNE_STAGING_AUTH_MODE==='individual'||
    !/^[a-f0-9]{64}$/.test(env.CISNE_HML_OWNER_A_LOGIN_HASH||''))
  throw Error('HML_ABRAHIM_PROVISION_PRECONDITIONS_NOT_MET');
 await client.query('BEGIN');
 try{
  await client.query('SELECT pg_advisory_xact_lock($1)',[510230329]);
  const found=await client.query(`
   SELECT t.id AS tenant_id, b.identity_actor_id AS rafael_actor
   FROM enterprise_tenants t
   JOIN enterprise_tenant_memberships mb ON mb.tenant_id=t.id
      AND mb.status='active' AND mb.role='owner'
   JOIN cisne_erp_owner_declarations b ON b.owner_key='rafael'
      AND b.identity_state='verified' AND b.identity_actor_id=mb.actor_id
   WHERE t.slug='cisne-s28-hml-uat-synthetic' AND t.status='active'`);
  if(found.rows.length!==1)throw Error('HML_ABRAHIM_REQUIRES_VERIFIED_RAFAEL_SYNTHETIC_TENANT');
  const {tenant_id:tenantId,rafael_actor:rafaelActor}=found.rows[0];
  const result=await client.query(`
   SELECT identity_actor_id,identity_state
   FROM cisne_erp_owner_declarations
   WHERE owner_key='abrahim' FOR UPDATE`);
  if(result.rows.length!==1)throw Error('HML_ABRAHIM_DECLARATION_NOT_UNIQUE');
  const declared=result.rows[0];
  if(declared.identity_state==='verified'){
   if(!declared.identity_actor_id||declared.identity_actor_id===rafaelActor)
    throw Error('HML_ABRAHIM_OWNER_IDENTITY_CONFLICT');
   const existing=await client.query(`
    SELECT 1 FROM enterprise_tenant_memberships
    WHERE tenant_id=$1 AND actor_id=$2 AND role='owner' AND status='active'
    LIMIT 1`,[tenantId,declared.identity_actor_id]);
   if(existing.rows.length!==1)
    throw Error('HML_ABRAHIM_OWNER_MEMBERSHIP_CONFLICT');
   await client.query('COMMIT');
   return {state:'already_verified'};
  }
  if(declared.identity_state!=='unlinked'||declared.identity_actor_id!==null)
   throw Error('HML_ABRAHIM_DECLARATION_CONFLICT');
  const actor='hml-s28-abrahim-'+randomUUID();
  if(actor===rafaelActor)throw Error('HML_ABRAHIM_ACTOR_CONFLICT');
  await client.query(`
   INSERT INTO enterprise_tenant_memberships
    (tenant_id,actor_id,role,status,created_at)
   VALUES($1,$2,'owner','active',now()::text)`,[tenantId,actor]);
  const updated=await client.query(`
   UPDATE cisne_erp_owner_declarations
   SET identity_actor_id=$1,identity_state='verified'
   WHERE owner_key='abrahim' AND identity_state='unlinked'
    AND identity_actor_id IS NULL`,[actor]);
  if(updated.rowCount!==1)throw Error('HML_ABRAHIM_OWNER_CAS_FAILED');
  await client.query(`
   INSERT INTO enterprise_permission_events
    (id,tenant_id,actor_id,action,resource_id,correlation_id,created_at)
   VALUES($1,$2,$3,'hml_named_owner_provision','abrahim',$4,now()::text)`,
   [randomUUID(),tenantId,actor,randomUUID()]);
  await client.query('COMMIT');
  return {state:'created_verified_owner'};
 }catch(error){
  await client.query('ROLLBACK').catch(()=>{});
  throw error;
 }
}
