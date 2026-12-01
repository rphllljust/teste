import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {closeDatabase} from '../../db/raw';
import {POST as command,GET as list} from '../../app/api/enterprise/exception-treatments/route';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)throw Error('Requires disposable PostgreSQL');
const conn=new URL(process.env.DATABASE_URL);
if(!['localhost','127.0.0.1'].includes(conn.hostname)||!['/cisne_ci','/cisne_test'].includes(conn.pathname))
 throw Error('Refuse mutating business fixtures on non-CI database');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:2});
const tenantId=randomUUID(),owner=randomUUID(),second=randomUUID(),operator=randomUUID();
const orderId=randomUUID(),caseId=randomUUID();
const url='http://localhost/api/enterprise/exception-treatments';
const req=(actor:string,body?:unknown)=>setTestIdentity(new Request(url,{
 method:body?'POST':'GET',headers:{'content-type':'application/json'},
 ...(body?{body:JSON.stringify(body)}:{}),
}),actor);
const act=(actor:string,action:Record<string,unknown>)=>command(req(actor,{key:randomUUID(),tenantId,...action}));
after(async()=>{await closeDatabase();await pool.end();});
test('persisted exception: owner assignment, individual operator, actual remediation, independent approval, idempotency',async()=>{
 const now=new Date().toISOString();
 await pool.query("INSERT INTO enterprise_tenants(id,slug,name,created_by,created_at) VALUES($1,$2,'Wave13 governance CI',$3,$4)",
 [tenantId,'gov-'+tenantId.slice(0,8),owner,now]);
 for(const [actor,role] of [[owner,'owner'],[second,'owner'],[operator,'operator']])
  await pool.query('INSERT INTO enterprise_tenant_memberships(tenant_id,actor_id,role,created_at) VALUES($1,$2,$3,$4)',
   [tenantId,actor,role,now]);
 await pool.query("INSERT INTO service_orders(id,owner_id,title,client,category,description,created_at,status) VALUES($1,$2,'Case UAT','Client','Serviço','No measurement',$3,'completed')",
  [orderId,owner,now]);
 const assign={action:'assign',id:caseId,category:'operations',ruleCode:'COMPLETED_WITHOUT_MEASUREMENT',
  entityId:orderId,assigneeActorId:operator,dueOn:'2099-01-01'};
 assert.equal((await act(second,assign)).status,409,'foreign owner cannot assign another owner legacy exception');
 const created=await act(owner,assign);
 assert.equal(created.status,201,JSON.stringify(await created.clone().json()));
 const replayKey=randomUUID();
 const same={key:replayKey,tenantId,...assign};
 assert.equal((await command(req(owner,same))).status,409,'another command cannot reassign existing case');
 assert.equal((await act(operator,{action:'verify',id:caseId,expectedVersion:1})).status,409);
 assert.equal((await act(operator,{action:'start',id:caseId,expectedVersion:1})).status,201);
 assert.equal((await act(operator,{action:'submit',id:caseId,expectedVersion:2,evidenceReference:'MEASUREMENT-CI-EVIDENCE'})).status,201);
 const noProof=await act(second,{action:'verify',id:caseId,expectedVersion:3});
 assert.equal(noProof.status,409,'notes are not source remediation');
 const measurementId=randomUUID();
 await pool.query("INSERT INTO measurements(id,order_id,description,amount,status,created_at) VALUES($1,$2,'New measurement',1000,'draft',$3)",
   [measurementId,orderId,now]);
 const verified=await act(second,{action:'verify',id:caseId,expectedVersion:3});
 assert.equal(verified.status,201,JSON.stringify(await verified.clone().json()));
 assert.equal((await act(second,{action:'close',id:caseId,expectedVersion:4})).status,201);
 const events=await pool.query('SELECT action FROM enterprise_exception_treatment_events WHERE treatment_id=$1 ORDER BY created_at,id',[caseId]);
 assert.deepEqual(events.rows.map(r=>r.action),['assign','start','submit','verify','close']);
 const listUser=await list(setTestIdentity(new Request(url+'?tenantId='+tenantId),operator));
 assert.equal(listUser.status,200);
 const body=await listUser.json() as {items:Array<{id:string;status:string}>};
 assert.ok(body.items.some(x=>x.id===caseId&&x.status==='closed'));
});
