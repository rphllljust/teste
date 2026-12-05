import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {POST as workPackage} from '../../app/api/orders/[id]/work-packages/route';
import {POST as osCommand} from '../../app/api/commands/route';
if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)throw Error('OS_WBS_TEST_ISOLATED_POSTGRES_REQUIRED');
if(!['localhost','127.0.0.1','::1'].includes(new URL(process.env.DATABASE_URL).hostname))
 throw Error('OS_WBS_TEST_SHARED_PG_FORBIDDEN');
const db=new Pool({connectionString:process.env.DATABASE_URL});
after(async()=>{await closeDatabase();await db.end();});
const owner=randomUUID(),other=randomUUID(),order=randomUUID(),cancelOrder=randomUUID(),
 professional=randomUUID(),wbs=randomUUID(),cancelWbs=randomUUID(),now=new Date().toISOString();
const ctx=(id:string)=>({params:Promise.resolve({id})});
const req=(url:string,body:unknown,actor=owner)=>setTestIdentity(new Request(url,{
 method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),actor);
const os=(body:unknown,actor=owner)=>osCommand(req('http://localhost/api/commands',body,actor));
const work=(id:string,body:unknown,actor=owner)=>workPackage(req('http://localhost/api/orders/'+id+'/work-packages',body,actor),ctx(id));
const packageData=(reference:string)=>({reference,title:'Atividade real da OS',description:'Planejamento e aceite operacional',
 category:'labor',plannedStartOn:'2097-04-01',plannedEndOn:'2097-04-10',
 plannedHoursScaled:'80000',plannedCostScaled:'180000',
 responsibleProfessionalId:professional,dependsOnId:null});
const step=(packageId:string,action:string,expectedVersion:number)=>({action,packageId,
 key:randomUUID(),expectedVersion,
 ...(action==='complete'?{evidenceReference:'CI-WBS-EVIDENCE-2097'}:{}),
 ...(action==='cancel'?{reason:'Cancelamento justificado em teste isolado'}:{})});
test('open operational WBS must block every OS terminal transition at API and PostgreSQL boundaries',async()=>{
 assert.equal((await db.query("SELECT id FROM _cisne_schema_migrations WHERE id='0050_service_order_wbs_terminal'")).rowCount,1);
 await db.query(`INSERT INTO service_orders(id,owner_id,title,client,category,description,status,created_at)
 VALUES($1,$3,'OS CI Workplan','Cliente','Serviços','OS com plano','executing',$4),
       ($2,$3,'OS CI Cancel','Cliente','Serviços','OS a cancelar','authorized',$4)`,
 [order,cancelOrder,owner,now]);
 await db.query(`INSERT INTO professionals(id,owner_id,name,registration,specialty,department,status,created_at,updated_at)
 VALUES($1,$2,'Profissional CI',$3,'Operação','Execução','active',$4,$4)`,
 [professional,owner,'CI-WBS-'+professional.slice(0,8),now]);
 assert.equal((await work(order,{action:'create',key:randomUUID(),packageId:wbs,data:packageData('WAVE17-WBS-A')})).status,201);
 assert.equal((await work(cancelOrder,{action:'create',key:randomUUID(),packageId:cancelWbs,data:packageData('WAVE17-WBS-B')})).status,201);
 const failed=await os({id:order,version:1,key:randomUUID(),command:'complete'});
 assert.equal(failed.status,409,JSON.stringify(await failed.clone().json()));
 assert.equal(((await failed.json()) as {code:string}).code,'OS_WORK_PACKAGES_PENDING');
 await assert.rejects(db.query("UPDATE service_orders SET status='completed' WHERE id=$1",[order]),
 /CISNE_OS_WBS_PENDING/,'SQL-only writes also fail closed');
 assert.equal((await os({id:cancelOrder,version:1,key:randomUUID(),command:'cancel'})).status,409);
 assert.equal((await db.query('SELECT status FROM service_orders WHERE id=$1',[order])).rows[0].status,'executing');
 assert.equal((await os({id:order,version:1,key:randomUUID(),command:'complete'},other)).status,404);
 for(const [action,version] of [['ready',1],['start',2],['complete',3]] as const){
  const result=await work(order,step(wbs,action,version));
  assert.equal(result.status,201,JSON.stringify(await result.clone().json()));
 }
 const closed=await os({id:order,version:1,key:randomUUID(),command:'complete'});
 assert.equal(closed.status,201,JSON.stringify(await closed.clone().json()));
 assert.equal((await db.query('SELECT status,version FROM service_orders WHERE id=$1',[order])).rows[0].status,'completed');
 const stopped=await work(cancelOrder,step(cancelWbs,'cancel',1));
 assert.equal(stopped.status,201,JSON.stringify(await stopped.clone().json()));
 const cancelled=await os({id:cancelOrder,version:1,key:randomUUID(),command:'cancel'});
 assert.equal(cancelled.status,201,JSON.stringify(await cancelled.clone().json()));
 assert.equal((await db.query('SELECT status FROM service_orders WHERE id=$1',[cancelOrder])).rows[0].status,'cancelled');
 assert.equal((await db.query('SELECT COUNT(*)::int n FROM enterprise_os_work_package_events WHERE owner_id=$1',[owner])).rows[0].n,6);
});
