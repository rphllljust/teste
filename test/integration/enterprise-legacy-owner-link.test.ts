import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {closeDatabase} from '../../db/raw';
import {GET,POST} from '../../app/api/enterprise/tenants/[id]/legacy-owners/route';
if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)throw Error('Disposable CI DB required');
const db=new URL(process.env.DATABASE_URL);
if(!['localhost','127.0.0.1'].includes(db.hostname)||!['/cisne_ci','/cisne_test'].includes(db.pathname))
 throw Error('NO-GO: refuse shared data modification');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:2});
const owner1=randomUUID(),owner2=randomUUID(),legacy=randomUUID(),tenantId=randomUUID(),orderId=randomUUID();
const prevEnv=process.env.CISNE_STAGING_ACTOR_ID;
const route={params:Promise.resolve({id:tenantId})};
const request=(who:string,data?:unknown)=>setTestIdentity(new Request('http://localhost/api/enterprise/tenants/'+tenantId+'/legacy-owners',{
 method:data?'POST':'GET',headers:{'content-type':'application/json'},
 ...(data?{body:JSON.stringify(data)}:{})}),who);
after(async()=>{
 process.env.CISNE_STAGING_ACTOR_ID=prevEnv??'';
 await pool.query("UPDATE cisne_erp_owner_declarations SET identity_actor_id=NULL,identity_state='unlinked' WHERE owner_key IN ('abrahim','rafael')");
 // Immutable approval events intentionally retained inside this disposable DB.
 await closeDatabase();await pool.end();
});
test('two distinct owner approvals grant read-only legacy inventory without rewriting the original author',async()=>{
 process.env.CISNE_STAGING_ACTOR_ID=legacy;
 const now=new Date().toISOString();
 await pool.query("INSERT INTO enterprise_tenants(id,slug,name,created_by,created_at) VALUES($1,$2,'Acervo legado UAT',$3,$4)",
  [tenantId,'legacy-'+tenantId.slice(0,8),owner1,now]);
 for(const actor of [owner1,owner2])
  await pool.query("INSERT INTO enterprise_tenant_memberships(tenant_id,actor_id,role,created_at) VALUES($1,$2,'owner',$3)",[tenantId,actor,now]);
 await pool.query("UPDATE cisne_erp_owner_declarations SET identity_actor_id=$1,identity_state='verified' WHERE owner_key='abrahim'",[owner1]);
 await pool.query("UPDATE cisne_erp_owner_declarations SET identity_actor_id=$1,identity_state='verified' WHERE owner_key='rafael'",[owner2]);
 await pool.query("INSERT INTO service_orders(id,owner_id,title,client,category,description,status,created_at) VALUES($1,$2,'Legacy order','Client','Service','Unmigrated','completed',$3)",
  [orderId,legacy,now]);
 const hidden=await GET(request(owner1),route);assert.equal(hidden.status,200);
 assert.equal((await hidden.json() as {totals:unknown}).totals,null);
 const proposed={action:'propose',key:randomUUID(),reason:'Acervo pré-autenticação com origem verificável em homologação.'};
 const bad=await POST(request(randomUUID(),proposed),route);assert.equal(bad.status,403);
 const start=await POST(request(owner1,proposed),route);assert.equal(start.status,201,JSON.stringify(await start.clone().json()));
 const self=await POST(request(owner1,{action:'approve',key:randomUUID()}),route);assert.equal(self.status,409);
 const approval=await POST(request(owner2,{action:'approve',key:randomUUID()}),route);
 assert.equal(approval.status,201,JSON.stringify(await approval.clone().json()));
 const afterApproval=await GET(request(owner1),route);assert.equal(afterApproval.status,200);
 const report=await afterApproval.json() as {totals:{orders:number};readOnly:boolean;link:{state:string}};
 assert.equal(report.link.state,'approved');assert.equal(report.totals.orders,1);assert.equal(report.readOnly,true);
 const original=await pool.query('SELECT owner_id FROM service_orders WHERE id=$1',[orderId]);
 assert.equal(original.rows[0].owner_id,legacy,'historical authorship must not be rewritten');
 const audit=await pool.query("SELECT action FROM enterprise_legacy_owner_events WHERE tenant_id=$1 ORDER BY created_at,id",[tenantId]);
 assert.deepEqual(audit.rows.map(x=>x.action),['link.proposed','link.approved']);
});
