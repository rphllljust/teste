import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {POST as orderCommand} from '../../app/api/commands/route';
import {POST as workCommand} from '../../app/api/orders/[id]/work-packages/route';

if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)throw Error('WBS_CLOSE_TEST_REQUIRES_DISPOSABLE_DATABASE');
const address=new URL(process.env.DATABASE_URL);
if(!['localhost','127.0.0.1','::1'].includes(address.hostname)||
 !['/cisne_ci','/cisne_test'].includes(address.pathname)||
 !['cisne_ci','cisne_test'].includes(address.username))throw Error('WBS_CLOSE_REFUSES_SHARED_POSTGRES');
const pg=new Pool({connectionString:process.env.DATABASE_URL});
after(async()=>{await closeDatabase();await pg.end();});
const actor=randomUUID(),foreign=randomUUID(),executing=randomUUID(),authorized=randomUUID();
const postOrder=(id:string,command:string,key:string,version:number,who=actor)=>orderCommand(
 setTestIdentity(new Request('http://localhost/api/commands',{method:'POST',
  headers:{'content-type':'application/json'},body:JSON.stringify({id,command,key,version})}),who));
const postPackage=(id:string,body:object,who=actor)=>workCommand(
 setTestIdentity(new Request('http://localhost/api/orders/'+id+'/work-packages',{method:'POST',
  headers:{'content-type':'application/json'},body:JSON.stringify(body)}),who),
 {params:Promise.resolve({id})});
const packageData=(name:string)=>({
 reference:'CI-'+name,title:'Operational WBS '+name,category:'labor',description:'Comprovação de planejamento',
 plannedStartOn:'2027-01-02',plannedEndOn:'2027-02-03',
 plannedHoursScaled:'2000',plannedCostScaled:'10000',
 responsibleProfessionalId:null,dependsOnId:null,
});
test('OS close requires immutable WBS completion; foreign denial, replay and cancellation remain atomic',async()=>{
 const now=new Date().toISOString();
 await pg.query(`INSERT INTO service_orders(id,owner_id,title,client,category,description,status,created_at)
 VALUES ($1,$3,'WBS Closing CI','Cliente CI','Serviços','Execução com WBS','executing',$4),
        ($2,$3,'WBS Cancel CI','Cliente CI','Serviços','Cancelamento com WBS','authorized',$4)`,
 [executing,authorized,actor,now]);
 const item=randomUUID(),cancelItem=randomUUID();
 assert.equal((await postPackage(executing,{action:'create',key:randomUUID(),packageId:item,data:packageData('DO')})).status,201);
 assert.equal((await postPackage(authorized,{action:'create',key:randomUUID(),packageId:cancelItem,data:packageData('CANCEL')})).status,201);
 const completion={id:executing,command:'complete',key:randomUUID(),version:1};
 assert.equal((await postOrder(executing,'complete',completion.key,1)).status,409);
 assert.equal((await postOrder(authorized,'cancel',randomUUID(),1)).status,409);
 assert.equal((await postOrder(executing,'complete',randomUUID(),1,foreign)).status,404);
 assert.equal((await pg.query('SELECT status,version FROM service_orders WHERE id=$1',[executing])).rows[0].status,'executing');
 assert.equal((await pg.query('SELECT COUNT(*)::int n FROM order_events WHERE order_id=$1',[executing])).rows[0].n,0);
 assert.equal((await postPackage(executing,{action:'ready',key:randomUUID(),packageId:item,expectedVersion:1})).status,201);
 assert.equal((await postPackage(executing,{action:'start',key:randomUUID(),packageId:item,expectedVersion:2})).status,201);
 assert.equal((await postOrder(executing,'complete',randomUUID(),1)).status,409);
 assert.equal((await postPackage(executing,{action:'complete',key:randomUUID(),packageId:item,
  expectedVersion:3,evidenceReference:'WBS-EXECUTED-CI-2027-001'})).status,201);
 const closingKey=randomUUID();
 assert.equal((await postOrder(executing,'complete',closingKey,1)).status,201);
 assert.equal((await postOrder(executing,'complete',closingKey,1)).status,200);
 assert.equal((await pg.query('SELECT status,version FROM service_orders WHERE id=$1',[executing])).rows[0].status,'completed');
 assert.equal((await pg.query('SELECT COUNT(*)::int n FROM order_events WHERE order_id=$1 AND command=$2',[executing,'complete'])).rows[0].n,1);
 assert.equal((await postPackage(authorized,{action:'cancel',key:randomUUID(),packageId:cancelItem,
  expectedVersion:1,reason:'Demanda operacional cancelada formalmente'})).status,201);
 assert.equal((await postOrder(authorized,'cancel',randomUUID(),1)).status,201);
 assert.equal((await pg.query('SELECT status FROM service_orders WHERE id=$1',[authorized])).rows[0].status,'cancelled');
 assert.equal((await pg.query('SELECT COUNT(*)::int n FROM enterprise_os_work_package_events WHERE order_id=ANY($1::text[])',
  [[executing,authorized]])).rows[0].n,6);
});
