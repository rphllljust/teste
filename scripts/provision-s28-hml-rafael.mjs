import {randomUUID} from 'node:crypto';

export const RAFAEL_HML_CONFIRM='PROVISION_VERIFIED_RAFAEL_HML_ONLY';

/**
 * Restricted HML-only operator action. Not a login side effect or an
 * authentication bypass: creates a distinct named owner identity with an
 * audited membership only in the one existing tenant owned by the trusted
 * staging actor. Refuses ambiguous accounts, memberships and tenants.
 */
export async function provisionS28HmlRafael(client,env=process.env){
 const approval=env.CISNE_HML_RAFAEL_PROVISION_CONFIRM;
 if(!approval)return {state:'disabled'};
 if(approval!==RAFAEL_HML_CONFIRM||
   env.RAILWAY_ENVIRONMENT_NAME!=='homologation'||
   env.CISNE_HML_RELEASE_CHANNEL!=='superlote28'||
   env.CISNE_HML_NAMED_LOGIN!=='rafael'||
   env.CISNE_STAGING_AUTH_MODE==='individual'||
   !/^[a-f0-9]{64}$/.test(env.CISNE_STAGING_LOGIN_HASH||'')||
   typeof env.CISNE_STAGING_ACTOR_ID!=='string'||
   env.CISNE_STAGING_ACTOR_ID.length<8)
   throw Error('HML_RAFAEL_PROVISION_PRECONDITIONS_NOT_MET');
 await client.query('BEGIN');
 try{
  await client.query('SELECT pg_advisory_xact_lock($1)',[510230328]);
  const owner=await client.query(
   "SELECT identity_actor_id,identity_state FROM cisne_erp_owner_declarations WHERE owner_key='rafael' FOR UPDATE");
  if(owner.rows.length!==1)throw Error('HML_RAFAEL_DECLARATION_NOT_UNIQUE');
  const declared=owner.rows[0];
  if(declared.identity_state==='verified'){
   const existing=await client.query(
    `SELECT 1 FROM enterprise_tenant_memberships m
     JOIN enterprise_tenants t ON t.id=m.tenant_id AND t.status='active'
     WHERE m.actor_id=$1 AND m.status='active' AND m.role='owner' LIMIT 1`,
    [declared.identity_actor_id]);
   if(!declared.identity_actor_id||existing.rows.length!==1)
    throw Error('HML_RAFAEL_ALREADY_LINKED_BUT_NOT_ACTIVE_OWNER');
   await client.query('COMMIT');
   return {state:'already_verified'};
  }
  if(declared.identity_state!=='unlinked'||declared.identity_actor_id!==null)
   throw Error('HML_RAFAEL_DECLARATION_CONFLICT');
  const tenants=await client.query(
   `SELECT DISTINCT m.tenant_id
    FROM enterprise_tenant_memberships m
    JOIN enterprise_tenants t ON t.id=m.tenant_id AND t.status='active'
    WHERE m.actor_id=$1 AND m.status='active' AND m.role='owner'
    ORDER BY m.tenant_id`,[env.CISNE_STAGING_ACTOR_ID]);
  const specified=env.CISNE_HML_UAT_TENANT_ID||'';
  const eligible=specified
   ?tenants.rows.filter(row=>row.tenant_id===specified):tenants.rows;
  let tenantId;
  if(eligible.length===1&&(specified||tenants.rows.length===1)){
   tenantId=eligible[0].tenant_id;
  }else if(!specified&&tenants.rows.length===0&&
    env.CISNE_HML_SYNTHETIC_TENANT_CONFIRM==='CREATE_HML_SYNTHETIC_TENANT_ONLY_WHEN_EMPTY'){
   // Synthetic HML ONLY: never attach a new owner to unknown existing tenant
   // or to a database containing unrelated customer/enterprise data.
   const inventory=await client.query(`
    SELECT
      (SELECT COUNT(*)::integer FROM enterprise_tenants) AS tenants,
      (SELECT COUNT(*)::integer FROM enterprise_tenant_memberships) AS memberships,
      (SELECT COUNT(*)::integer FROM cisne_erp_owner_declarations
         WHERE identity_state='verified') AS verified_owners
   `);
   const counts=inventory.rows[0];
   if(inventory.rows.length!==1||counts.tenants!==0||
      counts.memberships!==0||counts.verified_owners!==0)
    throw Error('HML_RAFAEL_SYNTHETIC_TENANT_DATABASE_NOT_EMPTY');
   tenantId=randomUUID();
   await client.query(`
     INSERT INTO enterprise_tenants(id,slug,name,status,created_by,created_at)
     VALUES($1,'cisne-s28-hml-uat-synthetic','CISNE S28 HML - DADOS FICTICIOS',
            'active',$2,now()::text)`,[tenantId,env.CISNE_STAGING_ACTOR_ID]);
   await client.query(`
     INSERT INTO enterprise_tenant_memberships
      (tenant_id,actor_id,role,status,created_at)
     VALUES($1,$2,'owner','active',now()::text)`,
     [tenantId,env.CISNE_STAGING_ACTOR_ID]);
   await client.query(`
     INSERT INTO enterprise_permission_events
      (id,tenant_id,actor_id,action,resource_id,correlation_id,created_at)
     VALUES($1,$2,$3,'hml_synthetic_tenant_provision',$4,$5,now()::text)`,
     [randomUUID(),tenantId,env.CISNE_STAGING_ACTOR_ID,tenantId,randomUUID()]);
  }else{
   throw Error('HML_RAFAEL_REQUIRES_ONE_AUTHORIZED_OWNER_TENANT');
  }
  // New owner actor never equals the shared staging actor or the other owner.
  const actorId='hml-s28-rafael-'+randomUUID();
  await client.query(
   `INSERT INTO enterprise_tenant_memberships
    (tenant_id,actor_id,role,status,created_at)
    VALUES($1,$2,'owner','active',now()::text)`,[tenantId,actorId]);
  const update=await client.query(
   `UPDATE cisne_erp_owner_declarations
      SET identity_actor_id=$1, identity_state='verified'
      WHERE owner_key='rafael' AND identity_state='unlinked'
        AND identity_actor_id IS NULL`,[actorId]);
  if(update.rowCount!==1)throw Error('HML_RAFAEL_OWNER_IDENTITY_CAS_FAILED');
  await client.query(
   `INSERT INTO enterprise_permission_events
    (id,tenant_id,actor_id,action,resource_id,correlation_id,created_at)
    VALUES($1,$2,$3,'hml_named_owner_provision','rafael',$4,now()::text)`,
   [randomUUID(),tenantId,actorId,randomUUID()]);
  await client.query('COMMIT');
  return {state:'created_verified_owner'};
 }catch(e){
  await client.query('ROLLBACK').catch(()=>{});
  throw e;
 }
}
