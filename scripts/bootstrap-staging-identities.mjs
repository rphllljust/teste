import {Pool} from 'pg';
import {hashPersonalPassword} from '../lib/api/personal-login.mjs';
import {validateStagingIdentityBootstrap} from './staging-identity-policy.mjs';

// No implicit/bootstrap-at-start path. Explicitly confirmed, staging only.
const identities=validateStagingIdentityBootstrap(process.env);
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1,connectionTimeoutMillis:5000});
let client;
try{
 client=await pool.connect();
 await client.query('BEGIN');
 await client.query('SELECT pg_advisory_xact_lock($1)',[510230327]);
 const supplied=process.env.CISNE_HML_UAT_TENANT_ID;
 const tenants=supplied
  ?await client.query("SELECT id FROM enterprise_tenants WHERE id=$1 AND status='active'",[supplied])
  :await client.query("SELECT id FROM enterprise_tenants WHERE status='active' ORDER BY created_at,id LIMIT 2");
 if(tenants.rows.length!==1)
  throw new Error('HML_BOOTSTRAP_REQUIRES_ONE_EXPLICIT_ACTIVE_TENANT');
 const tenantId=tenants.rows[0].id;
 let inserted=0;
 for(const item of identities){
  // Reject role changes, deactivations, and ambiguous credentials. Nothing is
  // silently re-enabled after a legitimate administrative security decision.
  const member=await client.query(
   'SELECT role,status FROM enterprise_tenant_memberships WHERE tenant_id=$1 AND actor_id=$2 FOR UPDATE',
   [tenantId,item.actor]);
  if(member.rows.length){
   if(member.rows[0].status!=='active'||member.rows[0].role!==item.role)
    throw new Error('HML_BOOTSTRAP_EXISTING_MEMBERSHIP_REQUIRES_MANUAL_REVIEW');
  }else{
   await client.query(
    "INSERT INTO enterprise_tenant_memberships(tenant_id,actor_id,role,status,created_at) VALUES($1,$2,$3,'active',now())",
    [tenantId,item.actor,item.role]);
  }

  if(item.key){
   const result=await client.query(
    'SELECT identity_actor_id,identity_state FROM cisne_erp_owner_declarations WHERE owner_key=$1 FOR UPDATE',
    [item.key]);
   if(result.rows.length!==1||
      (result.rows[0].identity_actor_id&&result.rows[0].identity_actor_id!==item.actor))
    throw new Error('HML_BOOTSTRAP_OWNER_DECLARATION_CONFLICT');
   if(result.rows[0].identity_state!=='verified')
    await client.query(
     "UPDATE cisne_erp_owner_declarations SET identity_actor_id=$1,identity_state='verified' WHERE owner_key=$2",
     [item.actor,item.key]);
  }

  const accounts=await client.query(
   'SELECT actor_id,login_handle,enabled FROM cisne_login_accounts WHERE actor_id=$1 OR login_handle=$2 FOR UPDATE',
   [item.actor,item.login]);
  if(accounts.rows.length){
   if(accounts.rows.length!==1||accounts.rows[0].actor_id!==item.actor||
      accounts.rows[0].login_handle!==item.login||accounts.rows[0].enabled!==true)
    throw new Error('HML_BOOTSTRAP_EXISTING_LOGIN_REQUIRES_MANUAL_REVIEW');
   continue; // Existing password/hash never overwritten.
  }
  const credentials=await hashPersonalPassword(item.password);
  await client.query(
   'INSERT INTO cisne_login_accounts(actor_id,login_handle,salt,password_hash,enabled,updated_at) VALUES($1,$2,$3,$4,true,now())',
   [item.actor,item.login,credentials.salt,credentials.hash]);
  inserted++;
 }
 await client.query('COMMIT');
 console.info('HML_BOOTSTRAP_COMPLETE',JSON.stringify({createdAccounts:inserted}));
}catch(e){
 if(client)await client.query('ROLLBACK').catch(()=>{});
 console.error('HML_BOOTSTRAP_ABORTED',e instanceof Error?e.message:'unknown');
 process.exitCode=1;
}finally{
 client?.release();
 await pool.end();
}
