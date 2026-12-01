/* eslint-disable @typescript-eslint/no-explicit-any -- independent tenant SQL fixtures */
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {closeDatabase} from '../../db/raw';
import {GET as getExceptions} from '../../app/api/enterprise/exceptions/route';
if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)throw Error('Disposable PG required');
const u=new URL(process.env.DATABASE_URL);
if(!['localhost','127.0.0.1'].includes(u.hostname)||
 !['/cisne_ci','/cisne_test'].includes(u.pathname)||
 !['cisne_ci','cisne_test'].includes(u.username))
 throw Error('NO_GO: refused business fixture outside isolated CI');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:2});
after(async()=>{await closeDatabase();await pool.end();});
const owner=randomUUID(),outsider=randomUUID(),orderId=randomUUID();
const tenant=randomUUID(),need=randomUUID(),sku=randomUUID(),binding=randomUUID(),hold=randomUUID();
const read=(identity:string,category:string)=>getExceptions(setTestIdentity(
 new Request('http://localhost/api/enterprise/exceptions?'+
 new URLSearchParams({category,asOf:'2028-01-01'})),identity));
test('corporate worklist shows current OS purchase gap and real unresolved safety hold; never leaks ownership',async()=>{
 await pool.query("INSERT INTO service_orders(id,owner_id,title,client,category,description,created_at,status,version) VALUES($1,$2,'CI blocked order','Synthetic client','Serviços','Missing material',now(),'authorized',1)",[orderId,owner]);
 await pool.query("INSERT INTO enterprise_tenants(id,slug,name,created_by,created_at) VALUES($1,$2,'Supply queue tenant',$3,now()::text)",[tenant,'queue-'+tenant.slice(0,10),owner]);
 await pool.query(`INSERT INTO svc_needs
 (id,tenant_id,channel,origin_ref,client_name,contact_name,service_description,location,
 requested_date,priority,status,order_id,created_by_actor_id)
 VALUES($1,$2,'email','CI-SUPPLY','CI client','CI contact','Synthetic work','CI site',
 '2099-01-01','normal','converted',$3,$4)`,[need,tenant,orderId,owner]);
 await pool.query(`INSERT INTO svc_plan_revisions
 (id,tenant_id,need_id,revision,reason,lines,actor_id,correlation_id)
 VALUES($1,$2,$3,1,'Queue regression','[{"kind":"material"}]'::jsonb,$4,$5)`,
 [randomUUID(),tenant,need,owner,randomUUID()]);
 await pool.query(`INSERT INTO inventory_items
 (id,owner_id,sku,name,unit,minimum,created_at,request_hash)
 VALUES($1,$2,$3,'Synthetic locked SKU','un',0,now()::text,'CI')`,
 [sku,owner,'QUEUE-'+sku.slice(0,8)]);
 await pool.query(`INSERT INTO svc_material_plan_bindings
 (id,tenant_id,need_id,plan_revision,resource_ref,unit,item_id,owner_id,
 planned_quantity_milli,actor_id,command_key,request_hash,correlation_id)
 VALUES($1,$2,$3,1,'critical material','un',$4,$5,5000,$5,$6,'CI',$7)`,
 [binding,tenant,need,sku,owner,randomUUID(),randomUUID()]);
 await pool.query(`INSERT INTO svc_quality_holds
 (id,tenant_id,need_id,kind,severity,description,opened_by_actor_id,command_key,request_hash,correlation_id)
 VALUES($1,$2,$3,'safety','critical','Unsafe transport condition for work site',$4,$5,'CI',$6)`,
 [hold,tenant,need,owner,randomUUID(),randomUUID()]);
 const p=await read(owner,'procurement');
 assert.equal(p.status,200);
 const purchases=await p.json() as any;
 assert.ok(purchases.items.some((x:any)=>x.id===binding&&x.code==='OS_SKU_PURCHASE_GAP'&&x.orderId===orderId));
 const q=await read(owner,'operations');
 assert.equal(q.status,200);
 const quality=await q.json() as any;
 assert.ok(quality.items.some((x:any)=>x.id===hold&&x.code==='OS_QUALITY_HOLD_OPEN'&&x.severity==='critical'));
 const alien=(await(await read(outsider,'operations')).json()) as any;
 assert.ok(!alien.items.some((x:any)=>x.id===hold));
 await pool.query(`INSERT INTO svc_quality_hold_decisions
 (hold_id,tenant_id,need_id,decision,reason,decision_actor_id)
 VALUES($1,$2,$3,'resolved','Reviewed and cleared after correction',$4)`,
 [hold,tenant,need,owner]);
 const after=(await(await read(owner,'operations')).json()) as any;
 assert.ok(!after.items.some((x:any)=>x.id===hold&&x.code==='OS_QUALITY_HOLD_OPEN'));
});
