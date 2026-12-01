#!/usr/bin/env node
/**
 * Protected, no-mutation real Railway Staging evidence.
 * Require two distinct verified controllers and an assigned employee.
 * Never print identifiers, passphrases, cookies or business records.
 */
import assert from 'node:assert/strict';
const base=process.env.CISNE_HML_BASE_URL;
assert.equal(base,'https://cisne-web-staging-staging.up.railway.app','Staging-only allowlist');
const tenant=process.env.CISNE_HML_TENANT_ID||'';
assert.match(tenant,/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i,'private target tenant required');
const roles=[
 ['controllerA','CISNE_HML_OWNER_A_LOGIN','CISNE_HML_OWNER_A_PASSPHRASE','owner'],
 ['controllerB','CISNE_HML_OWNER_B_LOGIN','CISNE_HML_OWNER_B_PASSPHRASE','owner'],
 ['employee','CISNE_HML_EMPLOYEE_LOGIN','CISNE_HML_EMPLOYEE_PASSPHRASE','operator'],
];
const headers={'Content-Type':'application/json','Origin':base};
const policy=await fetch(base+'/api/auth/staging-login',{headers:{Accept:'application/json'}});
assert.equal(policy.status,200);
const access=await policy.json();
assert.equal(access.authMode,'individual',
 'NO_GO: personal staging mode is not activated');
const actors=new Set();
for(const [role,loginKey,secretKey,expectedRole] of roles){
 const login=process.env[loginKey]||'',passphrase=process.env[secretKey]||'';
 assert.ok(login.length>=3&&passphrase.length>=32,
  'NO_GO: missing protected individual UAT credential');
 const result=await fetch(base+'/api/auth/staging-login',{
  method:'POST',headers,body:JSON.stringify({login,passphrase}),redirect:'manual',
 });
 assert.equal(result.status,200,role+' personal login must succeed');
 const cookie=(result.headers.get('set-cookie')||'').split(';')[0];
 assert.match(cookie,/^__Host-cisne_staging=[A-Za-z0-9_.-]+$/);
 const token=cookie.split('=')[1];
 const claims=JSON.parse(Buffer.from(token.split('.')[0],'base64url').toString('utf8'));
 assert.equal(claims.v,2);
 assert.equal(claims.aud,'cisne-staging-personal');
 assert.ok(!actors.has(claims.sub),'NO_GO: sessions must belong to distinct actors');
 actors.add(claims.sub);
 const authorized={Cookie:cookie,Accept:'application/json'};
 const memberships=await fetch(base+'/api/enterprise/tenants',{headers:authorized});
 assert.equal(memberships.status,200,role+' tenant memberships');
 const m=await memberships.json();
 const own=(m.items||[]).find(x=>x.id===tenant);
 assert.equal(own?.role,expectedRole,role+' authoritative tenant role');
 const readiness=await fetch(base+'/api/enterprise/tenants/'+tenant+'/service-needs/readiness',{headers:authorized});
 if(role==='employee'){
  assert.equal(readiness.status,403,'employee cannot inspect controller GO readiness');
  const inbox=await fetch(base+'/api/enterprise/tenants/'+tenant+'/employee-inbox',{headers:authorized});
  assert.equal(inbox.status,200,'employee receives personal authorized inbox');
  const data=await inbox.json();
  assert.ok(Array.isArray(data.items));
  for(const assigned of data.items){
   for(const confidential of ['internalCostCents','approvedSalePriceCents','marginBps','salePriceCents'])
    assert.ok(!(confidential in assigned),'employee field leaks commercial finance data');
  }
 }else{
  assert.equal(readiness.status,200,role+' controller GO projection');
  const status=await readiness.json();
  assert.equal(status.findings?.find(x=>x.code==='staging_personal_auth')?.ok,true);
  const tower=await fetch(base+'/api/enterprise/tenants/'+tenant+'/service-needs/control-tower',{headers:authorized});
  assert.equal(tower.status,200,'controller operational tower');
 }
 console.log('CISNE_UAT_ROLE_PASS '+role);
}
assert.equal(actors.size,3);
console.log('CISNE_UAT_PERSONAL_SESSIONS_VERIFIED=3 (READ_ONLY; requires separate transactional UAT)');
