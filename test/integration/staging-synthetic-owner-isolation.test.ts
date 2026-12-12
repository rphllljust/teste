import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {POST as syntheticLogin} from '../../app/api/auth/staging-login/route';
import {closeDatabase} from '../../db/raw';

/**
 * Real PostgreSQL CI regression: a synthetic ERP HML principal with a second
 * active tenant membership cannot authenticate to a selected tenant.
 * No production or Railway database may be used for this test.
 */
if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw Error('S30_SYNTHETIC_OWNER_REQUIRES_DISPOSABLE_PG');
const url=new URL(process.env.DATABASE_URL);
if(!['127.0.0.1','localhost'].includes(url.hostname)||
   !['/cisne_ci','/cisne_test'].includes(url.pathname)||
   !['cisne_ci','cisne_test'].includes(url.username))
 throw Error('NO_GO_SYNTHETIC_OWNER_NON_DISPOSABLE_DATABASE');

const pool=new Pool({connectionString:process.env.DATABASE_URL,max:2});
const origin='https://cisne-erp-hml-homologation.up.railway.app';
const tenantA=randomUUID(),tenantB=randomUUID(),actorA=randomUUID(),actorB=randomUUID();
const proof=randomBytes(48).toString('hex'),sessionSecret=randomBytes(48).toString('hex');
const baseline={...process.env};
const requests=(id:string,secret=proof)=>new Request(origin+'/api/auth/staging-login',{
 method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
 body:JSON.stringify({login:'s30-synthetic-owner',tenantId:id,proof:secret}),
});
before(async()=>{
 Object.assign(process.env,{
  NODE_ENV:'test',RAILWAY_ENVIRONMENT_NAME:'homologation',
  CISNE_HML_RELEASE_CHANNEL:'superlote28',
  CISNE_HML_S30_SYNTHETIC_OWNER_CONFIRM:'HML_ONLY_S30_SYNTHETIC_OWNERS_V1',
  CISNE_HML_S30_SYNTHETIC_SESSION_CONFIRM:proof,
  CISNE_HML_NEXTCRM_ISOLATED_TENANT_IDS:tenantA+','+tenantB,
  CISNE_STAGING_PUBLIC_ORIGIN:origin,
  CISNE_STAGING_SESSION_SECRET:sessionSecret,
  CISNE_STAGING_AUTH_MODE:'shared',
 });
 const now=new Date().toISOString();
 await pool.query(`INSERT INTO enterprise_tenants(id,slug,name,status,created_by,created_at)
 VALUES($1,$2,'S30 CI owner A','active',$3,$4),($5,$6,'S30 CI owner B','active',$7,$4)`,
 [tenantA,'s30-auth-a-'+tenantA.slice(0,8),actorA,now,
  tenantB,'s30-auth-b-'+tenantB.slice(0,8),actorB]);
 for(const [tenant,actor] of [[tenantA,actorA],[tenantB,actorB]]){
  await pool.query(`INSERT INTO enterprise_tenant_memberships
   (tenant_id,actor_id,role,status,created_at) VALUES($1,$2,'owner','active',$3)`,
   [tenant,actor,now]);
 }
});
after(async()=>{
 await pool.query('DELETE FROM enterprise_tenant_memberships WHERE tenant_id=ANY($1::text[])',[[tenantA,tenantB]]);
 await pool.query('DELETE FROM enterprise_tenants WHERE id=ANY($1::text[])',[[tenantA,tenantB]]);
 await closeDatabase();await pool.end();
 for(const key of Object.keys(process.env))if(!(key in baseline))delete process.env[key];
 Object.assign(process.env,baseline);
});
test('REL-10 synthetic HML login enforces single active company and independent owners in real PostgreSQL',async()=>{
 const rejected=await syntheticLogin(requests(tenantA,randomBytes(48).toString('hex')));
 assert.equal(rejected.status,401,'guessed proof is unauthorized');
 assert.equal(rejected.headers.has('set-cookie'),false);
 const first=await syntheticLogin(requests(tenantA));
 assert.equal(first.status,200,'single-company owner should authenticate');
 assert.equal(first.headers.has('set-cookie'),true);
 const before=await syntheticLogin(requests(tenantB));
 assert.equal(before.status,200,'independent owner B is authorized in own tenant');
 // Give actor A a second ACTIVE membership without changing their original owner
 // role. Previous login SQL counted only rows inside tenant A and incorrectly
 // permitted authentication even after this cross-company membership appeared.
 await pool.query(`INSERT INTO enterprise_tenant_memberships
  (tenant_id,actor_id,role,status,created_at) VALUES($1,$2,'operator','active',$3)`,
  [tenantB,actorA,new Date().toISOString()]);
 const denied=await syntheticLogin(requests(tenantA));
 assert.equal(denied.status,409,'actor with multiple companies must fail closed');
 assert.equal(denied.headers.has('set-cookie'),false);
 const independent=await syntheticLogin(requests(tenantB));
 assert.equal(independent.status,200,'unrelated owner must remain authorized');
 await pool.query('DELETE FROM enterprise_tenant_memberships WHERE tenant_id=$1 AND actor_id=$2',
  [tenantB,actorA]);
 const restored=await syntheticLogin(requests(tenantA));
 assert.equal(restored.status,200,'owner becomes eligible after removal of the extra membership');
});
