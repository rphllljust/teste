import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {closeDatabase} from '../../db/raw';
import {setTestIdentity} from '../../lib/api/test-identity.mjs';
import {GET,POST} from '../../app/api/transport/route';
import {POST as orderCommand} from '../../app/api/commands/route';
import {POST as measurementCommand} from '../../app/api/orders/[id]/measurements/route';
if(process.env.NODE_ENV!=='test'||!process.env.DATABASE_URL)
 throw Error('TRANSPORT_DISPATCH_TEST_REQUIRES_DISPOSABLE_PG');
if(!['localhost','127.0.0.1','::1'].includes(new URL(process.env.DATABASE_URL).hostname))
 throw Error('TRANSPORT_DISPATCH_TEST_SHARED_DB_FORBIDDEN');
const pool=new Pool({connectionString:process.env.DATABASE_URL});
after(async()=>{await pool.end();await closeDatabase();});
const owner=randomUUID(),other=randomUUID(),order=randomUUID(),vehicle=randomUUID(),driver=randomUUID(),job=randomUUID();
const send=(data:unknown,actor=owner)=>POST(setTestIdentity(new Request('http://localhost/api/transport',
 {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)}),actor));
const orderPost=(data:unknown)=>orderCommand(setTestIdentity(new Request('http://localhost/api/commands',
 {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)}),owner));
test('dispatch commits both resource locks, vehicle trip, real mileage, OS completion and one measurement',async()=>{
 assert.equal((await pool.query("SELECT id FROM _cisne_schema_migrations WHERE id='0045_transport_dispatch'")).rowCount,1);
 const now=new Date().toISOString();
 await pool.query(`INSERT INTO service_orders(id,owner_id,title,client,category,description,status,created_at)
 VALUES($1,$2,'Transporte CI','Cliente CI','Transporte','Viagem no contrato','authorized',$3)`,[order,owner,now]);
 await pool.query(`INSERT INTO assets(id,owner_id,code,name,kind,status,created_at,updated_at)
 VALUES($1,$2,'CAMINHAO-CI','Caminhão CI','vehicle','active',$3,$3)`,[vehicle,owner,now]);
 await pool.query(`INSERT INTO professionals(id,owner_id,name,registration,specialty,department,status,created_at,updated_at)
 VALUES($1,$2,'Motorista CI','MOTORISTA-CI','Transporte','Operação','active',$3,$3)`,[driver,owner,now]);
 const vehicleAllocationId=randomUUID(),driverAllocationId=randomUUID();
 const plan={action:'schedule',key:randomUUID(),id:job,orderId:order,vehicleId:vehicle,driverId:driver,
 vehicleAllocationId,driverAllocationId,origin:'Porto Velho',destination:'Ariquemes',
 plannedStartAt:'2027-03-03T12:00:00.000Z',plannedEndAt:'2027-03-04T12:00:00.000Z',
 costPerKmScaled:85000};
 const [first,again]=await Promise.all([send(plan),send(plan)]);
 assert.deepEqual([first.status,again.status],[201,201]);
 assert.equal((await pool.query('SELECT count(*)::int n FROM resource_allocations WHERE id=ANY($1::text[])',
 [ [vehicleAllocationId,driverAllocationId] ])).rows[0].n,2);
 const clash=await send({...plan,key:randomUUID(),id:randomUUID(),vehicleAllocationId:randomUUID(),driverAllocationId:randomUUID()});
 assert.equal(clash.status,409);
 const forged=await send({...plan,key:randomUUID(),id:randomUUID(),vehicleAllocationId:randomUUID(),driverAllocationId:randomUUID()},other);
 assert.equal(forged.status,404);
 assert.equal((await orderPost({command:'cancel',id:order,key:randomUUID(),version:1})).status,409);
 assert.equal((await orderPost({command:'start',id:order,key:randomUUID(),version:1})).status,201);
 const depart={action:'depart',key:randomUUID(),id:job,expectedVersion:1,odometerMilli:100000};
 assert.equal((await send(depart)).status,200);
 assert.equal((await send(depart)).status,200);
 assert.equal((await orderPost({command:'complete',id:order,key:randomUUID(),version:2})).status,409);
 const excessive=await send({action:'arrive',key:randomUUID(),id:job,expectedVersion:2,
  odometerMilli:100000+2147484});
 assert.equal(excessive.status,400,'oversized INT4 report must not strand the trip');
 assert.equal((await pool.query('SELECT status FROM transport_jobs WHERE id=$1',[job])).rows[0].status,'in_transit');
 assert.equal((await pool.query("SELECT COUNT(*)::int n FROM resource_allocations WHERE order_id=$1 AND status='active'",[order])).rows[0].n,2);
 const arrived=await send({action:'arrive',key:randomUUID(),id:job,expectedVersion:2,odometerMilli:115000});
 assert.equal(arrived.status,200,JSON.stringify(await arrived.clone().json()));
 const receipt=(await arrived.json()) as {executionEntryId:string;quantityScaled:string};
 assert.equal(receipt.quantityScaled,'15000000');
 assert.equal((await pool.query("SELECT COUNT(*)::int n FROM resource_allocations WHERE order_id=$1 AND status='active'",[order])).rows[0].n,0);
 assert.equal((await pool.query('SELECT quantity FROM execution_entries WHERE id=$1',[receipt.executionEntryId])).rows[0].quantity,15000000);
 assert.equal((await pool.query('SELECT status,row_version FROM transport_jobs WHERE id=$1',[job])).rows[0].row_version,3);
 assert.equal((await orderPost({command:'complete',id:order,key:randomUUID(),version:2})).status,201);
 const measure=await measurementCommand(setTestIdentity(new Request('http://localhost/api/orders/'+order+'/measurements',
 {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:randomUUID(),
 executionId:receipt.executionEntryId,description:'Frete rodoviário efetivamente realizado',amount:'350,0000'})}),owner),
 {params:Promise.resolve({id:order})});
 assert.equal(measure.status,201,JSON.stringify(await measure.clone().json()));
 const own=(await (await GET(setTestIdentity(new Request('http://localhost/api/transport'),owner))).json()) as
 {items:Array<{status:string;operationalCostScaled:string;executionEntryId:string}>};
 assert.equal(own.items[0].status,'completed');
 assert.equal(own.items[0].executionEntryId,receipt.executionEntryId);
 assert.equal(own.items[0].operationalCostScaled,'1275000');
 const outsider=(await (await GET(setTestIdentity(new Request('http://localhost/api/transport'),other))).json()) as {items:unknown[]};
 assert.equal(outsider.items.length,0);
 assert.equal((await pool.query('SELECT count(*)::int n FROM transport_job_events WHERE job_id=$1',[job])).rows[0].n,3);
 await assert.rejects(pool.query('DELETE FROM transport_job_events WHERE job_id=$1',[job]),/CISNE_SERVICE_NEED_APPEND_ONLY/);
});
