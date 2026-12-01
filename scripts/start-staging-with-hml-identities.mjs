import {spawn} from 'node:child_process';
import pg from 'pg';
import {hashPersonalPassword} from '../lib/api/personal-login.mjs';

const identities=[
  {key:'abrahim',actor:process.env.CISNE_HML_OWNER_A_ACTOR_ID,login:process.env.CISNE_HML_OWNER_A_LOGIN,password:process.env.CISNE_HML_OWNER_A_PASSPHRASE,role:'owner'},
  {key:'rafael',actor:process.env.CISNE_HML_OWNER_B_ACTOR_ID,login:process.env.CISNE_HML_OWNER_B_LOGIN,password:process.env.CISNE_HML_OWNER_B_PASSPHRASE,role:'owner'},
  {key:null,actor:process.env.CISNE_HML_EMPLOYEE_ACTOR_ID,login:process.env.CISNE_HML_EMPLOYEE_LOGIN,password:process.env.CISNE_HML_EMPLOYEE_PASSPHRASE,role:'operator'},
];

async function provision(){
  const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1});
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const tenant=await client.query("SELECT id FROM enterprise_tenants WHERE status='active' ORDER BY created_at LIMIT 1");
    if(!tenant.rows.length) throw new Error('HML_TENANT_NOT_FOUND');
    const tenantId=tenant.rows[0].id;
    for(const identity of identities){
      if(!identity.actor||!identity.login||!identity.password) throw new Error('HML_IDENTITY_ENV_MISSING');
      if(identity.key){
        await client.query(
          "UPDATE cisne_erp_owner_declarations SET identity_actor_id=$1,identity_state='verified' WHERE owner_key=$2",
          [identity.actor,identity.key],
        );
      }
      await client.query(
        "UPDATE enterprise_tenant_memberships SET role=$3,status='active' WHERE tenant_id=$1 AND actor_id=$2",
        [tenantId,identity.actor,identity.role],
      );
      await client.query(
        "INSERT INTO enterprise_tenant_memberships(tenant_id,actor_id,role,status,created_at) VALUES($1,$2,$3,'active',now()) ON CONFLICT DO NOTHING",
        [tenantId,identity.actor,identity.role],
      );
      const credential=await hashPersonalPassword(identity.password);
      await client.query(
        'INSERT INTO cisne_login_accounts(actor_id,login_handle,salt,password_hash,enabled,updated_at) VALUES($1,$2,$3,$4,true,now()) ON CONFLICT(actor_id) DO UPDATE SET login_handle=EXCLUDED.login_handle,salt=EXCLUDED.salt,password_hash=EXCLUDED.password_hash,enabled=true,updated_at=now()',
        [identity.actor,identity.login,credential.salt,credential.hash],
      );
    }
    await client.query('DELETE FROM cisne_login_attempts');
    await client.query('COMMIT');
    console.info('CISNE_HML_IDENTITIES_PROVISIONED');
  }catch(error){
    await client.query('ROLLBACK').catch(()=>{});
    console.error('CISNE_HML_IDENTITY_PROVISION_FAILED',error instanceof Error?error.message:'unknown');
    throw error;
  }finally{
    client.release();
    await pool.end();
  }
}

await provision();
const child=spawn('pnpm',['exec','vinext','start','--host','0.0.0.0','--port',process.env.PORT??'8787'],{stdio:'inherit',env:process.env});
child.on('exit',code=>process.exit(code??1));
child.on('error',error=>{console.error(error);process.exit(1);});
