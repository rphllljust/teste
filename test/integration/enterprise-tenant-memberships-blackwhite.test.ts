import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET as readMembers,POST as changeMember} from '../../app/api/enterprise/tenants/[id]/members/route';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw Error('Tenant permission integration requires an isolated disposable PostgreSQL');
const url=new URL(process.env.DATABASE_URL);
if(!['localhost','127.0.0.1'].includes(url.hostname)||
 !['/cisne_ci','/cisne_test'].includes(url.pathname)||
 !['cisne_ci','cisne_test'].includes(url.username))
 throw Error('NO_GO: will not mutate real tenant memberships');

const db=new Pool({connectionString:process.env.DATABASE_URL,max:4});
const tenant=randomUUID(),otherTenant=randomUUID();
const owner=randomUUID(),coOwner=randomUUID(),admin=randomUUID(),operator=randomUUID(),outsider=randomUUID();
const route=(id=tenant)=>({params:Promise.resolve({id})});
const read=(who:string,id=tenant)=>readMembers(setTestIdentity(
 new Request('http://localhost/api/enterprise/tenants/'+id+'/members'),who),route(id));
const write=(who:string,body:object,id=tenant)=>changeMember(setTestIdentity(
 new Request('http://localhost/api/enterprise/tenants/'+id+'/members',{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
 }),who),route(id));
before(async()=>{
 const now=new Date().toISOString();
 for(const [id,slug,actor] of [[tenant,'a',owner],[otherTenant,'b',outsider]]){
  await db.query('INSERT INTO enterprise_tenants(id,slug,name,created_by,created_at) VALUES($1,$2,$3,$4,$5)',
   [id,'ci-auth-'+slug+'-'+id.slice(0,8),'CI synthetic enterprise',actor,now]);
 }
 for(const [tid,actor,role] of [
  [tenant,owner,'owner'],[tenant,coOwner,'owner'],[tenant,admin,'admin'],
  [tenant,operator,'operator'],[otherTenant,outsider,'owner'],
 ]){
  await db.query('INSERT INTO enterprise_tenant_memberships(tenant_id,actor_id,role,created_at) VALUES($1,$2,$3,$4)',
   [tid,actor,role,now]);
 }
});
after(async()=>{await closeDatabase();await db.end();});
test('enterprise access boundary denies outsiders and nonadmin readers',async()=>{
 assert.equal((await read(outsider)).status,404);
 assert.equal((await read(operator)).status,403);
 assert.equal((await read(admin)).status,200);
 const mine=await read(owner);
 assert.equal(mine.status,200);
 assert.ok((await mine.json() as {items:Array<{actorId:string}>}).items.some(x=>x.actorId===owner));
 assert.equal((await read(owner,otherTenant)).status,404);
});
test('provision, idempotency and deactivation preserve role segregation and audit',async()=>{
 const target=randomUUID(),key=randomUUID();
 const body={action:'provision',commandKey:key,actorId:target,role:'auditor'};
 assert.equal((await write(operator,body)).status,403);
 assert.equal((await write(admin,body)).status,403);
 assert.equal((await write(outsider,body)).status,404);
 const created=await write(owner,body);
 assert.equal(created.status,201);
 const replay=await write(owner,body);
 assert.equal(replay.status,200);
 assert.equal((await replay.json() as {replayed:boolean}).replayed,true);
 assert.equal((await write(owner,{...body,role:'admin'})).status,409);
 assert.equal((await write(owner,{...body,commandKey:randomUUID(),role:'owner'})).status,400);
 const rows=await db.query("SELECT role,status FROM enterprise_tenant_memberships WHERE tenant_id=$1 AND actor_id=$2",[tenant,target]);
 assert.deepEqual(rows.rows,[{role:'auditor',status:'active'}]);
 const deactivate={action:'deactivate',commandKey:randomUUID(),actorId:target};
 assert.equal((await write(coOwner,deactivate)).status,201);
 assert.equal((await write(coOwner,deactivate)).status,200);
 assert.equal((await write(owner,{...deactivate,commandKey:randomUUID()})).status,404);
 const events=await db.query('SELECT action FROM enterprise_permission_events WHERE tenant_id=$1 AND resource_id=$2 ORDER BY created_at',[tenant,target]);
 assert.deepEqual(events.rows.map(x=>x.action),['membership.provisioned','membership.deactivated']);
 const status=await db.query('SELECT status FROM enterprise_tenant_memberships WHERE tenant_id=$1 AND actor_id=$2',[tenant,target]);
 assert.equal(status.rows[0].status,'inactive');
});
test('owner may not deactivate own or another owner account',async()=>{
 assert.equal((await write(owner,{action:'deactivate',commandKey:randomUUID(),actorId:owner})).status,409);
 assert.equal((await write(owner,{action:'deactivate',commandKey:randomUUID(),actorId:coOwner})).status,409);
 const owners=await db.query("SELECT count(*)::int AS count FROM enterprise_tenant_memberships WHERE tenant_id=$1 AND role='owner' AND status='active'",[tenant]);
 assert.equal(owners.rows[0].count,2);
});
test('simultaneous provisioning of one actor yields one success and one business conflict, never SQL 503',async()=>{
 const target=randomUUID();
 const results=await Promise.all(Array.from({length:4},()=>write(owner,{
  action:'provision',commandKey:randomUUID(),actorId:target,role:'operator',
 })));
 const codes=results.map(x=>x.status).sort((a,b)=>a-b);
 assert.deepEqual(codes,[201,409,409,409],
  'absent-membership SELECT FOR UPDATE is not enough to serialize concurrent provision');
 const rows=await db.query('SELECT count(*)::int AS n FROM enterprise_tenant_memberships WHERE tenant_id=$1 AND actor_id=$2',[tenant,target]);
 assert.equal(rows.rows[0].n,1);
 const audit=await db.query('SELECT count(*)::int AS n FROM enterprise_permission_events WHERE tenant_id=$1 AND resource_id=$2',[tenant,target]);
 assert.equal(audit.rows[0].n,1);
});
